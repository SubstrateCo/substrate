// This single-process relay is local test infrastructure, not a production SFU.
package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"sort"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/pion/ice/v4"
	"github.com/pion/rtcp"
	"github.com/pion/webrtc/v4"
)

type trackRequest struct {
	Location  string     `json:"location,omitempty"`
	SessionID string     `json:"sessionId,omitempty"`
	TrackName string     `json:"trackName,omitempty"`
	Mid       string     `json:"mid,omitempty"`
	Simulcast *simulcast `json:"simulcast,omitempty"`
	ErrorCode string     `json:"errorCode,omitempty"`
	// Cloudflare names each item's failure with errorCode and explains it here.
	ErrorDescription string `json:"errorDescription,omitempty"`
}

// How long a subscription waits for the publisher's first RTP packet.
var mediaTimeout = 8 * time.Second

type simulcast struct {
	PreferredRID     string `json:"preferredRid"`
	PriorityOrdering string `json:"priorityOrdering"`
	RIDNotAvailable  string `json:"ridNotAvailable"`
}

type layer struct {
	remote   *webrtc.TrackRemote
	lastSeen time.Time
}

type subscription struct {
	track      *webrtc.TrackLocalStaticRTP
	preference *simulcast
	sequence   uint16
	owner      *session
	rid        string
	started    bool
	timestamp  uint32
	offset     uint32
}

type exchange struct {
	SessionDescription *webrtc.SessionDescription `json:"sessionDescription,omitempty"`
	Tracks             []trackRequest             `json:"tracks,omitempty"`
	Force              bool                       `json:"force,omitempty"`
}

type publication struct {
	mu          sync.Mutex
	name        string
	mid         string
	owner       *session
	ready       chan struct{}
	track       *webrtc.TrackLocalStaticRTP
	remote      *webrtc.TrackRemote
	closed      bool
	layers      map[string]*layer
	subscribers map[*subscription]bool
}

type resource struct {
	publication  *publication
	sender       *webrtc.RTPSender
	subscription *subscription
}

type session struct {
	mu        sync.Mutex
	id        string
	pc        *webrtc.PeerConnection
	resources map[string]resource
	created   time.Time
	// Set only by the local fault route.
	failNext bool
}

type relay struct {
	mu           sync.Mutex
	removing     sync.WaitGroup
	api          *webrtc.API
	sessions     map[string]*session
	publications map[string]*publication
	appID        string
	secret       string
}

func env(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}

func newRelay(api *webrtc.API, appID, secret string) *relay {
	return &relay{api: api, appID: appID, secret: secret, sessions: make(map[string]*session), publications: make(map[string]*publication)}
}

func (r *relay) create() (*session, error) {
	pc, err := r.api.NewPeerConnection(webrtc.Configuration{})
	if err != nil {
		return nil, err
	}
	var id [16]byte
	if _, err = rand.Read(id[:]); err != nil {
		_ = pc.Close()
		return nil, err
	}
	s := &session{id: hex.EncodeToString(id[:]), pc: pc, resources: make(map[string]resource), created: time.Now()}
	pc.OnTrack(func(track *webrtc.TrackRemote, receiver *webrtc.RTPReceiver) {
		mid := ""
		for _, transceiver := range pc.GetTransceivers() {
			if transceiver.Receiver() == receiver {
				mid = transceiver.Mid()
			}
		}
		r.mu.Lock()
		var pub *publication
		for _, candidate := range r.publications {
			if candidate.owner == s && candidate.mid == mid {
				pub = candidate
				break
			}
		}
		r.mu.Unlock()
		if pub == nil {
			return
		}
		local, err := webrtc.NewTrackLocalStaticRTP(track.Codec().RTPCodecCapability, pub.name, s.id)
		if err != nil {
			log.Printf("create forwarding track: %v", err)
			return
		}
		pub.mu.Lock()
		if pub.closed {
			pub.mu.Unlock()
			return
		}
		if pub.layers == nil {
			pub.layers = make(map[string]*layer)
		}
		pub.layers[track.RID()] = &layer{remote: track}
		if pub.track == nil {
			pub.track, pub.remote = local, track
			close(pub.ready)
		}
		pub.mu.Unlock()
		// New receivers can join between keyframes. Also request one periodically
		// so a lost initial PLI cannot leave a receiver permanently undecodable.
		if track.Kind() == webrtc.RTPCodecTypeVideo {
			done := make(chan struct{})
			defer close(done)
			go func() {
				ticker := time.NewTicker(2 * time.Second)
				defer ticker.Stop()
				for {
					select {
					case <-done:
						return
					case <-ticker.C:
						pub.mu.Lock()
						select {
						case <-done:
							pub.mu.Unlock()
							return
						default:
						}
						if pub.closed || pc.ConnectionState() == webrtc.PeerConnectionStateClosed ||
							pub.layers[track.RID()] == nil || pub.layers[track.RID()].remote != track {
							pub.mu.Unlock()
							return
						}
						_ = pc.WriteRTCP([]rtcp.Packet{&rtcp.PictureLossIndication{MediaSSRC: uint32(track.SSRC())}})
						pub.mu.Unlock()
					}
				}
			}()
		}
		for {
			packet, _, err := track.ReadRTP()
			if err != nil {
				pub.mu.Lock()
				pub.layers[track.RID()].lastSeen = time.Time{}
				pub.mu.Unlock()
				return
			}
			pub.mu.Lock()
			if pub.closed {
				pub.mu.Unlock()
				return
			}
			// TrackLocalStaticRTP rewrites SSRC and payload type for each receiver.
			// RTP extensions use different negotiated IDs on each PC; do not copy.
			packet.Header.Extension = false
			packet.Header.Extensions = nil
			pub.layers[track.RID()].lastSeen = time.Now()
			for subscriber := range pub.subscribers {
				if pub.selectedRID(subscriber.preference, time.Now()) != track.RID() {
					continue
				}
				copy := packet.Clone()
				subscriber.sequence++
				copy.SequenceNumber = subscriber.sequence
				if subscriber.started && subscriber.rid != track.RID() {
					subscriber.offset = subscriber.timestamp + 6000 - packet.Timestamp
				}
				copy.Timestamp += subscriber.offset
				subscriber.timestamp = copy.Timestamp
				subscriber.rid, subscriber.started = track.RID(), true
				if err := subscriber.track.WriteRTP(copy); err != nil {
					log.Printf("forward RTP: %v", err)
				}
			}
			pub.mu.Unlock()
		}
	})
	pc.OnConnectionStateChange(func(state webrtc.PeerConnectionState) {
		log.Printf("session %s: %s", s.id, state)
		if state == webrtc.PeerConnectionStateFailed || state == webrtc.PeerConnectionStateClosed {
			go r.remove(s)
		}
		if state == webrtc.PeerConnectionStateDisconnected {
			go func() {
				time.Sleep(20 * time.Second)
				if pc.ConnectionState() == webrtc.PeerConnectionStateDisconnected {
					r.remove(s)
				}
			}()
		}
	})
	r.mu.Lock()
	r.sessions[s.id] = s
	r.mu.Unlock()
	return s, nil
}

func (p *publication) keyframe() {
	p.mu.Lock()
	defer p.mu.Unlock()
	for _, layer := range p.layers {
		if !p.closed && layer.remote.Kind() == webrtc.RTPCodecTypeVideo {
			_ = p.owner.pc.WriteRTCP([]rtcp.Packet{&rtcp.PictureLossIndication{MediaSSRC: uint32(layer.remote.SSRC())}})
		}
	}
}

// Caller holds p.mu. Inactive layers stop receiving packets, even if their track remains.
func (p *publication) selectedRID(preference *simulcast, now time.Time) string {
	if preference == nil {
		return ""
	}
	available := []string{}
	for rid, layer := range p.layers {
		if now.Sub(layer.lastSeen) < time.Second {
			if rid == preference.PreferredRID {
				return rid
			}
			available = append(available, rid)
		}
	}
	if preference.RIDNotAvailable == "asciibetical" && len(available) > 0 {
		sort.Strings(available)
		return available[0]
	}
	return preference.PreferredRID
}

func (p *publication) close() {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.closed {
		return
	}
	p.closed = true
	if p.track == nil {
		close(p.ready)
	}
}

// Caller holds s.mu, as for all session resource mutations.
func (r *relay) releasePublications(s *session, publications []*publication) {
	r.mu.Lock()
	for _, pub := range publications {
		key := s.id + "/" + pub.name
		if r.publications[key] == pub {
			delete(r.publications, key)
		}
		if item, exists := s.resources[pub.mid]; exists && item.publication == pub && item.sender == nil {
			delete(s.resources, pub.mid)
		}
	}
	r.mu.Unlock()
	for _, pub := range publications {
		pub.close()
	}
}

func (r *relay) remove(s *session) error {
	r.mu.Lock()
	if r.sessions[s.id] != s {
		r.mu.Unlock()
		return nil
	}
	delete(r.sessions, s.id)
	r.removing.Add(1)
	defer r.removing.Done()
	var publications []*publication
	for key, pub := range r.publications {
		pub.mu.Lock()
		for subscriber := range pub.subscribers {
			if subscriber.owner == s {
				delete(pub.subscribers, subscriber)
			}
		}
		pub.mu.Unlock()
		if pub.owner == s {
			publications = append(publications, pub)
			delete(r.publications, key)
		}
	}
	r.mu.Unlock()
	for _, pub := range publications {
		pub.close()
	}
	err := s.pc.Close()
	if err != nil {
		log.Printf("close session %s: %v", s.id, err)
	}
	return err
}

func description(pc *webrtc.PeerConnection, offer bool) (*webrtc.SessionDescription, error) {
	var sdp webrtc.SessionDescription
	var err error
	if offer {
		sdp, err = pc.CreateOffer(nil)
	} else {
		sdp, err = pc.CreateAnswer(nil)
	}
	if err != nil {
		return nil, err
	}
	gathered := webrtc.GatheringCompletePromise(pc)
	if err = pc.SetLocalDescription(sdp); err != nil {
		return nil, err
	}
	select {
	case <-gathered:
		return pc.LocalDescription(), nil
	case <-time.After(8 * time.Second):
		return nil, errors.New("ICE gathering timed out")
	}
}

func (r *relay) tracks(ctx context.Context, s *session, input exchange) (any, error) {
	if len(input.Tracks) == 0 {
		return nil, errors.New("tracks required")
	}
	if input.SessionDescription != nil {
		if input.SessionDescription.Type != webrtc.SDPTypeOffer {
			return nil, errors.New("publication requires an offer")
		}
		r.mu.Lock()
		if r.sessions[s.id] != s {
			r.mu.Unlock()
			return nil, errors.New("session is closed")
		}
		names, mids := make(map[string]bool), make(map[string]bool)
		for _, requested := range input.Tracks {
			if requested.Location != "local" || requested.TrackName == "" || requested.Mid == "" {
				r.mu.Unlock()
				return nil, errors.New("publication requires location, trackName and mid")
			}
			if names[requested.TrackName] || r.publications[s.id+"/"+requested.TrackName] != nil {
				r.mu.Unlock()
				return nil, errors.New("duplicate publication")
			}
			if _, exists := s.resources[requested.Mid]; exists || mids[requested.Mid] {
				r.mu.Unlock()
				return nil, errors.New("publication mid is occupied or duplicate")
			}
			names[requested.TrackName], mids[requested.Mid] = true, true
		}
		// A failed request keeps the session, so it must not keep this batch's publications.
		added := make([]*publication, 0, len(input.Tracks))
		release := func() {
			r.releasePublications(s, added)
		}
		for _, requested := range input.Tracks {
			pub := &publication{name: requested.TrackName, mid: requested.Mid, owner: s, ready: make(chan struct{})}
			key := s.id + "/" + pub.name
			r.publications[key] = pub
			s.resources[pub.mid] = resource{publication: pub}
			added = append(added, pub)
		}
		r.mu.Unlock()
		if err := s.pc.SetRemoteDescription(*input.SessionDescription); err != nil {
			release()
			return nil, err
		}
		answer, err := description(s.pc, false)
		if err != nil {
			release()
			return nil, err
		}
		return map[string]any{"sessionDescription": answer, "tracks": input.Tracks}, nil
	}
	for _, requested := range input.Tracks {
		if requested.Location != "remote" {
			return nil, errors.New("subscription requires remote location")
		}
	}
	output := make([]trackRequest, 0, len(input.Tracks))
	transceivers := make([]*webrtc.RTPTransceiver, 0, len(input.Tracks))
	publications := make([]*publication, 0, len(input.Tracks))
	subscriptions := make([]*subscription, 0, len(input.Tracks))
	indexes := make([]int, 0, len(input.Tracks))
	// A failed request keeps the session, so it must not keep this batch's subscribers.
	release := func() {
		for i, sub := range subscriptions {
			publications[i].mu.Lock()
			delete(publications[i].subscribers, sub)
			publications[i].mu.Unlock()
			_ = s.pc.RemoveTrack(transceivers[i].Sender())
		}
	}
	// Share the media wait across the batch, leaving time for ICE and the HTTP response.
	media, cancel := context.WithTimeout(ctx, mediaTimeout)
	defer cancel()
	for _, requested := range input.Tracks {
		r.mu.Lock()
		pub := r.publications[requested.SessionID+"/"+requested.TrackName]
		r.mu.Unlock()
		// Like Cloudflare, report an unavailable track on its own entry and continue.
		requested.Mid = ""
		if pub == nil {
			requested.ErrorCode, requested.ErrorDescription = "not_found_track_error", "Publication not found"
			output = append(output, requested)
			continue
		}
		select {
		case <-pub.ready:
		case <-media.Done():
		}
		if err := ctx.Err(); err != nil {
			release()
			return nil, err
		}
		// Ready tracks still succeed when an earlier entry used the entire wait.
		pub.mu.Lock()
		local, closed := pub.track, pub.closed
		if closed || local == nil {
			pub.mu.Unlock()
			if closed {
				requested.ErrorCode, requested.ErrorDescription = "not_found_track_error", "Publication not found"
			} else {
				requested.ErrorCode, requested.ErrorDescription = "empty_track_error", "Publication sent no media in time"
			}
			output = append(output, requested)
			continue
		}
		forward, err := webrtc.NewTrackLocalStaticRTP(local.Codec(), pub.name, pub.owner.id)
		if err != nil {
			pub.mu.Unlock()
			release()
			return nil, err
		}
		sub := &subscription{track: forward, preference: requested.Simulcast, owner: s}
		if pub.subscribers == nil {
			pub.subscribers = make(map[*subscription]bool)
		}
		pub.subscribers[sub] = true
		pub.mu.Unlock()
		transceiver, err := s.pc.AddTransceiverFromTrack(forward, webrtc.RTPTransceiverInit{Direction: webrtc.RTPTransceiverDirectionSendonly})
		if err == nil {
			// This relay forwards encoded packets; it cannot send the other default codecs.
			var codecs []webrtc.RTPCodecParameters
			for _, codec := range transceiver.Sender().GetParameters().Codecs {
				if strings.EqualFold(codec.MimeType, local.Codec().MimeType) && codec.SDPFmtpLine == local.Codec().SDPFmtpLine {
					codecs = append(codecs, codec)
				}
			}
			if len(codecs) == 0 {
				err = errors.New("forwarded codec is unavailable")
			} else {
				err = transceiver.SetCodecPreferences(codecs)
			}
			if err != nil {
				_ = s.pc.RemoveTrack(transceiver.Sender())
			}
		}
		if err != nil {
			pub.mu.Lock()
			delete(pub.subscribers, sub)
			pub.mu.Unlock()
			release()
			return nil, err
		}
		sender := transceiver.Sender()
		go func() {
			for {
				packets, _, err := sender.ReadRTCP()
				if err != nil {
					return
				}
				for _, packet := range packets {
					switch packet.(type) {
					case *rtcp.PictureLossIndication, *rtcp.FullIntraRequest:
						pub.keyframe()
					}
				}
			}
		}()
		transceivers = append(transceivers, transceiver)
		publications = append(publications, pub)
		subscriptions = append(subscriptions, sub)
		indexes = append(indexes, len(output))
		output = append(output, requested)
	}
	if len(transceivers) == 0 {
		return map[string]any{"requiresImmediateRenegotiation": false, "tracks": output}, nil
	}
	// CreateOffer assigns MIDs after all requested transceivers have been added.
	offer, err := description(s.pc, true)
	if err != nil {
		release()
		return nil, err
	}
	for i, transceiver := range transceivers {
		output[indexes[i]].Mid = transceiver.Mid()
		s.resources[transceiver.Mid()] = resource{publication: publications[i], sender: transceiver.Sender(), subscription: subscriptions[i]}
	}
	return map[string]any{"sessionDescription": offer, "requiresImmediateRenegotiation": true, "tracks": output}, nil
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(value); err != nil {
		log.Printf("write relay response (HTTP %d): %v", status, err)
	}
}

func (r *relay) ServeHTTP(w http.ResponseWriter, req *http.Request) {
	if req.URL.Path == "/health" && req.Method == http.MethodGet {
		writeJSON(w, http.StatusOK, map[string]any{"status": "ok", "localOnly": true})
		return
	}
	if req.Header.Get("Authorization") != "Bearer "+r.secret {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"errorCode": "unauthorized"})
		return
	}
	if req.URL.Path == "/__local/fault/close" {
		r.closeFault(w, req)
		return
	}
	if req.URL.Path == "/__local/fault/fail-next" {
		r.failFault(w, req)
		return
	}
	prefix := "/v1/apps/" + r.appID + "/sessions/"
	if !strings.HasPrefix(req.URL.Path, prefix) {
		http.NotFound(w, req)
		return
	}
	path := strings.TrimPrefix(req.URL.Path, prefix)
	if path == "new" && req.Method == http.MethodPost {
		s, err := r.create()
		if err != nil {
			writeJSON(w, 500, map[string]string{"errorCode": "create_failed"})
			return
		}
		writeJSON(w, 200, map[string]string{"sessionId": s.id})
		return
	}
	parts := strings.SplitN(path, "/", 2)
	r.mu.Lock()
	s := r.sessions[parts[0]]
	r.mu.Unlock()
	if s == nil {
		http.NotFound(w, req)
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(parts) == 1 && req.Method == http.MethodGet {
		tracks := make([]trackRequest, 0, len(s.resources))
		for mid, item := range s.resources {
			tracks = append(tracks, trackRequest{Mid: mid, TrackName: item.publication.name})
		}
		writeJSON(w, 200, map[string]any{"sessionId": s.id, "tracks": tracks})
		return
	}
	var input exchange
	if err := json.NewDecoder(http.MaxBytesReader(w, req.Body, 1<<20)).Decode(&input); err != nil {
		writeJSON(w, 400, map[string]string{"errorCode": "invalid_json"})
		return
	}
	var result any
	var err error
	if len(parts) != 2 {
		http.NotFound(w, req)
		return
	}
	switch {
	case parts[1] == "tracks/update" && req.Method == http.MethodPut:
		for i := range input.Tracks {
			track := &input.Tracks[i]
			item, exists := s.resources[track.Mid]
			if !exists || item.subscription == nil || track.Simulcast == nil ||
				item.publication.name != track.TrackName || item.publication.owner.id != track.SessionID {
				track.ErrorCode = "update_track_error"
				track.ErrorDescription = "Track is not configured for the requested simulcast update"
				continue
			}
			item.publication.mu.Lock()
			item.subscription.preference = track.Simulcast
			item.publication.mu.Unlock()
			item.publication.keyframe()
		}
		result = map[string]any{"tracks": input.Tracks, "requiresImmediateRenegotiation": false}
	case parts[1] == "tracks/new" && req.Method == http.MethodPost && s.failNext:
		s.failNext = false
		err = errors.New("local fault")
	case parts[1] == "tracks/new" && req.Method == http.MethodPost:
		result, err = r.tracks(req.Context(), s, input)
	case parts[1] == "renegotiate" && req.Method == http.MethodPut:
		if input.SessionDescription == nil || input.SessionDescription.Type != webrtc.SDPTypeAnswer {
			err = errors.New("answer required")
		} else {
			err = s.pc.SetRemoteDescription(*input.SessionDescription)
			result = map[string]any{}
			for _, item := range s.resources {
				item.publication.keyframe()
			}
		}
	case parts[1] == "tracks/close" && req.Method == http.MethodPut:
		if len(input.Tracks) == 0 {
			err = errors.New("tracks required")
			break
		}
		if !input.Force {
			if input.SessionDescription == nil || input.SessionDescription.Type != webrtc.SDPTypeOffer {
				err = errors.New("offer required for negotiated close")
				break
			}
			if err = s.pc.SetRemoteDescription(*input.SessionDescription); err != nil {
				break
			}
		}
		for i := range input.Tracks {
			track := &input.Tracks[i]
			item, exists := s.resources[track.Mid]
			if !exists && input.Force {
				// Cloudflare reports this item and still closes the remaining mids.
				track.ErrorCode = "close_track_error"
				track.ErrorDescription = "Track doesn't exist or was already closed"
				continue
			}
			if exists && item.sender != nil {
				if closeErr := item.sender.ReplaceTrack(nil); closeErr != nil {
					track.ErrorCode = "close_track_error"
					track.ErrorDescription = closeErr.Error()
					continue
				}
				item.publication.mu.Lock()
				delete(item.publication.subscribers, item.subscription)
				item.publication.mu.Unlock()
			} else if exists {
				var closeErr error
				for _, transceiver := range s.pc.GetTransceivers() {
					if transceiver.Mid() == track.Mid {
						closeErr = errors.Join(closeErr, transceiver.Stop())
					}
				}
				if closeErr != nil {
					track.ErrorCode = "close_track_error"
					track.ErrorDescription = closeErr.Error()
					continue
				}
				r.releasePublications(s, []*publication{item.publication})
				continue
			}
			delete(s.resources, track.Mid)
		}
		if input.Force {
			result = map[string]any{"tracks": input.Tracks}
		} else {
			var answer *webrtc.SessionDescription
			answer, err = description(s.pc, false)
			result = map[string]any{"tracks": input.Tracks, "sessionDescription": answer}
		}
	default:
		http.NotFound(w, req)
		return
	}
	if err != nil {
		// Like Cloudflare, a failed request keeps the session and its PeerConnection.
		log.Printf("session %s %s: %v", s.id, parts[1], err)
		writeJSON(w, 400, map[string]string{"errorCode": "media_exchange_failed"})
		return
	}
	writeJSON(w, 200, result)
}

func serveRelay(ctx context.Context, server *http.Server, listener net.Listener, r *relay) error {
	ctx, stop := context.WithCancel(ctx)
	defer stop()
	finished := make(chan error, 1)
	go func() {
		<-ctx.Done()
		shutdown, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		err := server.Shutdown(shutdown)
		if err != nil {
			err = errors.Join(err, server.Close())
		}
		r.mu.Lock()
		sessions := make([]*session, 0, len(r.sessions))
		for _, s := range r.sessions {
			sessions = append(sessions, s)
		}
		r.mu.Unlock()
		for _, s := range sessions {
			err = errors.Join(err, r.remove(s))
		}
		r.removing.Wait()
		finished <- err
	}()
	err := server.Serve(listener)
	if errors.Is(err, http.ErrServerClosed) {
		err = nil
	}
	// Serve returns when the listener closes, not when Shutdown finishes.
	// Also drain sessions if Serve fails without a shutdown signal.
	stop()
	return errors.Join(err, <-finished)
}

func main() {
	port, err := strconv.Atoi(env("SFU_UDP_PORT", "50000"))
	if err != nil {
		log.Fatal(err)
	}
	udp, err := net.ListenUDP("udp4", &net.UDPAddr{Port: port})
	if err != nil {
		log.Fatal(err)
	}
	defer udp.Close()
	mux := ice.NewUDPMuxDefault(ice.UDPMuxParams{UDPConn: udp})
	defer mux.Close()
	settings := webrtc.SettingEngine{}
	settings.SetLite(true)
	if err := settings.SetAnsweringDTLSRole(webrtc.DTLSRoleServer); err != nil {
		log.Fatal(err)
	}
	settings.SetICEUDPMux(mux)
	settings.SetNetworkTypes([]webrtc.NetworkType{webrtc.NetworkTypeUDP4})
	settings.SetNAT1To1IPs([]string{env("SFU_PUBLIC_IP", "127.0.0.1")}, webrtc.ICECandidateTypeHost)
	r := newRelay(webrtc.NewAPI(webrtc.WithSettingEngine(settings)), env("SFU_APP_ID", "local"), env("SFU_APP_SECRET", "local-development-only"))
	server := &http.Server{Addr: ":" + env("SFU_HTTP_PORT", "8788"), Handler: r, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 15 * time.Second, WriteTimeout: 20 * time.Second}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go func() {
		ticker := time.NewTicker(time.Minute)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				r.mu.Lock()
				var stale []*session
				for _, s := range r.sessions {
					if time.Since(s.created) > time.Minute && s.pc.ConnectionState() == webrtc.PeerConnectionStateNew {
						stale = append(stale, s)
					}
				}
				r.mu.Unlock()
				for _, s := range stale {
					r.remove(s)
				}
			}
		}
	}()
	log.Printf("LOCAL TEST ONLY: HTTP %s; ICE UDP %d; candidate %s", server.Addr, port, env("SFU_PUBLIC_IP", "127.0.0.1"))
	listener, err := net.Listen("tcp", server.Addr)
	if err != nil {
		log.Fatal(fmt.Errorf("HTTP listener: %w", err))
	}
	if err := serveRelay(ctx, server, listener, r); err != nil {
		log.Fatal(fmt.Errorf("HTTP server: %w", err))
	}
}

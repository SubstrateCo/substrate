package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/pion/ice/v4"
	"github.com/pion/rtp"
	"github.com/pion/webrtc/v4"
)

func TestSubscriptionOffersOnlyTheForwardedCodec(t *testing.T) {
	r := newRelay(webrtc.NewAPI(), "test", "secret")
	publisher, err := r.create()
	if err != nil {
		t.Fatal(err)
	}
	defer r.remove(publisher)
	viewer, err := r.create()
	if err != nil {
		t.Fatal(err)
	}
	defer r.remove(viewer)
	track, err := webrtc.NewTrackLocalStaticRTP(webrtc.RTPCodecCapability{
		MimeType: webrtc.MimeTypeVP8, ClockRate: 90000,
	}, "screen", "publisher")
	if err != nil {
		t.Fatal(err)
	}
	ready := make(chan struct{})
	close(ready)
	r.publications[publisher.id+"/screen"] = &publication{
		name: "screen", owner: publisher, ready: ready, track: track,
	}
	result, err := r.tracks(context.Background(), viewer, exchange{
		Tracks: []trackRequest{{Location: "remote", SessionID: publisher.id, TrackName: "screen"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	offer := result.(map[string]any)["sessionDescription"].(*webrtc.SessionDescription)
	var codecs []string
	for _, line := range strings.Split(offer.SDP, "\r\n") {
		if strings.HasPrefix(line, "a=rtpmap:") {
			codecs = append(codecs, strings.Fields(line)[1])
		}
	}
	if len(codecs) != 1 || codecs[0] != "VP8/90000" {
		t.Fatalf("relay can forward only VP8, offered %v", codecs)
	}
}

func TestCandidateFreePublisherOffer(t *testing.T) {
	settings := webrtc.SettingEngine{}
	settings.SetLite(true)
	settings.SetIncludeLoopbackCandidate(true)
	udp, err := net.ListenUDP("udp4", &net.UDPAddr{})
	if err != nil {
		t.Fatal(err)
	}
	defer udp.Close()
	mux := ice.NewUDPMuxDefault(ice.UDPMuxParams{UDPConn: udp})
	defer mux.Close()
	settings.SetICEUDPMux(mux)
	settings.SetNetworkTypes([]webrtc.NetworkType{webrtc.NetworkTypeUDP4})
	settings.SetNAT1To1IPs([]string{"127.0.0.1"}, webrtc.ICECandidateTypeHost)
	r := newRelay(webrtc.NewAPI(webrtc.WithSettingEngine(settings)), "test", "secret")
	session, err := r.create()
	if err != nil {
		t.Fatal(err)
	}
	defer r.remove(session)
	clientSettings := webrtc.SettingEngine{}
	clientSettings.SetIncludeLoopbackCandidate(true)
	publisher, err := webrtc.NewAPI(webrtc.WithSettingEngine(clientSettings)).NewPeerConnection(webrtc.Configuration{})
	if err != nil {
		t.Fatal(err)
	}
	defer publisher.Close()
	track, err := webrtc.NewTrackLocalStaticRTP(webrtc.RTPCodecCapability{
		MimeType: webrtc.MimeTypeOpus, ClockRate: 48000, Channels: 2,
	}, "microphone", "publisher")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = publisher.AddTrack(track); err != nil {
		t.Fatal(err)
	}
	offer, err := publisher.CreateOffer(nil)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(offer.SDP, "a=candidate:") {
		t.Fatal("test requires an offer without candidates")
	}
	if err = publisher.SetLocalDescription(offer); err != nil {
		t.Fatal(err)
	}
	result, err := r.tracks(context.Background(), session, exchange{
		SessionDescription: &offer,
		Tracks:             []trackRequest{{Location: "local", TrackName: "native-microphone", Mid: "0"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	answer := result.(map[string]any)["sessionDescription"].(*webrtc.SessionDescription)
	if err = publisher.SetRemoteDescription(*answer); err != nil {
		t.Fatal(err)
	}
	deadline := time.After(5 * time.Second)
	ticker := time.NewTicker(20 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case <-deadline:
			t.Fatalf("candidate-free publisher did not connect: %s", publisher.ConnectionState())
		case <-ticker.C:
			if publisher.ConnectionState() == webrtc.PeerConnectionStateConnected {
				return
			}
		}
	}
}

// Exercise our HTTP negotiation and forwarding over real ICE/DTLS/SRTP.
// The generated payload is only a packet marker, not a fake relay response.
func TestLayerPreferenceAndInactiveFallback(t *testing.T) {
	now := time.Now()
	p := &publication{layers: map[string]*layer{
		"h": {lastSeen: now},
		"l": {lastSeen: now},
	}}
	preference := &simulcast{PreferredRID: "l", PriorityOrdering: "none", RIDNotAvailable: "asciibetical"}
	if got := p.selectedRID(preference, now); got != "l" {
		t.Fatalf("low preference: %s", got)
	}
	preference.PreferredRID = "h"
	if got := p.selectedRID(preference, now); got != "h" {
		t.Fatalf("high preference: %s", got)
	}
	p.layers["h"].lastSeen = now.Add(-2 * time.Second)
	if got := p.selectedRID(preference, now); got != "l" {
		t.Fatalf("inactive high fallback: %s", got)
	}
	preference.RIDNotAvailable = "none"
	if got := p.selectedRID(preference, now); got != "h" {
		t.Fatalf("fallback disabled: %s", got)
	}
}

func TestUpdateSubscriptionLayerAndRejectUnknownMid(t *testing.T) {
	r := newRelay(webrtc.NewAPI(), "test", "secret")
	s, err := r.create()
	if err != nil {
		t.Fatal(err)
	}
	defer r.remove(s)
	pub := &publication{name: "camera", owner: s}
	sub := &subscription{preference: &simulcast{PreferredRID: "h"}}
	s.resources["7"] = resource{publication: pub, subscription: sub}
	body := `{"tracks":[{"location":"remote","sessionId":"` + s.id + `","trackName":"camera","mid":"7","simulcast":{"preferredRid":"l","priorityOrdering":"none","ridNotAvailable":"asciibetical"}},{"mid":"missing","simulcast":{"preferredRid":"h"}}]}`
	req := httptest.NewRequest(http.MethodPut, "/v1/apps/test/sessions/"+s.id+"/tracks/update", bytes.NewBufferString(body))
	req.Header.Set("Authorization", "Bearer secret")
	recorder := httptest.NewRecorder()
	r.ServeHTTP(recorder, req)
	var result exchange
	if err := json.Unmarshal(recorder.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if recorder.Code != 200 || len(result.Tracks) != 2 {
		t.Fatalf("update response: %s", recorder.Body.String())
	}
	if sub.preference.PreferredRID != "l" {
		t.Fatal("layer was not switched")
	}
	if result.Tracks[1].ErrorCode != "update_track_error" || result.Tracks[1].ErrorDescription == "" {
		t.Fatal("unknown mid was not rejected")
	}
	if r.sessions[s.id] != s {
		t.Fatal("failed update retired the session")
	}
}

func serve(r *relay, method, path, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, "/v1/apps/test/sessions/"+path, bytes.NewBufferString(body))
	req.Header.Set("Authorization", "Bearer secret")
	recorder := httptest.NewRecorder()
	r.ServeHTTP(recorder, req)
	return recorder
}

func requireOpenSession(t *testing.T, r *relay, s *session) {
	t.Helper()
	r.mu.Lock()
	registered := r.sessions[s.id] == s
	r.mu.Unlock()
	if !registered {
		t.Fatal("session was removed")
	}
	if s.pc.ConnectionState() == webrtc.PeerConnectionStateClosed || s.pc.SignalingState() == webrtc.SignalingStateClosed {
		t.Fatal("session PeerConnection was closed")
	}
}

// Cloudflare returns an error for a failed request and keeps the session.
func TestFailedRequestKeepsSessionAndLeavesNoPublication(t *testing.T) {
	r := newRelay(webrtc.NewAPI(), "test", "secret")
	s, err := r.create()
	if err != nil {
		t.Fatal(err)
	}
	defer r.remove(s)
	if recorder := serve(r, http.MethodPut, s.id+"/renegotiate", `{}`); recorder.Code != 400 {
		t.Fatalf("renegotiate without answer: HTTP %d", recorder.Code)
	}
	requireOpenSession(t, r, s)
	invalid := `{"sessionDescription":{"type":"offer","sdp":"not sdp"},"tracks":[{"location":"local","trackName":"camera","mid":"0"}]}`
	if recorder := serve(r, http.MethodPost, s.id+"/tracks/new", invalid); recorder.Code != 400 {
		t.Fatalf("invalid publication offer: HTTP %d", recorder.Code)
	}
	requireOpenSession(t, r, s)
	if r.publications[s.id+"/camera"] != nil || len(s.resources) != 0 {
		t.Fatal("failed publication left registered state")
	}
	publisher, err := webrtc.NewPeerConnection(webrtc.Configuration{})
	if err != nil {
		t.Fatal(err)
	}
	defer publisher.Close()
	track, err := webrtc.NewTrackLocalStaticRTP(webrtc.RTPCodecCapability{MimeType: webrtc.MimeTypeVP8, ClockRate: 90000}, "camera", "publisher")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = publisher.AddTrack(track); err != nil {
		t.Fatal(err)
	}
	offer, err := description(publisher, true)
	if err != nil {
		t.Fatal(err)
	}
	body, err := json.Marshal(exchange{SessionDescription: offer, Tracks: []trackRequest{{Location: "local", TrackName: "camera", Mid: publisher.GetTransceivers()[0].Mid()}}})
	if err != nil {
		t.Fatal(err)
	}
	if recorder := serve(r, http.MethodPost, s.id+"/tracks/new", string(body)); recorder.Code != 200 {
		t.Fatalf("valid publication after a failed one: HTTP %d %s", recorder.Code, recorder.Body.String())
	}
}

// Forced closure leaves the PeerConnection connected, even without media.
func TestForceClosingLastTrackKeepsSession(t *testing.T) {
	r := newRelay(webrtc.NewAPI(), "test", "secret")
	s, err := r.create()
	if err != nil {
		t.Fatal(err)
	}
	defer r.remove(s)
	pub := &publication{name: "camera", mid: "0", owner: s, ready: make(chan struct{})}
	r.publications[s.id+"/camera"] = pub
	s.resources["0"] = resource{publication: pub}
	if recorder := serve(r, http.MethodPut, s.id+"/tracks/close", `{"tracks":[{"mid":"0"}],"force":true}`); recorder.Code != 200 {
		t.Fatalf("force close: HTTP %d", recorder.Code)
	}
	requireOpenSession(t, r, s)
	if len(s.resources) != 0 || r.publications[s.id+"/camera"] != nil {
		t.Fatal("force-closed track remains registered")
	}
}

// Cloudflare reports a missing or already closed mid and still closes the others.
func TestForceCloseReportsMissingMidAndClosesOthers(t *testing.T) {
	r := newRelay(webrtc.NewAPI(), "test", "secret")
	s, err := r.create()
	if err != nil {
		t.Fatal(err)
	}
	defer r.remove(s)
	pub := &publication{name: "camera", mid: "0", owner: s, ready: make(chan struct{})}
	r.publications[s.id+"/camera"] = pub
	s.resources["0"] = resource{publication: pub}
	recorder := serve(r, http.MethodPut, s.id+"/tracks/close", `{"tracks":[{"mid":"9"},{"mid":"0"}],"force":true}`)
	var result exchange
	if err := json.Unmarshal(recorder.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if recorder.Code != 200 || len(result.Tracks) != 2 {
		t.Fatalf("force close: HTTP %d %s", recorder.Code, recorder.Body.String())
	}
	if missing := result.Tracks[0]; missing.Mid != "9" || missing.ErrorCode != "close_track_error" || missing.ErrorDescription == "" {
		t.Fatalf("missing mid was not reported: %+v", missing)
	}
	if closed := result.Tracks[1]; closed.Mid != "0" || closed.ErrorCode != "" {
		t.Fatalf("existing mid was not closed: %+v", closed)
	}
	if len(s.resources) != 0 || !pub.closed {
		t.Fatal("existing mid remains open")
	}
	recorder = serve(r, http.MethodPut, s.id+"/tracks/close", `{"tracks":[{"mid":"0"}],"force":true}`)
	if err := json.Unmarshal(recorder.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if recorder.Code != 200 || len(result.Tracks) != 1 || result.Tracks[0].ErrorCode != "close_track_error" {
		t.Fatalf("already closed mid: HTTP %d %s", recorder.Code, recorder.Body.String())
	}
	requireOpenSession(t, r, s)
}

// Cloudflare reports per-track failures in a 200 response.
func TestSilentTracksShareDeadlineBeforeHTTPWriteTimeout(t *testing.T) {
	r := newRelay(webrtc.NewAPI(), "test", "secret")
	s, err := r.create()
	if err != nil {
		t.Fatal(err)
	}
	defer r.remove(s)
	var input exchange
	for _, name := range []string{"camera", "screen", "audio"} {
		r.publications[s.id+"/"+name] = &publication{name: name, owner: s, ready: make(chan struct{})}
		input.Tracks = append(input.Tracks, trackRequest{Location: "remote", SessionID: s.id, TrackName: name})
	}
	body, err := json.Marshal(input)
	if err != nil {
		t.Fatal(err)
	}
	// Scale the relay's 8s media and 20s HTTP timeouts by the same factor.
	defer func(previous time.Duration) { mediaTimeout = previous }(mediaTimeout)
	mediaTimeout = 100 * time.Millisecond
	server := httptest.NewUnstartedServer(r)
	server.Config.WriteTimeout = 250 * time.Millisecond
	server.Start()
	defer server.Close()
	req, err := http.NewRequest(http.MethodPost, server.URL+"/v1/apps/test/sessions/"+s.id+"/tracks/new", bytes.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Authorization", "Bearer secret")
	resp, err := server.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var result exchange
	if err := json.NewDecoder(resp.Body).Decode(&result); err != nil {
		t.Fatal(err)
	}
	if resp.StatusCode != http.StatusOK || len(result.Tracks) != len(input.Tracks) {
		t.Fatalf("HTTP %d: %+v", resp.StatusCode, result)
	}
	for i, track := range result.Tracks {
		if track.TrackName != input.Tracks[i].TrackName || track.ErrorCode != "empty_track_error" {
			t.Fatalf("unexpected result at %d: %+v", i, track)
		}
	}
}

func TestRemoteTracksReportPartialFailurePerTrack(t *testing.T) {
	r := newRelay(webrtc.NewAPI(), "test", "secret")
	owner, err := r.create()
	if err != nil {
		t.Fatal(err)
	}
	defer r.remove(owner)
	s, err := r.create()
	if err != nil {
		t.Fatal(err)
	}
	defer r.remove(s)
	local, err := webrtc.NewTrackLocalStaticRTP(webrtc.RTPCodecCapability{MimeType: webrtc.MimeTypeVP8, ClockRate: 90000}, "camera", owner.id)
	if err != nil {
		t.Fatal(err)
	}
	ready, closedReady := make(chan struct{}), make(chan struct{})
	close(ready)
	close(closedReady)
	r.publications[owner.id+"/camera"] = &publication{name: "camera", owner: owner, ready: ready, track: local}
	r.publications[owner.id+"/screen"] = &publication{name: "screen", owner: owner, ready: closedReady, track: local, closed: true}
	r.publications[owner.id+"/silent"] = &publication{name: "silent", owner: owner, ready: make(chan struct{})}
	defer func(previous time.Duration) { mediaTimeout = previous }(mediaTimeout)
	mediaTimeout = 50 * time.Millisecond
	request := func(names ...string) (*httptest.ResponseRecorder, map[string]any, exchange) {
		t.Helper()
		tracks := make([]trackRequest, 0, len(names))
		for _, name := range names {
			tracks = append(tracks, trackRequest{Location: "remote", SessionID: owner.id, TrackName: name})
		}
		body, err := json.Marshal(exchange{Tracks: tracks})
		if err != nil {
			t.Fatal(err)
		}
		recorder := serve(r, http.MethodPost, s.id+"/tracks/new", string(body))
		var raw map[string]any
		var result exchange
		if err := json.Unmarshal(recorder.Body.Bytes(), &raw); err != nil {
			t.Fatalf("response %d: %s", recorder.Code, recorder.Body.String())
		}
		if err := json.Unmarshal(recorder.Body.Bytes(), &result); err != nil {
			t.Fatal(err)
		}
		return recorder, raw, result
	}
	recorder, raw, result := request("silent", "missing", "screen", "camera")
	if recorder.Code != 200 || len(result.Tracks) != 4 || result.SessionDescription == nil || raw["requiresImmediateRenegotiation"] != true {
		t.Fatalf("partial batch: HTTP %d %s", recorder.Code, recorder.Body.String())
	}
	if result.Tracks[3].Mid == "" || result.Tracks[3].ErrorCode != "" {
		t.Fatalf("available track failed: %+v", result.Tracks[3])
	}
	for i, code := range []string{"empty_track_error", "not_found_track_error", "not_found_track_error"} {
		track := result.Tracks[i]
		if track.ErrorCode != code || track.ErrorDescription == "" || track.Mid != "" || track.SessionID != owner.id || track.TrackName == "" {
			t.Fatalf("unavailable track was not reported as %s: %+v", code, track)
		}
	}
	if len(s.resources) != 1 {
		t.Fatalf("resources: %d", len(s.resources))
	}
	recorder, raw, result = request("missing")
	if recorder.Code != 200 || len(result.Tracks) != 1 || result.Tracks[0].ErrorCode != "not_found_track_error" ||
		raw["sessionDescription"] != nil || raw["requiresImmediateRenegotiation"] != false {
		t.Fatalf("all-failed batch: HTTP %d %s", recorder.Code, recorder.Body.String())
	}
	requireOpenSession(t, r, s)
}

func TestPublishSubscribeAndSelectiveClose(t *testing.T) {
	r := newRelay(webrtc.NewAPI(), "test", "test-secret")
	server := httptest.NewServer(r)
	defer server.Close()
	unauthorized, err := http.Post(server.URL+"/v1/apps/test/sessions/new", "application/json", nil)
	if err != nil {
		t.Fatal(err)
	}
	unauthorized.Body.Close()
	if unauthorized.StatusCode != http.StatusUnauthorized {
		t.Fatalf("untrusted signaling accepted: HTTP %d", unauthorized.StatusCode)
	}
	defer func() {
		r.mu.Lock()
		var sessions []*session
		for _, s := range r.sessions {
			sessions = append(sessions, s)
		}
		r.mu.Unlock()
		for _, s := range sessions {
			r.remove(s)
		}
	}()
	call := func(path, method string, body any, output any) int {
		t.Helper()
		var data bytes.Buffer
		if body != nil {
			if err := json.NewEncoder(&data).Encode(body); err != nil {
				t.Fatal(err)
			}
		}
		req, err := http.NewRequest(method, server.URL+"/v1/apps/test/sessions/"+path, &data)
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Authorization", "Bearer test-secret")
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		if output != nil {
			if err := json.NewDecoder(resp.Body).Decode(output); err != nil {
				t.Fatal(err)
			}
		}
		if resp.StatusCode != 200 {
			t.Fatalf("%s: HTTP %d", path, resp.StatusCode)
		}
		return resp.StatusCode
	}
	create := func() string {
		var output struct {
			SessionID string `json:"sessionId"`
		}
		call("new", "POST", nil, &output)
		return output.SessionID
	}
	publisher, err := webrtc.NewPeerConnection(webrtc.Configuration{})
	if err != nil {
		t.Fatal(err)
	}
	defer publisher.Close()
	receiver, err := webrtc.NewPeerConnection(webrtc.Configuration{})
	if err != nil {
		t.Fatal(err)
	}
	defer receiver.Close()
	names := []string{"microphone", "camera", "screen"}
	tracks := make([]*webrtc.TrackLocalStaticRTP, len(names))
	for i, name := range names {
		codec := webrtc.RTPCodecCapability{MimeType: webrtc.MimeTypeVP8, ClockRate: 90000}
		if i == 0 {
			codec = webrtc.RTPCodecCapability{MimeType: webrtc.MimeTypeOpus, ClockRate: 48000, Channels: 2}
		}
		track, err := webrtc.NewTrackLocalStaticRTP(codec, name, "publisher")
		if err != nil {
			t.Fatal(err)
		}
		tracks[i] = track
		sender, err := publisher.AddTrack(track)
		if err != nil {
			t.Fatal(err)
		}
		go func() {
			for {
				if _, _, err := sender.ReadRTCP(); err != nil {
					return
				}
			}
		}()
	}
	offer, err := description(publisher, true)
	if err != nil {
		t.Fatal(err)
	}
	publishID := create()
	pubs := make([]trackRequest, 0, len(names))
	for i, transceiver := range publisher.GetTransceivers() {
		pubs = append(pubs, trackRequest{Location: "local", TrackName: names[i], Mid: transceiver.Mid()})
	}
	var publishAnswer exchange
	call(publishID+"/tracks/new", "POST", exchange{SessionDescription: offer, Tracks: pubs}, &publishAnswer)
	if err := publisher.SetRemoteDescription(*publishAnswer.SessionDescription); err != nil {
		t.Fatal(err)
	}
	stop := make(chan struct{})
	defer close(stop)
	go func() {
		ticker := time.NewTicker(20 * time.Millisecond)
		defer ticker.Stop()
		var sequence uint16
		for {
			select {
			case <-stop:
				return
			case <-ticker.C:
				sequence++
				for i, track := range tracks {
					_ = track.WriteRTP(&rtp.Packet{
						Header:  rtp.Header{Version: 2, SequenceNumber: sequence, Timestamp: uint32(sequence) * 960, SSRC: uint32(i + 1)},
						Payload: []byte(fmt.Sprintf("real-relay-%s", names[i])),
					})
				}
			}
		}
	}()
	var mu sync.Mutex
	counts := map[string]int{}
	receiver.OnTrack(func(track *webrtc.TrackRemote, _ *webrtc.RTPReceiver) {
		for {
			packet, _, err := track.ReadRTP()
			if err != nil {
				return
			}
			expected := []byte("real-relay-" + track.ID())
			if !bytes.Equal(packet.Payload, expected) {
				continue
			}
			mu.Lock()
			counts[track.ID()]++
			mu.Unlock()
		}
	})
	receiveID := create()
	subs := make([]trackRequest, 0, len(names))
	for _, name := range names {
		subs = append(subs, trackRequest{Location: "remote", SessionID: publishID, TrackName: name})
	}
	var subscribeOffer exchange
	call(receiveID+"/tracks/new", "POST", exchange{Tracks: subs}, &subscribeOffer)
	if err := receiver.SetRemoteDescription(*subscribeOffer.SessionDescription); err != nil {
		t.Fatal(err)
	}
	answer, err := description(receiver, false)
	if err != nil {
		t.Fatal(err)
	}
	call(receiveID+"/renegotiate", "PUT", exchange{SessionDescription: answer}, nil)
	waitCounts := func(minimum int) {
		t.Helper()
		deadline := time.Now().Add(10 * time.Second)
		for time.Now().Before(deadline) {
			mu.Lock()
			ready := true
			for _, name := range names {
				ready = ready && counts[name] >= minimum
			}
			mu.Unlock()
			if ready {
				return
			}
			time.Sleep(20 * time.Millisecond)
		}
		mu.Lock()
		defer mu.Unlock()
		t.Fatalf("forwarded packet counts: %v", counts)
	}
	waitCounts(5)
	call(publishID+"/tracks/close", "PUT", exchange{Tracks: []trackRequest{{Mid: pubs[1].Mid}}, Force: true}, nil)
	// Allow packets already in flight to drain before checking the cut.
	time.Sleep(150 * time.Millisecond)
	mu.Lock()
	cameraBefore, audioBefore, screenBefore := counts["camera"], counts["microphone"], counts["screen"]
	mu.Unlock()
	time.Sleep(200 * time.Millisecond)
	mu.Lock()
	defer mu.Unlock()
	if counts["camera"] != cameraBefore {
		t.Errorf("closed camera still forwarded: %d -> %d", cameraBefore, counts["camera"])
	}
	if counts["microphone"] <= audioBefore || counts["screen"] <= screenBefore {
		t.Errorf("closing camera interrupted other media: %v", counts)
	}
	t.Logf("verified received RTP packet counts: %v", counts)
}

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
	if result.Tracks[1].ErrorCode != "update_track_error" {
		t.Fatal("unknown mid was not rejected")
	}
	if r.sessions[s.id] != s {
		t.Fatal("failed update retired the session")
	}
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

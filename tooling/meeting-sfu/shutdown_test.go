package main

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/pion/webrtc/v4"
)

type closeErrorTrack struct {
	*webrtc.TrackLocalStaticRTP
	unbindError error
	onUnbind    func()
}

func TestServerShutdownWaitsForRequestsAndSessions(t *testing.T) {
	r := newRelay(webrtc.NewAPI(), "test", "secret")
	s, err := r.create()
	if err != nil {
		t.Fatal(err)
	}
	defer r.remove(s)
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	entered, release := make(chan struct{}), make(chan struct{})
	defer close(release)
	server := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		close(entered)
		<-release
		w.WriteHeader(http.StatusNoContent)
	})}
	defer server.Close()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	finished := make(chan error, 1)
	go func() { finished <- serveRelay(ctx, server, listener, r) }()
	requestDone := make(chan error, 1)
	go func() {
		response, err := http.Get("http://" + listener.Addr().String())
		if err == nil {
			response.Body.Close()
		}
		requestDone <- err
	}()
	select {
	case <-entered:
	case <-time.After(5 * time.Second):
		t.Fatal("request did not reach the server")
	}
	shutdownStarted := make(chan struct{})
	server.RegisterOnShutdown(func() { close(shutdownStarted) })
	cancel()
	select {
	case <-shutdownStarted:
	case <-time.After(5 * time.Second):
		t.Fatal("shutdown did not start")
	}
	select {
	case err := <-finished:
		t.Fatalf("server returned before the active request drained: %v", err)
	case <-time.After(50 * time.Millisecond):
	}
	// Complete the handler before the graceful shutdown deadline.
	release <- struct{}{}
	select {
	case err := <-finished:
		if err != nil {
			t.Fatalf("graceful shutdown: %v", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("server did not finish after the request drained")
	}
	if err := <-requestDone; err != nil {
		t.Fatal(err)
	}
	r.mu.Lock()
	remaining := len(r.sessions)
	r.mu.Unlock()
	if remaining != 0 || s.pc.ConnectionState() != webrtc.PeerConnectionStateClosed {
		t.Fatalf("server returned without closing sessions: %d remaining, peer %s", remaining, s.pc.ConnectionState())
	}
}

func (track *closeErrorTrack) Unbind(ctx webrtc.TrackLocalContext) error {
	if track.onUnbind != nil {
		track.onUnbind()
	}
	if track.unbindError != nil {
		return track.unbindError
	}
	return track.TrackLocalStaticRTP.Unbind(ctx)
}

func TestServerShutdownWaitsForRemovalAlreadyInProgress(t *testing.T) {
	r := newRelay(webrtc.NewAPI(), "test", "secret")
	s, err := r.create()
	if err != nil {
		t.Fatal(err)
	}
	local, err := webrtc.NewTrackLocalStaticRTP(webrtc.RTPCodecCapability{
		MimeType: webrtc.MimeTypeVP8, ClockRate: 90000,
	}, "camera", s.id)
	if err != nil {
		t.Fatal(err)
	}
	entered, release := make(chan struct{}), make(chan struct{})
	defer close(release)
	track := &closeErrorTrack{TrackLocalStaticRTP: local, onUnbind: func() {
		close(entered)
		<-release
	}}
	sender, err := s.pc.AddTrack(track)
	if err != nil {
		t.Fatal(err)
	}
	if err := sender.Send(sender.GetParameters()); err != nil {
		t.Fatal(err)
	}
	removed := make(chan error, 1)
	go func() { removed <- r.remove(s) }()
	select {
	case <-entered:
	case <-time.After(5 * time.Second):
		t.Fatal("session removal did not reach track cleanup")
	}
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	finished := make(chan error, 1)
	go func() { finished <- serveRelay(ctx, &http.Server{Handler: r}, listener, r) }()
	select {
	case err := <-finished:
		t.Fatalf("shutdown returned while session cleanup was still blocked: %v", err)
	case <-time.After(50 * time.Millisecond):
	}
	release <- struct{}{}
	select {
	case err := <-finished:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("server did not return after session cleanup finished")
	}
	if err := <-removed; err != nil {
		t.Fatal(err)
	}
}

func TestTrackCloseReportsMediaErrors(t *testing.T) {
	for _, subscriptionTrack := range []bool{false, true} {
		name := "publication stop"
		if subscriptionTrack {
			name = "subscription replacement"
		}
		t.Run(name, func(t *testing.T) {
			r := newRelay(webrtc.NewAPI(), "test", "secret")
			s, err := r.create()
			if err != nil {
				t.Fatal(err)
			}
			defer r.remove(s)
			local, err := webrtc.NewTrackLocalStaticRTP(webrtc.RTPCodecCapability{
				MimeType: webrtc.MimeTypeVP8, ClockRate: 90000,
			}, "camera", s.id)
			if err != nil {
				t.Fatal(err)
			}
			track := &closeErrorTrack{TrackLocalStaticRTP: local, unbindError: errors.New("fixture unbind failure")}
			defer func() { track.unbindError = nil }()
			transceiver, err := s.pc.AddTransceiverFromTrack(track)
			if err != nil {
				t.Fatal(err)
			}
			if err := transceiver.SetMid("0"); err != nil {
				t.Fatal(err)
			}
			sender := transceiver.Sender()
			if err := sender.Send(sender.GetParameters()); err != nil {
				t.Fatal(err)
			}
			pub := &publication{name: "camera", mid: "0", owner: s, ready: make(chan struct{})}
			item := resource{publication: pub}
			if subscriptionTrack {
				sub := &subscription{track: local, owner: s}
				pub.subscribers = map[*subscription]bool{sub: true}
				item.sender, item.subscription = sender, sub
			} else {
				r.publications[s.id+"/camera"] = pub
			}
			s.resources["0"] = item
			other := &publication{name: "screen", mid: "1", owner: s, ready: make(chan struct{})}
			r.publications[s.id+"/screen"] = other
			s.resources["1"] = resource{publication: other}

			response := serve(r, http.MethodPut, s.id+"/tracks/close", `{"tracks":[{"mid":"0"},{"mid":"1"}],"force":true}`)
			var result exchange
			if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
				t.Fatal(err)
			}
			if response.Code != http.StatusOK || len(result.Tracks) != 2 {
				t.Fatalf("close response: HTTP %d %s", response.Code, response.Body.String())
			}
			if result.Tracks[0].ErrorCode != "close_track_error" || result.Tracks[0].ErrorDescription == "" {
				t.Fatalf("media close failure reported as success: %+v", result.Tracks[0])
			}
			if _, exists := s.resources["0"]; !exists || pub.closed {
				t.Fatal("failed close removed the resource")
			}
			if subscriptionTrack && !pub.subscribers[item.subscription] {
				t.Fatal("failed replacement detached the subscriber")
			}
			if !subscriptionTrack && r.publications[s.id+"/camera"] != pub {
				t.Fatal("failed stop removed the publication")
			}
			if result.Tracks[1].ErrorCode != "" || !other.closed {
				t.Fatalf("failed item prevented the other close: %+v", result.Tracks[1])
			}
			requireOpenSession(t, r, s)
			track.unbindError = nil
			response = serve(r, http.MethodPut, s.id+"/tracks/close", `{"tracks":[{"mid":"0"}],"force":true}`)
			result = exchange{}
			if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
				t.Fatal(err)
			}
			if response.Code != http.StatusOK || len(result.Tracks) != 1 || result.Tracks[0].ErrorCode != "" {
				t.Fatalf("retry close: HTTP %d %s", response.Code, response.Body.String())
			}
			if _, exists := s.resources["0"]; exists {
				t.Fatal("successful close retained the resource")
			}
			if subscriptionTrack && (pub.subscribers[item.subscription] || sender.Track() != nil) {
				t.Fatal("successful close retained the subscription")
			}
			if !subscriptionTrack && (!pub.closed || r.publications[s.id+"/camera"] != nil) {
				t.Fatal("successful close retained the publication")
			}
		})
	}
}

func TestServerFailureStillClosesSessions(t *testing.T) {
	r := newRelay(webrtc.NewAPI(), "test", "secret")
	s, err := r.create()
	if err != nil {
		t.Fatal(err)
	}
	defer r.remove(s)
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	listener.Close()
	err = serveRelay(context.Background(), &http.Server{Handler: r}, listener, r)
	if !errors.Is(err, net.ErrClosed) {
		t.Fatalf("listener failure was lost: %v", err)
	}
	if s.pc.ConnectionState() != webrtc.PeerConnectionStateClosed {
		t.Fatal("serve failure left a session open")
	}
}

func TestServerShutdownReportsPeerCloseError(t *testing.T) {
	r := newRelay(webrtc.NewAPI(), "test", "secret")
	s, err := r.create()
	if err != nil {
		t.Fatal(err)
	}
	defer r.remove(s)
	local, err := webrtc.NewTrackLocalStaticRTP(webrtc.RTPCodecCapability{
		MimeType: webrtc.MimeTypeVP8, ClockRate: 90000,
	}, "camera", s.id)
	if err != nil {
		t.Fatal(err)
	}
	track := &closeErrorTrack{TrackLocalStaticRTP: local, unbindError: errors.New("fixture peer close failure")}
	defer func() { track.unbindError = nil }()
	sender, err := s.pc.AddTrack(track)
	if err != nil {
		t.Fatal(err)
	}
	if err := sender.Send(sender.GetParameters()); err != nil {
		t.Fatal(err)
	}
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	err = serveRelay(ctx, &http.Server{Handler: r}, listener, r)
	if err == nil || !strings.Contains(err.Error(), "fixture peer close failure") {
		t.Fatalf("peer close failure was lost: %v", err)
	}
	if s.pc.ConnectionState() != webrtc.PeerConnectionStateClosed {
		t.Fatal("peer close failure prevented session closure")
	}
}

func TestServerShutdownTimeoutClosesConnectionsAndSessions(t *testing.T) {
	r := newRelay(webrtc.NewAPI(), "test", "secret")
	s, err := r.create()
	if err != nil {
		t.Fatal(err)
	}
	defer r.remove(s)
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	entered, exited := make(chan struct{}), make(chan struct{})
	server := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		close(entered)
		<-req.Context().Done()
		close(exited)
	})}
	defer server.Close()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	finished := make(chan error, 1)
	go func() { finished <- serveRelay(ctx, server, listener, r) }()
	go func() {
		response, err := http.Get("http://" + listener.Addr().String())
		if err == nil {
			response.Body.Close()
		}
	}()
	select {
	case <-entered:
	case <-time.After(5 * time.Second):
		t.Fatal("request did not reach the server")
	}
	cancel()
	select {
	case err := <-finished:
		if !errors.Is(err, context.DeadlineExceeded) {
			t.Fatalf("shutdown timeout was lost: %v", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("server did not enforce the shutdown deadline")
	}
	select {
	case <-exited:
	case <-time.After(time.Second):
		t.Fatal("shutdown timeout did not close the active connection")
	}
	if s.pc.ConnectionState() != webrtc.PeerConnectionStateClosed {
		t.Fatal("shutdown timeout left a session open")
	}
}

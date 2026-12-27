package main

import (
	"context"
	"net/http"
	"strings"
	"sync"
	"testing"

	"github.com/pion/webrtc/v4"
)

func TestPublicationRejectsConflictingOwnershipBeforeMutation(t *testing.T) {
	for _, test := range []struct {
		name   string
		tracks []trackRequest
	}{
		{"occupied mid", []trackRequest{{Location: "local", TrackName: "screen", Mid: "0"}}},
		{"duplicate mid", []trackRequest{{Location: "local", TrackName: "screen", Mid: "1"}, {Location: "local", TrackName: "microphone", Mid: "1"}}},
		{"duplicate name", []trackRequest{{Location: "local", TrackName: "screen", Mid: "1"}, {Location: "local", TrackName: "screen", Mid: "2"}}},
		{"existing name", []trackRequest{{Location: "local", TrackName: "screen", Mid: "1"}, {Location: "local", TrackName: "camera", Mid: "2"}}},
	} {
		t.Run(test.name, func(t *testing.T) {
			r := newRelay(webrtc.NewAPI(), "test", "secret")
			s, err := r.create()
			if err != nil {
				t.Fatal(err)
			}
			defer r.remove(s)
			old := &publication{name: "camera", mid: "0", owner: s, ready: make(chan struct{})}
			r.publications[s.id+"/camera"] = old
			s.resources["0"] = resource{publication: old}
			_, err = r.tracks(context.Background(), s, exchange{
				SessionDescription: &webrtc.SessionDescription{Type: webrtc.SDPTypeOffer, SDP: "invalid"},
				Tracks:             test.tracks,
			})
			if len(r.publications) != 1 || r.publications[s.id+"/camera"] != old ||
				len(s.resources) != 1 || s.resources["0"].publication != old || old.closed {
				t.Fatal("rejected publication changed existing ownership")
			}
			if err == nil || !strings.Contains(err.Error(), "duplicate") && !strings.Contains(err.Error(), "occupied") {
				t.Fatalf("expected ownership validation before SDP processing, got %v", err)
			}
		})
	}
}

func TestPublicationRollbackRacesSessionRemovalBeforeMedia(t *testing.T) {
	for i := 0; i < 50; i++ {
		r := newRelay(webrtc.NewAPI(), "test", "secret")
		s, err := r.create()
		if err != nil {
			t.Fatal(err)
		}
		pub := &publication{name: "camera", mid: "0", owner: s, ready: make(chan struct{})}
		r.publications[s.id+"/camera"] = pub
		s.resources["0"] = resource{publication: pub}
		var workers sync.WaitGroup
		workers.Add(2)
		start := make(chan struct{})
		go func() {
			defer workers.Done()
			<-start
			r.remove(s)
		}()
		go func() {
			defer workers.Done()
			<-start
			s.mu.Lock()
			defer s.mu.Unlock()
			r.releasePublications(s, []*publication{pub})
		}()
		close(start)
		workers.Wait()
		if len(r.publications) != 0 || len(s.resources) != 0 || !pub.closed {
			t.Fatal("competing cleanup left publication state")
		}
		select {
		case <-pub.ready:
		default:
			t.Fatal("competing cleanup did not wake subscribers")
		}
	}
}

func TestPublicationExplicitCloseRacesSessionRemovalBeforeMedia(t *testing.T) {
	for i := 0; i < 50; i++ {
		r := newRelay(webrtc.NewAPI(), "test", "secret")
		s, err := r.create()
		if err != nil {
			t.Fatal(err)
		}
		pub := &publication{name: "camera", mid: "0", owner: s, ready: make(chan struct{})}
		r.publications[s.id+"/camera"] = pub
		s.resources["0"] = resource{publication: pub}
		var workers sync.WaitGroup
		workers.Add(2)
		start := make(chan struct{})
		status := make(chan int, 1)
		go func() {
			defer workers.Done()
			<-start
			r.remove(s)
		}()
		go func() {
			defer workers.Done()
			<-start
			response := serve(r, http.MethodPut, s.id+"/tracks/close", `{"tracks":[{"mid":"0"}],"force":true}`)
			status <- response.Code
		}()
		close(start)
		workers.Wait()
		// Removal may win before HTTP resolves the session.
		if code := <-status; code != http.StatusOK && code != http.StatusNotFound {
			t.Fatalf("close during removal: HTTP %d", code)
		}
		if len(r.publications) != 0 || !pub.closed {
			t.Fatal("competing close left publication state")
		}
		select {
		case <-pub.ready:
		default:
			t.Fatal("competing close did not wake subscribers")
		}
	}
}

func TestPublicationRollbackPreservesOtherOwnership(t *testing.T) {
	r := newRelay(webrtc.NewAPI(), "test", "secret")
	s, err := r.create()
	if err != nil {
		t.Fatal(err)
	}
	defer r.remove(s)
	old := &publication{name: "camera", mid: "0", owner: s, ready: make(chan struct{})}
	current := &publication{name: "camera", mid: "0", owner: s, ready: make(chan struct{})}
	r.publications[s.id+"/camera"] = current
	s.resources["0"] = resource{publication: current}
	s.mu.Lock()
	r.releasePublications(s, []*publication{old})
	r.releasePublications(s, []*publication{old})
	s.mu.Unlock()
	if r.publications[s.id+"/camera"] != current || s.resources["0"].publication != current || current.closed {
		t.Fatal("rollback removed another publication's ownership")
	}
	if !old.closed {
		t.Fatal("rollback did not close its own publication")
	}
}

func TestPublicationCloseAfterMediaIsIdempotent(t *testing.T) {
	local, err := webrtc.NewTrackLocalStaticRTP(webrtc.RTPCodecCapability{MimeType: webrtc.MimeTypeVP8, ClockRate: 90000}, "camera", "publisher")
	if err != nil {
		t.Fatal(err)
	}
	pub := &publication{ready: make(chan struct{}), track: local}
	close(pub.ready)
	pub.close()
	pub.close()
	if !pub.closed || pub.track != local {
		t.Fatal("closing a ready publication did not preserve its track and close state")
	}
}

func TestPublicationBatchCommitsMatchingMIDs(t *testing.T) {
	r := newRelay(webrtc.NewAPI(), "test", "secret")
	s, err := r.create()
	if err != nil {
		t.Fatal(err)
	}
	defer r.remove(s)
	publisher, err := webrtc.NewPeerConnection(webrtc.Configuration{})
	if err != nil {
		t.Fatal(err)
	}
	defer publisher.Close()
	for _, kind := range []webrtc.RTPCodecType{webrtc.RTPCodecTypeVideo, webrtc.RTPCodecTypeAudio} {
		if _, err := publisher.AddTransceiverFromKind(kind); err != nil {
			t.Fatal(err)
		}
	}
	offer, err := publisher.CreateOffer(nil)
	if err != nil {
		t.Fatal(err)
	}
	requested := []trackRequest{
		{Location: "local", TrackName: "camera", Mid: publisher.GetTransceivers()[0].Mid()},
		{Location: "local", TrackName: "microphone", Mid: publisher.GetTransceivers()[1].Mid()},
	}
	if _, err := r.tracks(context.Background(), s, exchange{SessionDescription: &offer, Tracks: requested}); err != nil {
		t.Fatal(err)
	}
	if len(s.resources) != 2 || len(r.publications) != 2 {
		t.Fatal("valid batch did not register both publications")
	}
	for _, track := range requested {
		pub := r.publications[s.id+"/"+track.TrackName]
		if pub == nil || pub.mid != track.Mid || pub.owner != s || s.resources[track.Mid].publication != pub {
			t.Fatalf("name and MID ownership differ for %s", track.TrackName)
		}
	}
}

func TestPublicationRejectsRemovedSession(t *testing.T) {
	r := newRelay(webrtc.NewAPI(), "test", "secret")
	s, err := r.create()
	if err != nil {
		t.Fatal(err)
	}
	r.remove(s)
	_, err = r.tracks(context.Background(), s, exchange{
		SessionDescription: &webrtc.SessionDescription{Type: webrtc.SDPTypeOffer, SDP: "invalid"},
		Tracks:             []trackRequest{{Location: "local", TrackName: "camera", Mid: "0"}},
	})
	if err == nil || err.Error() != "session is closed" {
		t.Fatalf("expected closed session rejection before SDP processing, got %v", err)
	}
	if len(s.resources) != 0 || len(r.publications) != 0 {
		t.Fatal("publication registered after session removal")
	}
}

func TestPublicationCleanupAlreadyClosedBeforeMedia(t *testing.T) {
	for _, cleanup := range []string{"remove", "explicit close"} {
		t.Run(cleanup, func(t *testing.T) {
			r := newRelay(webrtc.NewAPI(), "test", "secret")
			s, err := r.create()
			if err != nil {
				t.Fatal(err)
			}
			defer r.remove(s)
			pub := &publication{name: "camera", mid: "0", owner: s, ready: make(chan struct{}), closed: true}
			close(pub.ready)
			// Teardown may retain a publication pointer after a competing path
			// has already closed it, before any RTP track was attached.
			r.publications[s.id+"/camera"] = pub
			s.resources["0"] = resource{publication: pub}
			if cleanup == "remove" {
				r.remove(s)
			} else {
				response := serve(r, http.MethodPut, s.id+"/tracks/close", `{"tracks":[{"mid":"0"}],"force":true}`)
				if response.Code != http.StatusOK {
					t.Fatalf("close: HTTP %d", response.Code)
				}
			}
			if r.publications[s.id+"/camera"] != nil {
				t.Fatal("closed publication remains registered")
			}
			select {
			case <-pub.ready:
			default:
				t.Fatal("teardown did not wake pending subscribers")
			}
		})
	}
}

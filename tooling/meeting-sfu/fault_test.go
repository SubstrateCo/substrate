package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/pion/webrtc/v4"
)

func TestCloseFaultIsAuthenticatedAndTargetsOneTransport(t *testing.T) {
	for _, selector := range []string{"sessionId", "iceUsernameFragment"} {
		t.Run(selector, func(t *testing.T) {
			r := newRelay(webrtc.NewAPI(), "test", "secret")
			target, err := r.create()
			if err != nil {
				t.Fatal(err)
			}
			defer r.remove(target)
			other, err := r.create()
			if err != nil {
				t.Fatal(err)
			}
			defer r.remove(other)
			value := target.id
			if selector == "iceUsernameFragment" {
				if _, err := target.pc.AddTransceiverFromKind(webrtc.RTPCodecTypeVideo); err != nil {
					t.Fatal(err)
				}
				offer, err := description(target.pc, true)
				if err != nil {
					t.Fatal(err)
				}
				for _, line := range strings.Split(offer.SDP, "\r\n") {
					if strings.HasPrefix(line, "a=ice-ufrag:") {
						value = strings.TrimPrefix(line, "a=ice-ufrag:")
						break
					}
				}
			}
			body, _ := json.Marshal(map[string]string{selector: value})
			request := func(auth bool) *httptest.ResponseRecorder {
				req := httptest.NewRequest(http.MethodPost, "/__local/fault/close", bytes.NewReader(body))
				if auth {
					req.Header.Set("Authorization", "Bearer secret")
				}
				response := httptest.NewRecorder()
				r.ServeHTTP(response, req)
				return response
			}
			if response := request(false); response.Code != http.StatusUnauthorized {
				t.Fatalf("unauthenticated fault: HTTP %d", response.Code)
			}
			if target.pc.ConnectionState() == webrtc.PeerConnectionStateClosed {
				t.Fatal("unauthenticated request closed transport")
			}
			if response := request(true); response.Code != http.StatusOK {
				t.Fatalf("fault: HTTP %d: %s", response.Code, response.Body.String())
			}
			if target.pc.ConnectionState() != webrtc.PeerConnectionStateClosed {
				t.Fatal("selected Pion transport was not closed")
			}
			r.mu.Lock()
			targetRetained, otherRetained := r.sessions[target.id] != nil, r.sessions[other.id] == other
			r.mu.Unlock()
			if targetRetained || !otherRetained || other.pc.ConnectionState() == webrtc.PeerConnectionStateClosed {
				t.Fatal("fault did not isolate the selected session")
			}
			if response := request(true); response.Code != http.StatusNotFound {
				t.Fatalf("closed session still addressable: HTTP %d", response.Code)
			}
		})
	}
}

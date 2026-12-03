package main

import (
	"encoding/json"
	"log"
	"net/http"
	"strings"
)

// Local test control only. Never add this route to a production provider adapter.
// Closing Pion closes the real ICE/DTLS transport; no browser state is simulated.
func (r *relay) closeFault(w http.ResponseWriter, req *http.Request) {
	if req.Method != http.MethodPost {
		w.Header().Set("Allow", http.MethodPost)
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"errorCode": "method_not_allowed"})
		return
	}
	var input struct {
		SessionID           string `json:"sessionId"`
		ICEUsernameFragment string `json:"iceUsernameFragment"`
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, req.Body, 4096))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&input); err != nil || (input.SessionID == "") == (input.ICEUsernameFragment == "") {
		writeJSON(w, http.StatusBadRequest, map[string]string{"errorCode": "one_session_selector_required"})
		return
	}
	r.mu.Lock()
	var selected *session
	if input.SessionID != "" {
		selected = r.sessions[input.SessionID]
	} else {
		for _, candidate := range r.sessions {
			sdp := candidate.pc.LocalDescription()
			if sdp == nil {
				continue
			}
			for _, line := range strings.Split(sdp.SDP, "\r\n") {
				if line == "a=ice-ufrag:"+input.ICEUsernameFragment {
					selected = candidate
					break
				}
			}
			if selected != nil {
				break
			}
		}
	}
	r.mu.Unlock()
	if selected == nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"errorCode": "session_not_found"})
		return
	}
	selected.mu.Lock()
	r.remove(selected)
	selected.mu.Unlock()
	log.Printf("LOCAL FAULT: closed session %s", selected.id)
	writeJSON(w, http.StatusOK, map[string]string{"sessionId": selected.id, "status": "closed"})
}

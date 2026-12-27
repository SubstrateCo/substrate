package main

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/pion/rtcp"
	"github.com/pion/rtp"
	"github.com/pion/sdp/v3"
	"github.com/pion/webrtc/v4"
)

func TestPeriodicKeyframeLayerBudget(t *testing.T) {
	for _, rids := range [][]string{{""}, {"h", "m", "l"}} {
		t.Run(rids[0]+"video", func(t *testing.T) {
			settings := webrtc.SettingEngine{}
			settings.SetIncludeLoopbackCandidate(true)
			settings.SetNetworkTypes([]webrtc.NetworkType{webrtc.NetworkTypeUDP4})
			media := &webrtc.MediaEngine{}
			if err := media.RegisterDefaultCodecs(); err != nil {
				t.Fatal(err)
			}
			for _, uri := range []string{sdp.SDESMidURI, sdp.SDESRTPStreamIDURI} {
				if err := media.RegisterHeaderExtension(webrtc.RTPHeaderExtensionCapability{URI: uri}, webrtc.RTPCodecTypeVideo); err != nil {
					t.Fatal(err)
				}
			}
			api := webrtc.NewAPI(webrtc.WithSettingEngine(settings), webrtc.WithMediaEngine(media))
			r := newRelay(api, "test", "secret")
			s, err := r.create()
			if err != nil {
				t.Fatal(err)
			}
			defer r.remove(s)
			client, err := api.NewPeerConnection(webrtc.Configuration{})
			if err != nil {
				t.Fatal(err)
			}
			defer client.Close()
			var sender *webrtc.RTPSender
			var tracks []*webrtc.TrackLocalStaticRTP
			for _, rid := range rids {
				track, err := webrtc.NewTrackLocalStaticRTP(
					webrtc.RTPCodecCapability{MimeType: webrtc.MimeTypeVP8, ClockRate: 90000},
					"camera", "publisher", webrtc.WithRTPStreamID(rid),
				)
				if err != nil {
					t.Fatal(err)
				}
				if sender == nil {
					sender, err = client.AddTrack(track)
				} else {
					err = sender.AddEncoding(track)
				}
				if err != nil {
					t.Fatal(err)
				}
				tracks = append(tracks, track)
			}
			var mu sync.Mutex
			counts := make(map[uint32]int)
			readFeedback := func(rid string) {
				for {
					var packets []rtcp.Packet
					var err error
					if rid == "" {
						packets, _, err = sender.ReadRTCP()
					} else {
						packets, _, err = sender.ReadSimulcastRTCP(rid)
					}
					if err != nil {
						return
					}
					mu.Lock()
					for _, packet := range packets {
						if pli, ok := packet.(*rtcp.PictureLossIndication); ok {
							counts[pli.MediaSSRC]++
						}
					}
					mu.Unlock()
				}
			}
			for _, rid := range rids {
				go readFeedback(rid)
			}
			offer, err := description(client, true)
			if err != nil {
				t.Fatal(err)
			}
			result, err := r.tracks(context.Background(), s, exchange{
				SessionDescription: offer,
				Tracks: []trackRequest{{Location: "local", TrackName: "camera",
					Mid: client.GetTransceivers()[0].Mid()}},
			})
			if err != nil {
				t.Fatal(err)
			}
			if err := client.SetRemoteDescription(*result.(map[string]any)["sessionDescription"].(*webrtc.SessionDescription)); err != nil {
				t.Fatal(err)
			}
			var midID, ridID uint8
			for _, extension := range sender.GetParameters().HeaderExtensions {
				switch extension.URI {
				case sdp.SDESMidURI:
					midID = uint8(extension.ID)
				case sdp.SDESRTPStreamIDURI:
					ridID = uint8(extension.ID)
				}
			}
			ctx, stop := context.WithCancel(context.Background())
			defer stop()
			go func() {
				ticker := time.NewTicker(20 * time.Millisecond)
				defer ticker.Stop()
				var sequence uint16
				for {
					select {
					case <-ctx.Done():
						return
					case <-ticker.C:
						sequence++
						for _, track := range tracks {
							packet := &rtp.Packet{
								Header:  rtp.Header{Version: 2, SequenceNumber: sequence, Timestamp: uint32(sequence) * 1800},
								Payload: []byte{0x10, 0x00},
							}
							if track.RID() != "" {
								_ = packet.SetExtension(midID, []byte("0"))
								_ = packet.SetExtension(ridID, []byte(track.RID()))
							}
							_ = track.WriteRTP(packet)
						}
					}
				}
			}()
			// Measure one periodic interval, not initial negotiation feedback.
			// The budget is one PLI per live video layer, not layers squared.
			time.Sleep(3 * time.Second)
			mu.Lock()
			if len(counts) != len(rids) {
				t.Errorf("PLI targets: got %v, want %d layers", counts, len(rids))
			}
			for ssrc, count := range counts {
				if count != 1 {
					t.Errorf("SSRC %d: %d periodic PLIs, want 1", ssrc, count)
				}
			}
			t.Logf("periodic PLI counts: %v", counts)
			mu.Unlock()

			// End the RTP read loops without closing the PeerConnection.
			stop()
			for _, receiver := range s.pc.GetReceivers() {
				if err := receiver.Stop(); err != nil {
					t.Fatal(err)
				}
			}
			mu.Lock()
			before := 0
			for _, count := range counts {
				before += count
			}
			mu.Unlock()
			time.Sleep(2500 * time.Millisecond)
			mu.Lock()
			defer mu.Unlock()
			after := 0
			for _, count := range counts {
				after += count
			}
			if after != before {
				t.Errorf("ended layer read loops still requested keyframes: %d -> %d", before, after)
			}
		})
	}
}

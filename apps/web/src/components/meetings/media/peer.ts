import type { MediaDescription, MediaExchange, MeetingMediaSignaling } from "./types";

export function checkExchange(response: MediaExchange) {
  const error = response.errorCode ? response : response.tracks?.find((track) => track.errorCode);
  if (error) throw new Error(error.errorDescription ?? error.errorCode);
}

function candidateSummary(sdp?: string) {
  const lines = sdp?.split(/\r?\n/).filter((line) => line.startsWith("a=candidate:")) ?? [];
  const types = ["host", "srflx", "relay", "prflx"];
  return `${lines.length} (${types
    .map((type) => `${type}=${lines.filter((line) => line.includes(` typ ${type}`)).length}`)
    .join(", ")})`;
}

function peerState(pc: RTCPeerConnection, submittedSdp?: string) {
  // Do not put SDP, candidate addresses, or TURN credentials into user-visible errors.
  return `connection=${pc.connectionState}, ICE=${pc.iceConnectionState}, gathering=${pc.iceGatheringState}, signaling=${pc.signalingState}; local candidates=${candidateSummary(pc.localDescription?.sdp)}, remote candidates=${candidateSummary(pc.remoteDescription?.sdp)}${submittedSdp === undefined ? "" : `; submitted local candidates=${candidateSummary(submittedSdp)}`}`;
}

function waitFor(
  pc: RTCPeerConnection,
  event: "icegatheringstatechange" | "connectionstatechange",
  ready: () => boolean,
  phase: string,
  allowGatheredCandidates = false,
  submittedSdp?: string,
): Promise<void> {
  if (ready()) return Promise.resolve();
  const failedState = () =>
    pc.connectionState === "failed" ||
    pc.connectionState === "closed" ||
    pc.iceConnectionState === "failed";
  if (failedState()) {
    return Promise.reject(
      new Error(`Media peer failed while ${phase} (${peerState(pc, submittedSdp)}).`),
    );
  }
  return new Promise((resolve, reject) => {
    const finish = (error?: Error) => {
      clearTimeout(timer);
      pc.removeEventListener(event, changed);
      pc.removeEventListener("connectionstatechange", failed);
      pc.removeEventListener("iceconnectionstatechange", failed);
      if (error) reject(error);
      else resolve();
    };
    const changed = () => {
      if (ready()) finish();
    };
    const failed = () => {
      if (failedState()) {
        finish(new Error(`Media peer failed while ${phase} (${peerState(pc, submittedSdp)}).`));
      }
    };
    const timer = setTimeout(() => {
      // Match Cloudflare's bounded ICE gathering recipe. An unreachable STUN server
      // must not discard usable host/relay candidates already present in the SDP.
      if (
        allowGatheredCandidates &&
        pc.localDescription?.sdp.split(/\r?\n/).some((line) => line.startsWith("a=candidate:"))
      ) {
        finish();
      } else {
        finish(new Error(`Timed out ${phase} (${peerState(pc, submittedSdp)}).`));
      }
    }, 10_000);
    pc.addEventListener(event, changed);
    pc.addEventListener("connectionstatechange", failed);
    pc.addEventListener("iceconnectionstatechange", failed);
  });
}

export async function localDescription(
  pc: RTCPeerConnection,
  type: "offer" | "answer",
): Promise<MediaDescription> {
  await pc.setLocalDescription(type === "offer" ? await pc.createOffer() : await pc.createAnswer());
  await waitFor(
    pc,
    "icegatheringstatechange",
    () => pc.iceGatheringState === "complete",
    `gathering ICE candidates for local ${type}`,
    true,
  );
  const description = pc.localDescription;
  if (!description?.sdp) throw new Error("Missing local media description.");
  return { type, sdp: description.sdp };
}

export function withOpusDtx(sdp: string): string {
  return sdp
    .split(/(?=^m=)/m)
    .map((section) => {
      const payloads = new Set(
        [...section.matchAll(/^a=rtpmap:(\d+) opus\/48000(?:\/\d+)?[ \t]*\r?$/gm)].map(
          (match) => match[1],
        ),
      );
      return section.replace(/^a=fmtp:(\d+)[ \t]+[^\r\n]*/gm, (line, payload: string) =>
        payloads.has(payload) && !/(?:[ ;\t])usedtx=1(?:[ ;\t]|$)/.test(line)
          ? `${line};usedtx=1`
          : line,
      );
    })
    .join("");
}

export async function applyExchange(
  pc: RTCPeerConnection,
  sessionId: string,
  response: MediaExchange,
  signaling: Pick<MeetingMediaSignaling, "renegotiate">,
  current: () => boolean,
  options?: { opusDtx?: boolean; localDescription?: MediaDescription },
) {
  if (!current()) throw new Error("Superseded media connection.");
  let submittedSdp = options?.localDescription?.sdp;
  // Apply even a partial response's SDP before abandoning the connection.
  if (response.sessionDescription) {
    await pc.setRemoteDescription(
      options?.opusDtx
        ? { ...response.sessionDescription, sdp: withOpusDtx(response.sessionDescription.sdp) }
        : response.sessionDescription,
    );
    if (response.sessionDescription.type === "offer") {
      const answer = await localDescription(pc, "answer");
      submittedSdp = answer.sdp;
      if (!current()) throw new Error("Superseded media connection.");
      checkExchange(await signaling.renegotiate(sessionId, answer));
    }
  } else if (response.requiresImmediateRenegotiation) {
    throw new Error("Missing SFU offer.");
  }
  checkExchange(response);
  if (!current()) throw new Error("Superseded media connection.");
  if (!response.sessionDescription) throw new Error("Missing SFU media description.");
  await waitFor(
    pc,
    "connectionstatechange",
    () => pc.connectionState === "connected",
    `connecting to the SFU after remote ${response.sessionDescription.type}`,
    false,
    submittedSdp,
  );
}

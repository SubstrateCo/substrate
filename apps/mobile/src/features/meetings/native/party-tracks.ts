import { PartyTracks, setLogLevel } from "partytracks/client";

setLogLevel("none");

/**
 * Loaded only after `nativeWebRTC()` installed the globals PartyTracks reads while its module
 * loads (`EventTarget`) and while it runs (`RTCPeerConnection`, `crypto.randomUUID`).
 */
export function createPartyTracks(config: ConstructorParameters<typeof PartyTracks>[0]) {
  return new PartyTracks(config);
}

export { createAcpAdapter as connectAcpAdapter } from "./adapter.ts";
import type { OpenAcpPeer } from "./api.ts";
import { openAcpPeerWith } from "./connection/peer.ts";

export const openAcpPeer: OpenAcpPeer = openAcpPeerWith;
export * from "./api.ts";

import { antigravityPeerV1 } from "../../adapters/antigravity/peer.ts";
import type { AcpUpdate } from "../driver.ts";
import type { InitializeResponse, SessionUpdate } from "@agentclientprotocol/sdk/unstable";
import { z } from "zod";

export interface ChildWorkV1 {
  readonly active: boolean;
  readonly expectsFollowUp: boolean;
  onUpdate(update: SessionUpdate): "forwarded" | "command" | undefined;
}

export interface PeerStrategyV1 {
  readonly promptSteering: boolean;
  readonly promptAppendExtension: boolean;
  createChildWork?(sessionId: string): ChildWorkV1;
  forwardedChild?(
    sessionId: string,
    update: SessionUpdate,
  ): { sessionId: string; progress: AcpUpdate | undefined } | undefined;
  permissionChild?(sessionId: string, toolCallId: string): string | undefined;
}

export const standardPeerV1: PeerStrategyV1 = {
  promptSteering: false,
  promptAppendExtension: false,
};

const promptMeta = z.object({
  antigravity: z.object({ systemPrompt: z.object({ append: z.literal(true) }) }),
});

export function peerStrategyV1(initialized: InitializeResponse): PeerStrategyV1 {
  // Extensions remain advertisement-driven, including on peers with another name.
  const promptAppendExtension = promptMeta.safeParse(initialized.agentCapabilities?._meta).success;
  if (initialized.agentInfo?.name !== "Antigravity ACP Server")
    return { ...standardPeerV1, promptAppendExtension };
  return antigravityPeerV1(initialized.agentInfo.version, promptAppendExtension);
}

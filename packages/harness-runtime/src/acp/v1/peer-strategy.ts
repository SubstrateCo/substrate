import { compareVersions, parseVersion } from "../detect/detect.ts";
import type { AcpUpdate } from "../driver.ts";
import {
  AntigravityChildWork,
  antigravityChildSessionId,
  antigravityForwardedChildV1,
} from "./antigravity-children.ts";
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
  const version = parseVersion(initialized.agentInfo.version);
  return {
    // agy changelog 1.5.0 documents steering via a second session/prompt.
    // t3code apps/server/src/provider/acp/AntigravityAcpSupport.ts:89-98 corroborates the gate.
    promptSteering: version !== undefined && compareVersions(version, "1.5.0") >= 0,
    promptAppendExtension,
    createChildWork: (sessionId) => new AntigravityChildWork(sessionId),
    forwardedChild: antigravityForwardedChildV1,
    permissionChild: antigravityChildSessionId,
  };
}

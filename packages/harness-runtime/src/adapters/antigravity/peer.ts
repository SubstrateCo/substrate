import { compareVersions, parseVersion } from "../../acp/detect/detect.ts";
import type { PeerStrategyV1 } from "../../acp/v1/peer-strategy.ts";
import {
  AntigravityChildWork,
  antigravityChildSessionId,
  antigravityForwardedChildV1,
} from "./children.ts";

export function antigravityPeerV1(
  agentVersion: string,
  promptAppendExtension: boolean,
): PeerStrategyV1 {
  const version = parseVersion(agentVersion);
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

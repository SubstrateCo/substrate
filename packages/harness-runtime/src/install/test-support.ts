import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import type { AgentDetection } from "../acp/detect/detect.ts";

export function missing(harness: HarnessKind): AgentDetection {
  return { harness, code: "not-installed", reason: `${harness} is not on PATH.` };
}

export function detected(
  harness: HarnessKind,
  version: string,
  command = `C:\\bin\\${harness}.exe`,
) {
  return {
    harness,
    cli: { command, version },
    launch: { harness, command, args: [], version },
  } satisfies AgentDetection;
}

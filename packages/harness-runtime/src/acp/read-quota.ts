import type { HarnessKind, LocalQuota } from "@substrate/contracts/harness-runtime";

import { runtimeLimits } from "../limits.ts";
import { canReadAntigravityQuota, readLocalAntigravityQuota } from "./antigravity-quota.ts";
import type { AcpPeer } from "./api.ts";
import { requireAgent } from "./detect/detect.ts";
import { openAcpPeer } from "./index.ts";
import { readOpenCodeQuota } from "./opencode-quota.ts";
import { Effect, Schedule } from "effect";

export const readPeerQuota = Effect.fnUntraced(function* (
  peer: AcpPeer,
  cwd: string,
  signal: AbortSignal,
): Effect.fn.Return<LocalQuota | null> {
  const quota = peer.probeQuota
    ? yield* peer.probeQuota(cwd, signal).pipe(Effect.orElseSucceed(() => null))
    : null;
  if (peer.capabilities.authStatus) {
    // codex-acp/dist/index.js:57943 returns unknown after 100ms while the account read continues.
    const auth = yield* Effect.suspend(() => peer.authStatus(signal)).pipe(
      Effect.orElseSucceed(() => null),
      Effect.repeat({
        schedule: Schedule.exponential(150),
        times: 3,
        while: (status) =>
          peer.launch.harness === "codex" && status?.state === "unknown" && !signal.aborted,
      }),
    );
    if (auth?.state === "unauthenticated") return null;
    if (auth?.state === "authenticated" && auth.accounts?.length)
      return { pools: quota?.pools ?? [], accounts: auth.accounts };
  }
  return quota;
});

export const readQuota = Effect.fn("harness.readQuota")(function* (
  harness: HarnessKind,
  cwd: string,
  shutdown: AbortSignal,
) {
  const launch = yield* requireAgent(harness);
  if (harness === "antigravity" && canReadAntigravityQuota(launch))
    return yield* readLocalAntigravityQuota(launch);
  if (harness === "opencode") {
    const consoleQuota = yield* readOpenCodeQuota(launch, cwd).pipe(
      Effect.orElseSucceed(() => null),
    );
    if (consoleQuota) return consoleQuota;
  }
  const signal = AbortSignal.any([
    shutdown,
    AbortSignal.timeout(runtimeLimits.discovery.discoveryTimeoutMs),
  ]);
  return yield* Effect.acquireUseRelease(
    openAcpPeer(launch, { cwd, signal }),
    (peer) => readPeerQuota(peer, cwd, signal),
    (peer) => peer.close(),
  );
});

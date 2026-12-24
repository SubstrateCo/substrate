import type { QuotaSnapshot } from "@substrate/contracts/harness-runtime";

import { overrideEnvironment } from "../process/process.ts";
import type { AcpAuthStatus, AcpLaunch } from "./api.ts";
import { compareVersions, parseVersion } from "./detect/detect.ts";
import { quotaResetTime } from "./quota.ts";
import { Clock, Effect } from "effect";
import { execFile } from "node:child_process";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import { z } from "zod";

const usageOutput = z.object({
  status: z.literal("SUCCESS"),
  command: z.object({
    name: z.literal("usage"),
    data: z.object({
      groups: z.array(
        z.object({
          buckets: z.array(z.unknown()).optional(),
        }),
      ),
    }),
  }),
});

const usageBucket = z.object({
  id: z.enum(["gemini-5h", "gemini-weekly", "3p-5h", "3p-weekly"]),
  remaining_fraction: z.number(),
  reset_time: z.string().optional().catch(undefined),
});
const quotaRefreshMs = 5 * 60_000;

export function parseAntigravityQuota(stdout: string): QuotaSnapshot | undefined {
  let decoded: z.infer<typeof usageOutput> | undefined;
  try {
    decoded = usageOutput.safeParse(JSON.parse(stdout)).data;
  } catch {
    return undefined;
  }
  if (!decoded) return undefined;

  // Use known bucket IDs and fixed labels. CLI identity fields and arbitrary text stay local.
  const pools: QuotaSnapshot["pools"] = [
    { poolId: "gemini", label: "Gemini", meters: [] },
    { poolId: "claude-gpt", label: "Claude and GPT", meters: [] },
  ];
  const seen = new Set<string>();
  for (const group of decoded.command.data.groups) {
    for (const raw of group.buckets ?? []) {
      const bucket = usageBucket.safeParse(raw).data;
      if (!bucket || seen.has(bucket.id)) continue;
      seen.add(bucket.id);
      const pool = pools[bucket.id.startsWith("gemini-") ? 0 : 1]!;
      const weekly = bucket.id.endsWith("-weekly");
      const resetsAt = quotaResetTime(bucket.reset_time);
      pool.meters.push({
        meterId: bucket.id,
        label: weekly ? "Weekly" : "Five-hour",
        window: weekly ? "weekly" : "5h",
        usedPercent: Math.max(0, Math.min(100, (1 - bucket.remaining_fraction) * 100)),
        ...(resetsAt && { resetsAt }),
      });
    }
  }
  const measured = pools.filter((pool) => pool.meters.length);
  return measured.length ? { pools: measured } : undefined;
}

export function canReadAntigravityQuota(launch: AcpLaunch, env = process.env) {
  const version = parseVersion(launch.version);
  // `usage` reads the default CLI sign-in. A custom ACP home or auth method can be a different account.
  return (
    launch.harness === "antigravity" &&
    version !== undefined &&
    compareVersions(version, "1.5.22") >= 0 &&
    launch.args.length === 1 &&
    launch.args[0] === "acp" &&
    Object.keys(launch.env ?? {}).every((key) => key.toUpperCase() === "PATH") &&
    !Object.entries(env).some(
      ([key, value]) =>
        value &&
        /^(GEMINI_HOME|AGY_(ACP|CLI)_FORCE_FILE_(TOKEN_)?STORAGE|AGY_ACP_(CCPA_PROJECT|ENABLE_OAUTH)|GEMINI_API_KEY|GOOGLE_API_KEY|GOOGLE_APPLICATION_CREDENTIALS|GOOGLE_GENAI_USE_VERTEXAI)$/i.test(
          key,
        ),
    )
  );
}

export type AntigravityUsageCommand = (launch: AcpLaunch, signal: AbortSignal) => Promise<string>;

const exec = promisify(execFile);
const runUsage: AntigravityUsageCommand = async (launch, signal) => {
  const child = exec(launch.command, ["usage", "--json"], {
    cwd: tmpdir(),
    env: overrideEnvironment(overrideEnvironment(process.env, launch.env), {
      AGY_CLI_DISABLE_AUTO_UPDATE: "true",
    }),
    signal,
    timeout: 30_000,
    maxBuffer: 256 * 1024,
    windowsHide: true,
  });
  child.child.stdin?.end();
  return (await child).stdout;
};

interface PendingProbe {
  controller: AbortController;
  result: Promise<QuotaSnapshot | undefined>;
  listeners: number;
}

const pending = new Map<string, PendingProbe>();

/** Share only in-flight reads. A later session may have a different CLI sign-in. */
function readAntigravityQuota(launch: AcpLaunch, run = runUsage) {
  const key = JSON.stringify([launch.command, launch.env]);
  return Effect.acquireUseRelease(
    Effect.sync(() => {
      let probe = pending.get(key);
      if (!probe) {
        const controller = new AbortController();
        probe = {
          controller,
          listeners: 0,
          result: Promise.resolve()
            .then(() => run(launch, controller.signal))
            .then(parseAntigravityQuota, () => undefined),
        };
        pending.set(key, probe);
      }
      probe.listeners += 1;
      return probe;
    }),
    (probe) => Effect.promise(() => probe.result),
    (probe) =>
      Effect.sync(() => {
        probe.listeners -= 1;
        if (probe.listeners === 0) {
          pending.delete(key);
          probe.controller.abort();
        }
      }),
  );
}

export const makeAntigravityQuotaRefresh = Effect.fnUntraced(function* (
  launch: AcpLaunch,
  closed: Promise<void>,
  publish: (quota: QuotaSnapshot | null) => void,
  run?: AntigravityUsageCommand,
) {
  const scope = yield* Effect.scope;
  let lastRead: number | undefined;
  let published = false;
  let authRevision = 0;
  let authState: AcpAuthStatus["state"] = "unknown";
  let disconnected = false;
  const onClosed = Effect.promise(() => closed).pipe(
    Effect.tap(() => Effect.sync(() => (disconnected = true))),
    Effect.as(undefined),
  );
  return {
    authChanged: (state: AcpAuthStatus["state"]) => {
      authState = state;
      authRevision += 1;
      if (published) publish(null);
      published = false;
    },
    refresh: Effect.gen(function* () {
      if (disconnected || authState === "unauthenticated" || authState === "not_required") return;
      const now = yield* Clock.currentTimeMillis;
      if (lastRead !== undefined && now - lastRead < quotaRefreshMs) return;
      lastRead = now;
      const revision = authRevision;
      yield* readAntigravityQuota(launch, run).pipe(
        Effect.raceFirst(onClosed),
        Effect.tap((snapshot) =>
          Effect.sync(() => {
            if (disconnected || revision !== authRevision) return;
            if (snapshot || published) publish(snapshot ?? null);
            published = snapshot !== undefined;
          }),
        ),
        Effect.forkIn(scope),
      );
    }),
  };
});

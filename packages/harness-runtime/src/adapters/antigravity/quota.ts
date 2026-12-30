import type { QuotaSnapshot } from "@substrate/contracts/harness-runtime";

import type { AcpAuthStatus, AcpLaunch } from "../../acp/api.ts";
import { compareVersions, parseVersion } from "../../acp/detect/detect.ts";
import type { UsageCommand } from "../../acp/quota-fallback.ts";
import { quotaResetTime, type QuotaPolicy } from "../../acp/quota.ts";
import { nativeCall } from "../../native.ts";
import { overrideEnvironment } from "../../process/process.ts";
import { Cache, Clock, Effect } from "effect";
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

const antigravityLimit = /\b(?:QUOTA_EXHAUSTED|RESOURCE_EXHAUSTED)\b|\b[A-Z_]+ \(code 429\):/;
const antigravityReset = /\bquotaResetTimeStamp"?\s*:\s*"?([^\s\]",}]+)/;
const antigravityData = z.object({
  status: z.string().optional(),
  reason: z.string().optional(),
  quotaResetTimeStamp: z.string().optional(),
});

export const antigravityQuotaFailure: NonNullable<QuotaPolicy["providerErrors"]> = (
  native,
  details,
) => {
  const message = native?.message ?? "";
  const data = antigravityData.safeParse(native?.data).data;
  const providerLimit = [message, data?.status, data?.reason].some((value) =>
    antigravityLimit.test(value ?? ""),
  );
  if (native?.code !== 429 && !providerLimit) return undefined;

  const resetsAt =
    details.resetsAt ??
    quotaResetTime(data?.quotaResetTimeStamp ?? antigravityReset.exec(message)?.[1]);
  return { ...details, ...(resetsAt && { resetsAt }) };
};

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

const exec = promisify(execFile);
async function runCli(launch: AcpLaunch, signal: AbortSignal, args: string[]) {
  const child = exec(launch.command, args, {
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
}

const runUsage: UsageCommand = (launch, signal) => runCli(launch, signal, ["usage", "--json"]);

export function parseAntigravityAccount(stdout: string) {
  const match = /^Signed in as (\S+) \(Google OAuth\)\.$/.exec(stdout.trim());
  const email = z.email().max(500).safeParse(match?.[1]).data;
  return email ? { label: email, email, active: true } : undefined;
}

function readUsage(launch: AcpLaunch, run: UsageCommand) {
  return nativeCall((signal) => run(launch, signal)).pipe(
    Effect.map(parseAntigravityQuota),
    Effect.orElseSucceed(() => undefined),
  );
}

/** A refresh after switching accounts must not join a previous session's pending read. */
export function readLocalAntigravityQuota(launch: AcpLaunch) {
  return Effect.all(
    [
      readUsage(launch, runUsage),
      nativeCall(async (signal) =>
        parseAntigravityAccount(await runCli(launch, signal, ["login", "--status"])),
      ).pipe(Effect.orElseSucceed(() => undefined)),
    ],
    { concurrency: 2 },
  ).pipe(
    Effect.map(([quota, account]) =>
      account ? { pools: quota?.pools ?? [], accounts: [account] } : (quota ?? null),
    ),
  );
}

/** Share only in-flight reads. A later session may have a different CLI sign-in. */
const pending = Effect.runSync(
  Cache.make({
    capacity: Infinity,
    timeToLive: 0,
    lookup: ({ launch, run }: { launch: AcpLaunch; run: UsageCommand }) => readUsage(launch, run),
  }),
);

export const makeAntigravityQuotaRefresh = Effect.fnUntraced(function* (
  launch: AcpLaunch,
  closed: Promise<void>,
  publish: (quota: QuotaSnapshot | null) => void,
  run = runUsage,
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
      yield* Cache.get(pending, { launch, run }).pipe(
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

import { tryBackgroundWork } from "../../shared/background-work-error";
import { parseRetryAfterMs } from "../../shared/retry-after";
import { createWakeLoop } from "../../shared/wake-loop";
import { Clock, Effect, Stream } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { z } from "zod";

const hour = 60 * 60_000;
const retryMs = 5 * 60_000;
const domain = z
  .string()
  .max(253)
  .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/);
const list = z
  .object({
    count: z.number().int().positive(),
    domains: z.array(domain).min(1).max(500_000),
  })
  .refine((value) => value.count === value.domains.length);

type Snapshot = {
  domains: string[];
  fetchedAt: Date | null;
};

export interface FreemailStore {
  read(): Promise<Snapshot | undefined>;
  save(domains: string[], fetchedAt: Date): Promise<void>;
}

function retryAt(value: string | null, now: number) {
  return now + Math.max(retryMs, parseRetryAfterMs(value, now) ?? 0);
}

export const createFreemailRefresh = Effect.fn("createFreemailRefresh")(function* (deps: {
  store: FreemailStore;
  replace: (domains: string[]) => void;
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  reportFailure: () => void;
}) {
  const clock = yield* Clock.Clock;
  const now = () => clock.currentTimeMillisUnsafe();
  const request = deps.fetch ?? fetch;
  let nextAttemptAt = 0;
  const download = Effect.gen(function* () {
    const client = HttpClient.withScope(yield* HttpClient.HttpClient);
    const response = yield* client.get("https://freemails.asteroid.ai/v1/domains", {
      acceptJson: true,
    });
    if (response.status < 200 || response.status >= 300) {
      nextAttemptAt = retryAt(response.headers["retry-after"] ?? null, now());
      return yield* Effect.fail(new Error("Freemail list unavailable"));
    }
    const text = yield* response.stream.pipe(
      Stream.limitBytes<Error, never>("10 MiB", () =>
        Stream.fail(new Error("Freemail list too large")),
      ),
      Stream.decodeText(),
      Stream.mkString,
    );
    return yield* Effect.try(() => list.parse(JSON.parse(text)));
  }).pipe(
    Effect.scoped,
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(
      FetchHttpClient.Fetch,
      Object.assign(
        (url: URL | RequestInfo, init?: RequestInit) => request(String(url), init ?? {}),
        { preconnect: fetch.preconnect },
      ),
    ),
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
    Effect.provideService(HttpClient.TracerPropagationEnabled, false),
    // Only network I/O is interruptible; the wake loop still drains persistence.
    Effect.interruptible,
    Effect.timeout(15_000),
  );
  return yield* createWakeLoop(
    Effect.gen(function* () {
      if (nextAttemptAt > now()) return nextAttemptAt;
      nextAttemptAt = now() + retryMs;
      const expiresAt = yield* tryBackgroundWork(async () => {
        const stored = await deps.store.read();
        if (stored) deps.replace(stored.domains);
        return stored?.fetchedAt ? stored.fetchedAt.getTime() + 24 * hour : 0;
      });
      if (expiresAt > now()) return (nextAttemptAt = expiresAt);
      const parsed = yield* download;
      yield* tryBackgroundWork(async () => {
        const fetchedAt = new Date(now());
        await deps.store.save(parsed.domains, fetchedAt);
        deps.replace(parsed.domains);
        nextAttemptAt = fetchedAt.getTime() + 24 * hour;
      });
      return nextAttemptAt;
    }).pipe(
      Effect.catch(() =>
        Effect.sync(() => {
          deps.reportFailure();
          return nextAttemptAt;
        }),
      ),
    ),
    { backstopMs: 24 * hour },
  );
});

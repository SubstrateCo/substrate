import { BackgroundWorkError } from "../../shared/background-work-error";
import { createWakeLoop } from "../../shared/wake-loop";
import { Clock, Effect } from "effect";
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
  if (!value) return now + retryMs;
  const seconds = Number(value);
  const at = Number.isFinite(seconds) ? now + seconds * 1_000 : Date.parse(value);
  return Number.isFinite(at) ? Math.max(now + retryMs, at) : now + retryMs;
}

async function readList(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Missing freemail list");
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 10 * 1024 * 1024) throw new Error("Freemail list exceeds 10 MiB");
      text += decoder.decode(value, { stream: true });
    }
    return list.parse(JSON.parse(text + decoder.decode()));
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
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
  return yield* createWakeLoop(
    Effect.tryPromise({
      try: async () => {
        if (nextAttemptAt > now()) return nextAttemptAt;
        nextAttemptAt = now() + retryMs;
        try {
          const stored = await deps.store.read();
          if (stored) deps.replace(stored.domains);
          const expiresAt = stored?.fetchedAt ? stored.fetchedAt.getTime() + 24 * hour : 0;
          if (expiresAt > now()) return (nextAttemptAt = expiresAt);
          const response = await request("https://freemails.asteroid.ai/v1/domains", {
            signal: AbortSignal.timeout(15_000),
            redirect: "error",
            headers: { Accept: "application/json" },
          });
          if (!response.ok) {
            nextAttemptAt = retryAt(response.headers.get("Retry-After"), now());
            await response.body?.cancel();
            deps.reportFailure();
          } else {
            const parsed = await readList(response);
            const fetchedAt = new Date(now());
            await deps.store.save(parsed.domains, fetchedAt);
            deps.replace(parsed.domains);
            nextAttemptAt = fetchedAt.getTime() + 24 * hour;
          }
        } catch {
          deps.reportFailure();
        }
        return nextAttemptAt;
      },
      catch: (cause) => new BackgroundWorkError({ cause }),
    }),
    {
      backstopMs: 24 * hour,
      reportFailure: deps.reportFailure,
    },
  );
});

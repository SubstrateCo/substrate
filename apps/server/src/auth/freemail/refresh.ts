import { createWakeLoop, type Timers } from "../../shared/wake-loop";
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
  nextAttemptAt: Date;
  leaseToken: string | null;
};

type RefreshResult = { nextAttemptAt: Date; domains?: string[]; fetchedAt?: Date };

export interface FreemailStore {
  read(): Promise<Snapshot | undefined>;
  claim(now: Date): Promise<Snapshot | undefined>;
  finish(token: string, result: RefreshResult): Promise<Snapshot | undefined>;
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

export function createFreemailRefresh(deps: {
  store: FreemailStore;
  replace: (domains: string[]) => void;
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  timers?: Timers;
  reportFailure: () => void;
}) {
  const now = () => deps.timers?.now() ?? Date.now();
  const request = deps.fetch ?? fetch;
  return createWakeLoop(
    async () => {
      const stored = await deps.store.read();
      if (stored) deps.replace(stored.domains);
      if (stored && stored.nextAttemptAt.getTime() > now()) return stored.nextAttemptAt.getTime();
      const claim = await deps.store.claim(new Date(now()));
      if (!claim?.leaseToken) return now() + retryMs;
      let result: RefreshResult = {
        nextAttemptAt: new Date(now() + retryMs),
      };
      try {
        const response = await request("https://freemails.asteroid.ai/v1/domains", {
          signal: AbortSignal.timeout(15_000),
          redirect: "error",
          headers: { Accept: "application/json" },
        });
        if (!response.ok) {
          result.nextAttemptAt = new Date(retryAt(response.headers.get("Retry-After"), now()));
          await response.body?.cancel();
          deps.reportFailure();
        } else {
          const parsed = await readList(response);
          result = {
            domains: parsed.domains,
            fetchedAt: new Date(now()),
            nextAttemptAt: new Date(now() + 24 * hour),
          };
        }
      } catch {
        deps.reportFailure();
      }
      const saved = await deps.store.finish(claim.leaseToken, result);
      if (saved) deps.replace(saved.domains);
      return saved?.nextAttemptAt.getTime() ?? now() + retryMs;
    },
    {
      // Other replicas load the saved snapshot within an hour, without calling the provider.
      backstopMs: hour,
      timers: deps.timers,
      reportFailure: deps.reportFailure,
    },
  );
}

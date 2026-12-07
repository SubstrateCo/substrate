import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { runtimeLimits } from "../limits.ts";
import { installCatalog, type HarnessInstallSpec } from "./catalog.ts";

const { freshMs, retryMs, timeoutMs, responseMaxCharacters } = runtimeLimits.install;

interface Entry {
  checkedAt: number;
  version?: string;
}

/**
 * The latest release of each CLI, from the URL the CLI itself checks. Results are kept for six
 * hours; a failed check is retried after thirty minutes and reads as unknown.
 */
export function createUpdateChecks(
  options: {
    fetch?: (url: string, init: RequestInit) => Promise<Response>;
    now?: () => number;
    signal?: AbortSignal;
  } = {},
) {
  const get = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const entries = new Map<HarnessKind, Entry>();
  const pending = new Map<HarnessKind, Promise<string | undefined>>();

  async function check(harness: HarnessKind): Promise<string | undefined> {
    const spec: HarnessInstallSpec = installCatalog[harness];
    const signals = [AbortSignal.timeout(timeoutMs), ...(options.signal ? [options.signal] : [])];
    try {
      const response = await get(spec.latest.url, {
        signal: AbortSignal.any(signals),
        redirect: "follow",
      });
      if (!response.ok) return undefined;
      return spec.latest.parse((await response.text()).slice(0, responseMaxCharacters));
    } catch {
      return undefined;
    }
  }

  return {
    async latest(harness: HarnessKind): Promise<string | undefined> {
      const entry = entries.get(harness);
      if (entry && now() - entry.checkedAt < (entry.version ? freshMs : retryMs))
        return entry.version;
      const running = pending.get(harness);
      if (running) return running;
      const started = check(harness).then((version) => {
        entries.set(harness, { checkedAt: now(), version });
        return version;
      });
      pending.set(harness, started);
      try {
        return await started;
      } finally {
        pending.delete(harness);
      }
    },
  };
}

export type UpdateChecks = ReturnType<typeof createUpdateChecks>;

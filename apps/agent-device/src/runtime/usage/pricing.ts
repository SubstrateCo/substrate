import { z } from "zod";

// Standard USD per million text tokens, checked 2026-12-25:
// https://platform.claude.com/docs/en/about-claude/pricing (5-minute cache writes)
// https://developers.openai.com/api/docs/pricing (Standard, short context)
// https://ai.google.dev/gemini-api/docs/pricing (Standard paid tier)
// Estimates exclude subscriptions, tools, storage, discounts, regional/fast-mode
// premiums, long-context tiers and cache TTL premiums: turn totals cannot identify
// those request-level billing choices. Unknown models are deliberately unpriced.
// Missing optional cache counters use the uncached list rate for this estimate;
// nullable report counters still distinguish omitted data from known zero.
interface Price {
  input: number;
  output: number;
  read?: number;
  write?: number;
}

/** Exact models.dev provider/model keys, with prices in USD per million tokens. */
export type PriceCatalog = ReadonlyMap<string, Price>;

const rate = z.number().nonnegative();
const catalogSchema = z.record(
  z.string(),
  z
    .object({
      models: z.record(
        z.string(),
        z
          .object({
            cost: z.object({
              input: rate,
              output: rate,
              cache_read: rate.optional().catch(undefined),
              cache_write: rate.optional().catch(undefined),
            }),
          })
          .optional()
          .catch(undefined),
      ),
    })
    .optional()
    .catch(undefined),
);

/** Read only standard text rates; ignore audio rates and context/service tiers. */
// oxlint-disable-next-line deslop/no-unknown-parameters -- This is the external JSON parsing boundary.
export function parsePrices(raw: unknown): PriceCatalog {
  const catalog = new Map<string, Price>();
  const parsed = catalogSchema.safeParse(raw);
  if (!parsed.success) return catalog;
  for (const [providerId, provider] of Object.entries(parsed.data)) {
    if (!providerId || providerId.includes("/") || !provider) continue;
    for (const [modelId, model] of Object.entries(provider.models)) {
      if (!modelId || !model) continue;
      const cost = model.cost;
      const price: Price = { input: cost.input, output: cost.output };
      if (cost.cache_read !== undefined) price.read = cost.cache_read;
      if (cost.cache_write !== undefined) price.write = cost.cache_write;
      catalog.set(`${providerId}/${modelId}`, price);
    }
  }
  return catalog;
}

const prices = new Map<string, Price>(
  Object.entries({
    "claude-sonnet-4": { input: 3, output: 15, read: 0.3, write: 3.75 },
    "claude-sonnet-4-5": { input: 3, output: 15, read: 0.3, write: 3.75 },
    "claude-sonnet-4-6": { input: 3, output: 15, read: 0.3, write: 3.75 },
    "claude-sonnet-5": { input: 2, output: 10, read: 0.2, write: 2.5 },
    "claude-sonnet-5-5": { input: 2, output: 10, read: 0.1, write: 2.5 },
    "claude-sonnet-5-6": { input: 2, output: 10, read: 0.1, write: 2.5 },
    "claude-opus-4": { input: 15, output: 75, read: 1.5, write: 18.75 },
    "claude-opus-4-1": { input: 15, output: 75, read: 1.5, write: 18.75 },
    "claude-opus-4-5": { input: 5, output: 25, read: 0.5, write: 6.25 },
    "claude-opus-4-6": { input: 5, output: 25, read: 0.5, write: 6.25 },
    "claude-opus-4-7": { input: 5, output: 25, read: 0.5, write: 6.25 },
    "claude-opus-4-8": { input: 5, output: 25, read: 0.5, write: 6.25 },
    "claude-opus-5": { input: 5, output: 25, read: 0.5, write: 6.25 },
    "claude-opus-5-5": { input: 4, output: 20, read: 0.2, write: 5 },
    "claude-opus-5-6": { input: 4, output: 20, read: 0.2, write: 5 },
    "claude-haiku-4-5": { input: 1, output: 5, read: 0.1, write: 1.25 },
    "gpt-5.3-codex": { input: 1.75, output: 14, read: 0.175 },
    "gpt-5.2": { input: 1.75, output: 14, read: 0.175 },
    "gpt-5.1": { input: 1.25, output: 10, read: 0.125 },
    "gpt-5.4": { input: 2.5, output: 15, read: 0.25 },
    "gpt-5.4-mini": { input: 0.75, output: 4.5, read: 0.075 },
    "gpt-5.4-nano": { input: 0.2, output: 1.25, read: 0.02 },
    "gpt-5.5": { input: 5, output: 30, read: 0.5 },
    // Pricing page → text tokens → Standard pricing data → short-context columns.
    "gpt-6.3-astra": { input: 8, output: 40, read: 0.4, write: 10 },
    "gpt-6.1-terra": { input: 1, output: 5, read: 0.05, write: 1.25 },
    "gpt-6-luna": { input: 0.1, output: 0.5, read: 0.01, write: 0.125 },
    // Same table's gpt-6.1-sol row, verified 2026-12-25:
    // https://developers.openai.com/api/docs/pricing#text-tokens
    "gpt-6.1-sol": { input: 2, output: 10, read: 0.1, write: 2.5 },
    "gpt-6.2-sol": { input: 2, output: 10, read: 0.1, write: 2.5 },
    "gpt-4.1": { input: 2, output: 8, read: 0.5 },
    "gpt-4.1-mini": { input: 0.4, output: 1.6, read: 0.1 },
    "gpt-4o": { input: 2.5, output: 10, read: 1.25 },
    "gpt-4o-mini": { input: 0.15, output: 0.6, read: 0.075 },
    "gemini-4-carbon": { input: 4, output: 20, read: 0.2 },
    "gemini-4-neon": { input: 3, output: 15, read: 0.15 },
    "gemini-3.1-pro-preview": { input: 2, output: 12, read: 0.2 },
    "gemini-3.1-pro-preview-customtools": { input: 2, output: 12, read: 0.2 },
    "gemini-3-flash-preview": { input: 0.5, output: 3, read: 0.05 },
    "gemini-2.5-flash-lite": { input: 0.1, output: 0.4, read: 0.01 },
  }),
);

function firstParty(model: string): string | undefined {
  if (model.startsWith("claude-")) return "anthropic";
  if (/^(?:gpt-|chatgpt-|o[1-9](?:-|$))/.test(model)) return "openai";
  if (model.startsWith("gemini-")) return "google";
  return undefined;
}

function livePriceKeys(model: string): string[] {
  if (model.split("/").at(-1)?.trim() === "default") return [];
  const separator = model.indexOf("/");
  const provider = separator === -1 ? firstParty(model) : model.slice(0, separator);
  const id = separator === -1 ? model : model.slice(separator + 1);
  if (!provider) return [];
  const exact = `${provider}/${id}`;
  // Routers and cloud providers must match the full published ID exactly.
  if (provider !== firstParty(id)) return [exact];
  const normalized = id.startsWith("claude-") ? id.replaceAll(".", "-") : id;
  return [exact, `${provider}/${normalized}`, `${provider}/${normalized.replace(/-\d{8}$/, "")}`];
}

export function selectPrices(catalog: PriceCatalog, ids: Iterable<string>): PriceCatalog {
  const selected = new Map<string, Price>();
  for (const id of ids) {
    const key = livePriceKeys(id).find((candidate) => catalog.has(candidate));
    if (key) selected.set(key, catalog.get(key)!);
  }
  return selected;
}

export function modelPrice(model: string | null, catalog?: PriceCatalog): Price | undefined {
  if (!model) return;
  const separator = model.indexOf("/");
  const qualified = separator !== -1;
  const provider = qualified ? model.slice(0, separator) : firstParty(model);
  const id = qualified ? model.slice(separator + 1) : model;
  const liveKey = catalog && livePriceKeys(model).find((candidate) => catalog.has(candidate));
  const live = liveKey ? catalog.get(liveKey) : undefined;
  // Never use another provider's list prices for a qualified router/cloud model.
  if (!provider || provider !== firstParty(id)) return live;
  const normalized = id.startsWith("claude-") ? id.replaceAll(".", "-") : id;
  const undated = normalized.replace(/-\d{8}$/, "");
  const bundled = prices.get(normalized) ?? prices.get(undated);
  if (!live) return bundled;
  const price: Price = {
    input: live.input,
    output: live.output,
  };
  const read = live.read ?? bundled?.read;
  const write = live.write ?? bundled?.write;
  if (read !== undefined) price.read = read;
  if (write !== undefined) price.write = write;
  return price;
}

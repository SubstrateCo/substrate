import { countTokens } from "gpt-tokenizer/encoding/o200k_base";

/** A fixed reference encoding, not a claim about any provider's billed tokens. */
export const memoryContextTokens = 4000;
export const memoryTokens = (text: string) => countTokens(text, { disallowedSpecial: new Set() });

function escaped(text: string) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export class MemoryBudgetError extends Error {}

/** One delivery, including its frozen profile. Reserve space for framing and one overflow notice. */
export class MemoryBudget {
  private used = 128;
  private omitted = 0;

  constructor(prefix = "") {
    const start = prefix.indexOf("## What you remember");
    if (start !== -1) this.used += memoryTokens(prefix.slice(start));
    this.check();
  }

  fits(text: string) {
    return this.used + memoryTokens(escaped(text)) <= memoryContextTokens;
  }

  require(text: string) {
    this.used += memoryTokens(escaped(text));
    this.check("Required memory");
  }

  include(text: string) {
    if (!this.fits(text)) return false;
    this.require(text);
    return true;
  }

  omit(count = 1) {
    this.omitted += count;
  }

  notice() {
    return this.omitted
      ? `${this.omitted} memory entries omitted to fit the context budget. They remain stored. Use search_memory with a query or scope to retrieve them.`
      : "";
  }

  private check(subject = "Profile memory") {
    if (this.used > memoryContextTokens)
      throw new MemoryBudgetError(
        `${subject} exceeds the 4,000 reference-token context budget. Shorten or merge profile rules in Memory and start a fresh session, then retry. No rules or removal notices were silently dropped.`,
      );
  }
}

import { providerKindLabel, providerLabel, providerMonogram } from "./providers";
import { expect, test } from "bun:test";

test("names each provider, the kind of actor it makes, and the letter on its mark", () => {
  expect(providerLabel("grok_bot")).toBe("Grok Bot");
  expect(providerKindLabel("muse")).toBe("Muse assistant");
  expect(providerKindLabel("grok_bot")).toBe("Grok Bot assistant");
  expect(providerKindLabel("openai_dots")).toBe("OpenAI Dots assistant");
  expect(providerMonogram("muse")).toBe("M");
  expect(providerMonogram("grok_bot")).toBe("G");
  expect(providerMonogram("openai_dots")).toBe("D");
});

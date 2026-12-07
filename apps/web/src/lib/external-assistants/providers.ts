import {
  externalProviderInfo,
  type ExternalProvider,
} from "@substrate/contracts/external-assistants";

/** The provider's product name: "Muse". */
export function providerLabel(provider: ExternalProvider) {
  return externalProviderInfo[provider].label;
}

/** Where the owner adds the assistant's connector: "ChatGPT" for Dots. */
export function appLabel(provider: ExternalProvider) {
  return externalProviderInfo[provider].app;
}

/** What the actor is, beside or instead of its name: "Muse assistant". */
export function providerKindLabel(provider: ExternalProvider) {
  return `${providerLabel(provider)} assistant`;
}

/** The letter of the product's own name: "Dots", not the company in front of it. */
const monograms: Record<ExternalProvider, string> = {
  muse: "M",
  grok_bot: "G",
  openai_dots: "D",
};

/** The letter on the neutral mark until the provider's own files are added: "M". */
export function providerMonogram(provider: ExternalProvider) {
  return monograms[provider];
}

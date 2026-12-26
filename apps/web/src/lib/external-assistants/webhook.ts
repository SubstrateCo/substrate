import {
  externalProviderInfo,
  type ExternalAssistantConfiguration,
  type ExternalProvider,
  type ExternalWebhookTestResult,
} from "@substrate/contracts/external-assistants";

type Webhook = ExternalAssistantConfiguration["connection"]["webhook"];

export function webhookFailure(
  webhook: Webhook,
): Exclude<NonNullable<Webhook>["lastStatus"], "sent"> {
  if (!webhook) return null;
  if (webhook.status === "ended") return webhook.endedReason === "gone" ? "gone" : "refused";
  return webhook.lastStatus === "sent" ? null : webhook.lastStatus;
}

/**
 * The Instant replies row. missing: no webhook. active: wakes go out. failing: wakes go out, but
 * the last one failed. ended: the server stopped sending; the owner replaces it.
 * `since` is the time the text ends with, shown as a relative time.
 */
export type WebhookSummary = {
  state: "missing" | "active" | "failing" | "ended";
  text: string;
  since: string | null;
};

export function webhookSummary(webhook: Webhook, provider: ExternalProvider): WebhookSummary {
  const app = externalProviderInfo[provider].app;
  const failure = webhookFailure(webhook);
  if (!webhook)
    return {
      state: "missing",
      text: "Not set up — the assistant checks every few minutes.",
      since: null,
    };
  if (webhook.status === "ended")
    return {
      state: "ended",
      text:
        failure === "gone"
          ? `Stopped: the routine's webhook no longer exists in ${app}. Replace it with the current URL and key.`
          : `Stopped: ${app} refused the key. Replace it with the routine's current URL and key.`,
      since: null,
    };
  switch (failure) {
    case "refused":
      return {
        state: "failing",
        text: `Active · ${app} refused the key on the last wake.`,
        since: null,
      };
    case "failed":
      return {
        state: "failing",
        text: `Active · the last wake did not reach ${app}. It is tried again.`,
        since: null,
      };
    case "rejected":
      return {
        state: "failing",
        text: `Active · ${app} did not accept the last wake.`,
        since: null,
      };
    // A live webhook never ends on "gone"; it reads as its last sent wake.
    case "gone":
    case null:
      return webhook.lastDeliveryAt
        ? { state: "active", text: "Active · last wake", since: webhook.lastDeliveryAt }
        : { state: "active", text: "Active · no wake sent yet.", since: null };
  }
}

/** What the owner reads after a test wake; `ok` only when the provider accepted it. */
export type WebhookTestMessage = { ok: boolean; message: string };

export function webhookTestMessage(
  result: ExternalWebhookTestResult,
  provider: ExternalProvider,
): WebhookTestMessage {
  const app = externalProviderInfo[provider].app;
  switch (result.outcome) {
    case "sent":
      return { ok: true, message: `${app} accepted the test wake.` };
    case "refused":
      return {
        ok: false,
        message: `${app} refused the key. Copy the URL and the key from the same routine.`,
      };
    case "gone":
      return { ok: false, message: `${app} says this webhook no longer exists. Copy it again.` };
    case "failed":
      return { ok: false, message: `${app} did not answer the test wake. Try again later.` };
    case "rejected":
      return {
        ok: false,
        message: `${app} did not accept the test wake (HTTP ${result.httpStatus ?? "error"}).`,
      };
  }
}

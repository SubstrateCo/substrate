import {
  externalProviderInfo,
  type ExternalAssistantConfiguration,
} from "@substrate/contracts/external-assistants";

export type ConnectionStepKey = "key" | "contact" | "receiving" | "reply";

export type ConnectionStep = {
  key: ConnectionStepKey;
  title: string;
  done: boolean;
  /** When the step happened, if the server records it. */
  at: string | null;
  /** What the step means now: the outcome when done, what is missing when not. */
  detail: string;
};

/**
 * How far an assistant got in connecting: key, first contact, receiving (only for providers that
 * get a signal URL), first reply. Each step reads its own fact, so a later step can be done while
 * an earlier one is not, such as a reply from an assistant that only checks on its own schedule.
 */
export function connectionSteps(
  assistant: Pick<ExternalAssistantConfiguration, "provider" | "verifiedAt" | "connection">,
): ConnectionStep[] {
  const { keyCreatedAt, keyPrefix, lastSeenAt, signalUrl } = assistant.connection;
  const keyDone = !!keyPrefix;
  const steps: ConnectionStep[] = [
    {
      key: "key",
      title: "Key created",
      done: keyDone,
      at: keyDone ? keyCreatedAt : null,
      detail: keyDone
        ? "Paste it only into the assistant's connector form."
        : "Create a key, then paste it into the assistant's connector form.",
    },
    {
      key: "contact",
      title: "First contact",
      done: !!lastSeenAt,
      at: lastSeenAt,
      detail: lastSeenAt
        ? "The assistant connected with its key."
        : "The assistant has not connected yet.",
    },
  ];
  if (externalProviderInfo[assistant.provider].wake.includes("signal_url"))
    steps.push({
      key: "receiving",
      title: "Receiving set up",
      done: signalUrl === "active",
      at: null,
      detail:
        signalUrl === "active"
          ? "The assistant hears about new work as soon as it arrives."
          : "The assistant checks for work on its own schedule until this is set up.",
    });
  steps.push({
    key: "reply",
    title: "First reply",
    done: !!assistant.verifiedAt,
    at: assistant.verifiedAt,
    detail: assistant.verifiedAt
      ? "The assistant replied here."
      : "The assistant has not replied here yet.",
  });
  return steps;
}

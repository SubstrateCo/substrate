import {
  externalProviderInfo,
  type ExternalAssistantConfiguration,
} from "@substrate/contracts/external-assistants";

export type ConnectionStepKey = "key" | "allowed" | "contact" | "receiving" | "reply";

export type ConnectionStep = {
  key: ConnectionStepKey;
  title: string;
  done: boolean;
  /** When the step happened, if the server records it. */
  at: string | null;
  /** What the step means now: the outcome when done, what is missing when not. */
  detail: string;
};

type Connection = ExternalAssistantConfiguration["connection"];

/** A key assistant: the owner creates a key, then the assistant calls with it. */
function keySteps({ keyCreatedAt, keyPrefix, lastSeenAt }: Connection): ConnectionStep[] {
  const keyDone = !!keyPrefix;
  return [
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
}

/** A sign-in assistant: the owner allows the connection from the assistant's app. */
function signInSteps({ connectedAt }: Connection, app: string): ConnectionStep[] {
  return [
    {
      key: "allowed",
      title: "Connection allowed",
      done: !!connectedAt,
      at: connectedAt,
      detail: connectedAt
        ? "You signed in and allowed this connection."
        : `Add the server URL as a connector in ${app}, then sign in and allow it.`,
    },
  ];
}

/**
 * How far an assistant got in connecting: its key and first contact, or the allowed sign-in, then
 * receiving (only for providers that get a signal URL) and the first reply. Each step reads its
 * own fact, so a later step can be done while an earlier one is not, such as a reply from an
 * assistant that only checks on its own schedule.
 */
export function connectionSteps(
  assistant: Pick<ExternalAssistantConfiguration, "provider" | "verifiedAt" | "connection">,
): ConnectionStep[] {
  const { signalUrl } = assistant.connection;
  const provider = externalProviderInfo[assistant.provider];
  const steps =
    assistant.connection.kind === "oauth"
      ? signInSteps(assistant.connection, provider.app)
      : keySteps(assistant.connection);
  if (provider.wake.includes("signal_url"))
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

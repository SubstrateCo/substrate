import type { ExternalJoinKind } from "@substrate/contracts/external-assistants";

/**
 * The words that depend on how an assistant connects. Every sentence is true for its kind, and
 * each is said in one place only: the credential row states the state, the current setup step
 * says what to do next.
 */
type KindCopy = {
  /** The first setup step: the key the owner creates, or the sign-in the owner allows. */
  credential: { title: string; done: string };
  /** The credential row before anything is set up. */
  state: string;
  /** The first setup step while it is the current one: what the owner does next. */
  nextStep: (app: string) => string;
  /** Under the setup prompt row. */
  setupPrompt: string;
  /** What deleting the assistant ends, in the delete confirmation. */
  deleteConsequence: (app: string) => string;
};

/**
 * The words for a provider whose client subscribes to MCP events by itself: the Instant replies
 * row is read-only, since the owner sets nothing, and the receiving step follows the subscription.
 */
export const eventSubscriptionCopy = {
  none: "Not subscribed — the assistant checks on its own schedule.",
  /** Followed by the soonest time a subscription ends unless the assistant renews it. */
  active: "Subscribed · renews before",
  done: "The assistant subscribed to new work and hears about it as soon as it arrives.",
  pending:
    "The assistant subscribes to new work by itself. Until it does, it checks on its own schedule.",
} as const;

export const connectionCopy: Record<ExternalJoinKind, KindCopy> = {
  key: {
    credential: {
      title: "Key created",
      done: "Paste it only into the assistant's connector form.",
    },
    state: "No key yet.",
    nextStep: () => "Create a key, then paste it into the assistant's connector form.",
    setupPrompt: "Paste it into your assistant's chat. It has no key.",
    deleteConsequence: () => "Its key stops working at once.",
  },
  oauth: {
    credential: {
      title: "Connection allowed",
      done: "You signed in and allowed this connection.",
    },
    state: "Not connected.",
    nextStep: (app) =>
      `In ${app}, add a connector with this URL, then sign in and allow the connection.`,
    setupPrompt: "Paste it into its chat. It already has its sign-in.",
    deleteConsequence: (app) => `${app} must connect again to use it.`,
  },
};

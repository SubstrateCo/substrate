import type { ExternalJoinKind, WakeChannelKind } from "@substrate/contracts/external-assistants";

/**
 * The words that depend on how an assistant connects. Every sentence is true for its kind, and
 * each is said in one place only: the credential row states the state, the setup line says what
 * to do next.
 */
type KindCopy = {
  /** The credential row before anything is set up. */
  state: string;
  /** The Connected line while it is the current one: the one thing to do now. */
  nextStep: (app: string, hasKey: boolean) => string;
  /** The Connected line once it is done. */
  connected: string;
  /** The Connected line after the credential changed, below an earlier success. */
  connectedBefore: string;
  /** The Connected line in the summary of what is still open. */
  open: string;
  /** Under the setup prompt row. */
  setupPrompt: string;
  /** What deleting the assistant ends, in the delete confirmation. */
  deleteConsequence: (app: string) => string;
};

export const connectionCopy: Record<ExternalJoinKind, KindCopy> = {
  key: {
    state: "No key yet.",
    nextStep: (app, hasKey) =>
      hasKey
        ? `Paste the setup prompt into ${app}.`
        : "Create a key, then paste it into the assistant's connector form.",
    connected: "The assistant connected with its key.",
    connectedBefore: "It connected before, with an earlier key.",
    open: "The assistant has not connected yet.",
    setupPrompt: "Paste it into your assistant's chat. It has no key.",
    deleteConsequence: () => "Its key stops working at once.",
  },
  oauth: {
    state: "Not connected.",
    nextStep: (app) => `In ${app}, add a connector with this URL and allow the connection.`,
    connected: "You signed in and allowed this connection.",
    connectedBefore: "It connected before.",
    open: "The connection is not allowed yet.",
    setupPrompt: "Paste it into its chat. It already has its sign-in.",
    deleteConsequence: (app) => `${app} must connect again to use it.`,
  },
};

/** Said when the assistant called in but did not set up its own wake channel. */
const promptAgain = "It has not set this up. Paste the setup prompt again.";

/**
 * The words of the Instant replies line, per wake channel. `polls` says how the assistant finds
 * work without it, for the summary of what is still open.
 */
type WakeCopy = {
  pending: (app: string) => string;
  done: (app: string) => string;
  /** Connected, but the assistant did not set it up itself. Null where the owner sets it up. */
  missed: string | null;
  polls: string;
};

export const wakeCopy: Record<WakeChannelKind, WakeCopy> = {
  signal_url: {
    pending: () => "The assistant sets this up from the setup prompt.",
    done: () => "The assistant hears about new work as soon as it arrives.",
    missed: promptAgain,
    polls: "The assistant checks every few minutes.",
  },
  webhook: {
    pending: (app) =>
      `In ${app}, open the "Substrate instant replies" routine and copy its POST URL and key.`,
    done: (app) => `${app} wakes the assistant as soon as new work arrives.`,
    missed: null,
    polls: "The assistant checks every few minutes.",
  },
  mcp_event: {
    pending: () => "The assistant subscribes from the setup prompt.",
    done: () => "Subscribed · renews before",
    missed: promptAgain,
    polls: "The assistant checks on its own schedule.",
  },
};

/** Why a webhook does not wake the assistant, and what the owner does about it. */
export const webhookProblemCopy = {
  refused: (app: string) => `${app} refused the key. Replace the webhook.`,
  gone: (app: string) => `The webhook no longer exists in ${app}. Replace the webhook.`,
  failed: (app: string) => `The test wake did not reach ${app}. Try again later, or replace it.`,
  rejected: (app: string) => `${app} did not accept the test wake. Replace the webhook.`,
  untested: "Waiting for the test wake.",
} as const;

/** The read-only Instant replies row of a provider whose client subscribes by itself. */
export const eventSubscriptionCopy = {
  none: "Not subscribed — the assistant checks on its own schedule.",
  /** Followed by the soonest time a subscription ends unless the assistant renews it. */
  active: "Subscribed · renews before",
} as const;

/** The read-only Instant replies row of a provider that sets up its own signal URL. */
export const signalUrlCopy = {
  active: "On — the assistant hears about new work at once.",
  none: "Not set up — the assistant checks every few minutes.",
} as const;

/** The Test message line, and its summary sentences. */
export const testMessageCopy = {
  /** The message the owner sends, as a real message, so that it makes a real inbox item. */
  body: "Reply with OK to confirm you can read and answer here.",
  pending: "Send a test message to check that the assistant can read and answer here.",
  waiting: "Waiting for the reply…",
  slow: "The reply can take a few minutes.",
  done: "The assistant replied here.",
  before: "It replied here before.",
  notSent: "No test message was sent.",
  notAnswered: "The assistant has not answered the test message yet.",
} as const;

/** The note in place of the Instant replies line for a provider without a wake channel. */
export const ownScheduleNote = "This assistant checks for work on its own schedule.";

/** The Instant replies line in the summary of what is still open. */
export const instantOpen = {
  missing: "Instant replies is not set up.",
  broken: "Instant replies is not working.",
} as const;

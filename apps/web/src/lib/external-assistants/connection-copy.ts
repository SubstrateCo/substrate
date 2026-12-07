import type { ExternalJoinKind } from "@substrate/contracts/external-assistants";

/** The words that depend on how an assistant connects. Every sentence is true for its kind. */
type KindCopy = {
  /** The first setup step: the key the owner creates, or the sign-in the owner allows. */
  credential: { title: string; done: string; pending: (app: string) => string };
  /** The credential row before anything is set up: what the owner does next. */
  next: (app: string) => string;
  /** Under the setup prompt row. */
  setupPrompt: string;
};

export const connectionCopy: Record<ExternalJoinKind, KindCopy> = {
  key: {
    credential: {
      title: "Key created",
      done: "Paste it only into the assistant's connector form.",
      pending: () => "Create a key, then paste it into the assistant's connector form.",
    },
    next: () => "No key yet. Create one, then paste it into the assistant's connector form.",
    setupPrompt: "Paste it into your assistant's chat. It has no key.",
  },
  oauth: {
    credential: {
      title: "Connection allowed",
      done: "You signed in and allowed this connection.",
      pending: (app) =>
        `In ${app}, add a connector with this URL, then sign in and allow the connection.`,
    },
    next: (app) =>
      `Not connected. In ${app}, add a connector with this URL, then sign in and allow the connection.`,
    setupPrompt: "Paste it into its chat. It already has its sign-in.",
  },
};

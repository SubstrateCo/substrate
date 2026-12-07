import {
  externalProviderInfo,
  type ExternalAssistantConfiguration,
  type WakeChannelKind,
} from "@substrate/contracts/external-assistants";

import {
  connectionCopy,
  instantOpen,
  testMessageCopy,
  wakeCopy,
  webhookProblemCopy,
} from "./connection-copy";

export type SetupLineKey = "connected" | "instant" | "test";

/**
 * done: done now. pending: not done yet. attention: not done, and the owner must act again, such
 * as a refused webhook key. before: done once, but a line above it is open again, such as a first
 * reply before the key was replaced. It counts again once the lines above it are done.
 */
export type SetupLineState = "done" | "pending" | "attention" | "before";

/**
 * What the owner can do on the line now. copy_prompt: copy the setup prompt. copy_url: copy the
 * server URL for a connector. create_key: create
 * a key. webhook: enter the webhook. send_test: send the test message. Null: nothing here.
 */
export type SetupAction =
  | "copy_prompt"
  | "copy_url"
  | "create_key"
  | "webhook"
  | "send_test"
  | null;

export type SetupLine = {
  key: SetupLineKey;
  title: string;
  state: SetupLineState;
  /** When the line was done, if the server records it. */
  at: string | null;
  /** What the line means in its state. */
  detail: string;
  /** A time the detail ends with, such as when a subscription must be renewed. */
  until: string | null;
  action: SetupAction;
};

export type AssistantSetup = {
  lines: SetupLine[];
  /** The Connected line is done now: the assistant can read and answer. */
  connected: boolean;
  /** Every line is done now. */
  complete: boolean;
  /**
   * One line for the folded Setup row: "Complete", or "Not finished · next: <first open line>".
   * It names the next step, not a count: a line done before, below an open one, has happened but
   * does not count yet, so a count would contradict that line.
   */
  summary: string;
  /** How the server wakes the assistant; null when it checks only on its own schedule. */
  wake: WakeChannelKind | null;
  /** Instant replies work, so a reply comes at once. Always false without a wake channel. */
  instant: boolean;
};

type Assistant = Pick<
  ExternalAssistantConfiguration,
  "provider" | "enabled" | "verifiedAt" | "connection"
>;

/** A line's fact, before the sequence decides its state. */
type Fact = Omit<SetupLine, "state" | "detail" | "action"> & {
  happened: boolean;
  /** Set when the line needs the owner again; it replaces `pending`. */
  problem: string | null;
  done: string;
  pending: string;
  before: string;
  action: SetupAction;
};

type Connection = Assistant["connection"];

function webhookProblem(webhook: Connection["webhook"], app: string): string | null {
  if (!webhook) return null;
  if (webhook.status === "ended")
    return webhook.endedReason === "gone"
      ? webhookProblemCopy.gone(app)
      : webhookProblemCopy.refused(app);
  // A verified webhook keeps working through a missed wake; the row reports the last one.
  if (webhook.verifiedAt) return null;
  switch (webhook.lastStatus) {
    case "refused":
      return webhookProblemCopy.refused(app);
    case "gone":
      return webhookProblemCopy.gone(app);
    case "failed":
      return webhookProblemCopy.failed(app);
    case "rejected":
      return webhookProblemCopy.rejected(app);
    case "sent":
    case null:
      return null;
  }
}

/** A key assistant without a key needs one first; with one, the setup prompt connects it. */
function connectAction(connection: Connection): SetupAction {
  if (connection.kind === "oauth") return "copy_url";
  return connection.keyPrefix ? "copy_prompt" : "create_key";
}

function connectedFact(connection: Connection, app: string): Fact {
  const copy = connectionCopy[connection.kind];
  const oauth = connection.kind === "oauth";
  const at = oauth ? connection.connectedAt : connection.lastSeenAt;
  return {
    key: "connected",
    title: "Connected",
    happened: oauth ? !!connection.connectedAt : !!connection.keyPrefix && !!at,
    at,
    until: null,
    problem: null,
    done: copy.connected,
    pending: copy.nextStep(app, !!connection.keyPrefix),
    // The first line has nothing above it.
    before: copy.connectedBefore,
    action: connectAction(connection),
  };
}

function instantFact(
  wake: WakeChannelKind,
  connection: Connection,
  app: string,
  connected: boolean,
): Fact {
  const copy = wakeCopy[wake];
  // Connected and called in, so it had the setup prompt; it sets up its own channel from it.
  const calledIn = connected && !!connection.lastSeenAt;
  const base = {
    key: "instant" as const,
    title: "Instant replies",
    done: copy.done(app),
    pending: copy.pending(app),
    // A channel is a present state, not a past event: it is set up now and waits for the line above.
    before: "It is set up. It starts to work when the assistant connects.",
  };
  switch (wake) {
    case "signal_url": {
      const happened = connection.signalUrl === "active";
      return {
        ...base,
        happened,
        at: null,
        until: null,
        problem: !happened && calledIn ? copy.missed : null,
        action: "copy_prompt",
      };
    }
    case "webhook": {
      const { webhook } = connection;
      const verified = webhook?.status === "active" && !!webhook.verifiedAt;
      const problem = webhookProblem(webhook, app);
      const untested = webhook?.status === "active" && !problem && !verified;
      return {
        ...base,
        pending: untested ? webhookProblemCopy.untested : base.pending,
        happened: verified,
        at: verified ? webhook.verifiedAt : null,
        until: null,
        problem,
        action: "webhook",
      };
    }
    case "mcp_event": {
      const happened = connection.eventSubscriptions.active > 0;
      return {
        ...base,
        happened,
        at: null,
        until: happened ? connection.eventSubscriptions.refreshBefore : null,
        problem: !happened && calledIn ? copy.missed : null,
        action: "copy_prompt",
      };
    }
  }
}

function testFact(verifiedAt: string | null): Fact {
  return {
    key: "test",
    title: "Test message",
    happened: !!verifiedAt,
    at: verifiedAt,
    until: null,
    problem: null,
    done: testMessageCopy.done,
    pending: testMessageCopy.pending,
    before: testMessageCopy.before,
    action: "send_test",
  };
}

/**
 * What an assistant still needs to work here, as a checklist in order: Connected, then Instant
 * replies for a provider with a wake channel, then a test message. The new assistant flow, the
 * settings page and every status read this one derivation, so they never disagree.
 * A line counts as done only while every line above it is done; one done before, below an open
 * line, reads as done before, with its date.
 */
export function assistantSetup(assistant: Assistant): AssistantSetup {
  const { connection, verifiedAt } = assistant;
  const app = externalProviderInfo[assistant.provider].app;
  const wake = externalProviderInfo[assistant.provider].wake.at(0) ?? null;
  const connected = connectedFact(connection, app);
  const facts = [
    connected,
    ...(wake ? [instantFact(wake, connection, app, connected.happened)] : []),
    testFact(verifiedAt),
  ];
  let blocked = false;
  const lines = facts.map(
    ({ happened, problem, done, pending, before, action, ...line }): SetupLine => {
      if (!happened) {
        blocked = true;
        return problem
          ? { ...line, state: "attention", detail: problem, action }
          : { ...line, state: "pending", detail: pending, action };
      }
      if (blocked) return { ...line, state: "before", detail: before, action };
      return { ...line, state: "done", detail: done, action: null };
    },
  );
  const doneNow = (key: SetupLineKey) => lines.find((line) => line.key === key)?.state === "done";
  // "before" follows an open line only, so an unfinished setup always has an open line.
  const next = lines.find((line) => line.state === "pending" || line.state === "attention");
  return {
    lines,
    connected: doneNow("connected"),
    complete: !next,
    summary: next ? `Not finished · next: ${next.title}` : "Complete",
    wake,
    instant: !!wake && doneNow("instant"),
  };
}

/**
 * What is still open, in plain words, for the owner who leaves before setup is finished. Empty
 * when every line is done. `testSent`: the owner sent the test message in this session.
 */
export function openSetupSummary(
  assistant: Pick<Assistant, "connection">,
  setup: AssistantSetup,
  testSent: boolean,
): string[] {
  return setup.lines.flatMap((line) => {
    // A line done before has happened; the open line above it is what is still open.
    if (line.state === "done" || line.state === "before") return [];
    switch (line.key) {
      case "connected":
        return [connectionCopy[assistant.connection.kind].open];
      case "instant": {
        const polls = setup.wake ? wakeCopy[setup.wake].polls : "";
        const lead = line.state === "attention" ? instantOpen.broken : instantOpen.missing;
        return [`${lead} ${polls}`];
      }
      case "test":
        return [testSent ? testMessageCopy.notAnswered : testMessageCopy.notSent];
    }
  });
}

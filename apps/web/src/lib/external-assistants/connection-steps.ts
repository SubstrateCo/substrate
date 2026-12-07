import {
  externalProviderInfo,
  type ExternalAssistantConfiguration,
} from "@substrate/contracts/external-assistants";

import { connectionCopy, eventSubscriptionCopy } from "./connection-copy";

export type ConnectionStepKey = "key" | "allowed" | "contact" | "receiving" | "reply";

/**
 * done: done now. pending: not done. before: done once, but an earlier step is pending again, such
 * as a first reply before the key was replaced. It counts again once the steps above it are done.
 */
export type ConnectionStepState = "done" | "pending" | "before";

export type ConnectionStep = {
  key: ConnectionStepKey;
  title: string;
  state: ConnectionStepState;
  /** When the step happened, if the server records it. */
  at: string | null;
  /** What the step means in its state. */
  detail: string;
};

/** A step's fact, before the sequence decides its state. */
type Fact = Omit<ConnectionStep, "state" | "detail"> & {
  happened: boolean;
  done: string;
  pending: string;
  before: string;
};

type Assistant = Pick<ExternalAssistantConfiguration, "provider" | "verifiedAt" | "connection">;

function facts(assistant: Assistant): Fact[] {
  const { connection, verifiedAt } = assistant;
  const provider = externalProviderInfo[assistant.provider];
  const copy = connectionCopy[connection.kind];
  const credentialAt =
    connection.kind === "oauth" ? connection.connectedAt : connection.keyCreatedAt;
  const credentialDone =
    connection.kind === "oauth" ? !!connection.connectedAt : !!connection.keyPrefix;
  const list: Fact[] = [
    {
      key: connection.kind === "oauth" ? "allowed" : "key",
      title: copy.credential.title,
      happened: credentialDone,
      at: credentialDone ? credentialAt : null,
      done: copy.credential.done,
      pending: copy.nextStep(provider.app),
      // The first step has nothing above it.
      before: copy.credential.done,
    },
  ];
  // A key assistant proves its key with its first call; a sign-in proves itself at consent.
  if (connection.kind === "key")
    list.push({
      key: "contact",
      title: "First contact",
      happened: !!connection.lastSeenAt,
      at: connection.lastSeenAt,
      done: "The assistant connected with its key.",
      pending: "The assistant has not connected yet.",
      before: "It connected before, with an earlier key.",
    });
  if (provider.wake.includes("signal_url"))
    list.push({
      key: "receiving",
      title: "Receiving set up",
      happened: connection.signalUrl === "active",
      at: null,
      done: "The assistant hears about new work as soon as it arrives.",
      pending: "The assistant checks for work on its own schedule until this is set up.",
      before: "It was set up before.",
    });
  // A webhook counts once it accepted a wake: a saved URL alone proves nothing.
  if (provider.wake.includes("webhook")) {
    const verified = connection.webhook?.status === "active" ? connection.webhook.verifiedAt : null;
    list.push({
      key: "receiving",
      title: "Receiving set up",
      happened: !!verified,
      at: verified,
      done: "The assistant hears about new work as soon as it arrives.",
      pending:
        "Add the webhook under Instant replies so the assistant answers at once. Until then it checks every few minutes.",
      before: "It was set up before.",
    });
  }
  // The assistant subscribes by itself; the step is done while a subscription is live.
  if (provider.wake.includes("mcp_event")) {
    const live = connection.eventSubscriptions.active > 0;
    list.push({
      key: "receiving",
      title: "Receiving set up",
      happened: live,
      at: null,
      done: eventSubscriptionCopy.done,
      pending: eventSubscriptionCopy.pending,
      before: "It was set up before.",
    });
  }
  list.push({
    key: "reply",
    title: "First reply",
    happened: !!verifiedAt,
    at: verifiedAt,
    done: "The assistant replied here.",
    pending: "The assistant has not replied here yet.",
    before: "It replied here before.",
  });
  return list;
}

/**
 * How far an assistant got in connecting, as a strict sequence: its key and first contact, or the
 * allowed sign-in, then receiving (only for providers with a wake channel: a signal URL, or a
 * webhook that accepted a wake) and the first reply.
 * A step counts as done only while every step above it is done; one that happened but sits below
 * a pending step reads as done before, with its date.
 */
export function connectionSteps(assistant: Assistant): ConnectionStep[] {
  let blocked = false;
  return facts(assistant).map(({ happened, done, pending, before, ...step }) => {
    if (!happened) {
      blocked = true;
      return { ...step, state: "pending", detail: pending };
    }
    if (blocked) return { ...step, state: "before", detail: before };
    return { ...step, state: "done", detail: done };
  });
}

/** Whether every step is done now, so setup can fold away. */
export const setupComplete = (steps: readonly ConnectionStep[]) =>
  steps.every((step) => step.state === "done");

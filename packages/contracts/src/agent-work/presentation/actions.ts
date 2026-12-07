import { ApiError } from "../../results/http-result";
import type {
  AgentRequestPayload,
  AgentRequestResponse,
  AgentRequestView,
  ownerCreateSubscriptionInput,
  ownerUpdateSubscriptionInput,
  ProposalAction,
} from "../index";
import { z } from "zod";

export type TurnCommand = "stop" | "retry" | "dismiss" | "start-fresh";
export type ItemCommand = "send-now" | "resend" | "discard" | "cancel-wake";

/** An owner's answer, approval or decline of an agent request. */
export type RequestAction =
  | { kind: "respond"; requestId: string; response: AgentRequestResponse }
  | { kind: "approve"; requestId: string; action: ProposalAction | null }
  | { kind: "decline"; requestId: string };

/** Which control of a request card shows progress. */
export type RequestPending =
  | { kind: "approve" }
  | { kind: "decline" }
  | { kind: "answer" }
  | { kind: "option"; optionId: string };

export const hiddenRequestTitle = "A request you can’t open";

const requestFailures: Record<RequestAction["kind"], string> = {
  respond: "We couldn’t send your answer. Try again.",
  approve: "We couldn’t approve this. Try again.",
  decline: "We couldn’t decline this. Try again.",
};

/**
 * What to say when a request action fails. A conflict means another device answered first;
 * `describe` gives the app's message for any other error.
 */
export function requestFailure(
  error: Error,
  input: RequestAction,
  describe: (error: Error, fallback: string) => string,
) {
  return error instanceof ApiError && error.code === "CONFLICT"
    ? "Already answered on another device."
    : describe(error, requestFailures[input.kind]);
}

export function requestPending(input: RequestAction): RequestPending {
  if (input.kind !== "respond") return { kind: input.kind };
  return input.response.type === "approval"
    ? { kind: "option", optionId: input.response.optionId }
    : { kind: "answer" };
}

/** A request's title, or a placeholder when its owner can't open it. */
export function requestTitle(request: Pick<AgentRequestView, "payload">) {
  const { payload } = request;
  if (!payload) return hiddenRequestTitle;
  return payload.type === "proposal" ? payload.summary : payload.title;
}

/**
 * An approval's buttons: approve then deny options, or the first two when none is styled. The
 * rest go under More.
 */
export function approvalOptions(payload: Extract<AgentRequestPayload, { type: "approval" }>) {
  const styled = [
    ...payload.options.filter((option) => option.style === "approve"),
    ...payload.options.filter((option) => option.style === "deny"),
  ];
  return {
    primary: styled.length ? styled : payload.options.slice(0, 2),
    more: styled.length
      ? payload.options.filter((option) => option.style === "neutral")
      : payload.options.slice(2),
  };
}

/** What the owner can do to work that needs them. */
export type AttentionAction = "retry" | "dismiss" | "startFresh" | "resend" | "discard";

/** The turn or item command each attention action runs. */
export const attentionCommands: Record<
  AttentionAction,
  { target: "turn"; command: TurnCommand } | { target: "item"; command: ItemCommand }
> = {
  retry: { target: "turn", command: "retry" },
  dismiss: { target: "turn", command: "dismiss" },
  startFresh: { target: "turn", command: "start-fresh" },
  resend: { target: "item", command: "resend" },
  discard: { target: "item", command: "discard" },
};

/** Runs an attention action on each ID, through the app's turn and item commands. */
export function runAttentionAction<TurnResult, ItemResult>(
  { kind, ids }: { kind: AttentionAction; ids: readonly string[] },
  run: {
    turn: (turnId: string, command: TurnCommand) => Promise<TurnResult>;
    item: (itemId: string, command: ItemCommand) => Promise<ItemResult>;
  },
) {
  const action = attentionCommands[kind];
  return Promise.all(
    ids.map((id) =>
      action.target === "turn" ? run.turn(id, action.command) : run.item(id, action.command),
    ),
  );
}

const replyPlace = z.object({ to: z.object({ conversationId: z.uuid() }) });

/** The conversation an approved reply posts to, when the action names one. */
export function replyConversation(action: ProposalAction) {
  const parsed = replyPlace.safeParse(action.input);
  return parsed.success ? parsed.data.to.conversationId : undefined;
}

/** What to say when an attention action fails. */
export const attentionFailures: Record<AttentionAction, string> = {
  retry: "We couldn’t retry. Try again.",
  dismiss: "We couldn’t dismiss this. Try again.",
  startFresh: "We couldn’t start a fresh session. Try again.",
  resend: "We couldn’t resend the message. Try again.",
  discard: "We couldn’t discard the message. Try again.",
};

export type AttentionButton = {
  action: AttentionAction;
  label: string;
  variant: "default" | "outline" | "ghost";
};

/** The buttons for input the agent may not have read. */
export const uncertainActions: readonly AttentionButton[] = [
  { action: "resend", label: "Resend", variant: "default" },
  { action: "discard", label: "Discard", variant: "outline" },
];

/** The buttons for work that stopped. */
export const stoppedActions: readonly AttentionButton[] = [
  { action: "retry", label: "Retry", variant: "default" },
  { action: "startFresh", label: "Start fresh", variant: "outline" },
  { action: "dismiss", label: "Dismiss", variant: "ghost" },
];

export type CreateSubscription = Omit<
  z.input<typeof ownerCreateSubscriptionInput>,
  "organizationId"
>;
export type UpdateSubscription = {
  subscriptionId: string;
  changes: z.input<typeof ownerUpdateSubscriptionInput>["changes"];
};

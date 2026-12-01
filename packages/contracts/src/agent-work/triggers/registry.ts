import type { InboxLane, InboxSource } from "../turns.ts";

export interface TriggerDefinition {
  /** server: admission creates it. host: the agent's home host submits it, and admission checks the home. */
  origin: "server" | "host";
  principal: "owner" | "system" | "agent";
  lane: InboxLane;
  turnMode: "interactive" | "unattended";
  steerable: boolean;
  /** Passive context can join a live turn, but cannot create one. */
  canStartTurn: boolean;
  /** owner_source: the owner must still see the message. */
  recheck: "owner_source" | "none";
  envelope:
    | "message"
    | "decision"
    | "helper_task"
    | "helper_result"
    | "routine"
    | "record"
    | "wake"
    | "system";
}

export const triggerRegistry: Record<InboxSource, TriggerDefinition> = {
  reflect: {
    origin: "host",
    principal: "system",
    lane: "background",
    turnMode: "unattended",
    steerable: false,
    canStartTurn: true,
    recheck: "none",
    envelope: "system",
  },
  owner_message: {
    origin: "server",
    principal: "owner",
    lane: "owner",
    turnMode: "interactive",
    steerable: true,
    canStartTurn: true,
    recheck: "owner_source",
    envelope: "message",
  },
  answer: {
    origin: "server",
    principal: "owner",
    lane: "owner",
    turnMode: "interactive",
    steerable: true,
    canStartTurn: true,
    recheck: "none",
    envelope: "decision",
  },
  approval_result: {
    origin: "server",
    principal: "owner",
    lane: "owner",
    turnMode: "interactive",
    steerable: true,
    canStartTurn: true,
    recheck: "none",
    envelope: "decision",
  },
  routine: {
    origin: "server",
    principal: "system",
    lane: "background",
    turnMode: "unattended",
    steerable: false,
    canStartTurn: true,
    recheck: "none",
    envelope: "routine",
  },
  helper_task: {
    origin: "server",
    principal: "agent",
    lane: "system",
    turnMode: "unattended",
    steerable: false,
    canStartTurn: true,
    recheck: "none",
    envelope: "helper_task",
  },
  helper_result: {
    origin: "server",
    principal: "agent",
    lane: "background",
    turnMode: "unattended",
    steerable: true,
    canStartTurn: true,
    recheck: "none",
    envelope: "helper_result",
  },
  recovery: {
    origin: "host",
    principal: "system",
    lane: "system",
    turnMode: "unattended",
    steerable: false,
    canStartTurn: true,
    recheck: "none",
    envelope: "system",
  },
  epoch: {
    origin: "host",
    principal: "system",
    lane: "system",
    turnMode: "unattended",
    steerable: false,
    canStartTurn: true,
    recheck: "none",
    envelope: "system",
  },
  thread_context: {
    origin: "server",
    principal: "system",
    lane: "background",
    turnMode: "unattended",
    steerable: true,
    canStartTurn: false,
    recheck: "owner_source",
    envelope: "message",
  },
  /** The owner made the agent responsible for a record. It runs in the owner's DM with the agent. */
  record_event: {
    origin: "server",
    principal: "owner",
    lane: "owner",
    turnMode: "interactive",
    steerable: true,
    canStartTurn: true,
    recheck: "none",
    envelope: "record",
  },
  /** The agent's own wake. It runs in the session that set it. */
  self_wake: {
    origin: "server",
    principal: "agent",
    lane: "background",
    turnMode: "unattended",
    steerable: false,
    canStartTurn: true,
    recheck: "none",
    envelope: "wake",
  },
  /** Matched record events. It runs in the subscription's own session, at the subscription's level. */
  subscription_event: {
    origin: "server",
    principal: "system",
    lane: "background",
    turnMode: "unattended",
    steerable: false,
    canStartTurn: true,
    recheck: "none",
    envelope: "system",
  },
  /**
   * A setup or weekly review of the agent's subscriptions, in the owner's DM with the agent. Setup
   * is the owner's request, but the principal is per source, so both reasons run as system work.
   */
  subscription_review: {
    origin: "server",
    principal: "system",
    lane: "background",
    turnMode: "unattended",
    steerable: false,
    canStartTurn: true,
    recheck: "none",
    envelope: "system",
  },
};

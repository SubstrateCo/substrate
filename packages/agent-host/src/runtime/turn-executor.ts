import type { NativeSessionRow, NewTurnEvent } from "@substrate/client-storage/agent-work";
import {
  agentApps,
  managedPrefix,
  POLICY_ROTATE_BELOW,
  POLICY_VERSION,
  policyChangesSince,
  type TurnContext,
} from "@substrate/contracts/agent-tools";
import {
  agentActivityMaxLength,
  type EnvelopeResumeNote,
  type MemoryEntry,
  type TurnAttentionReason,
  type TurnEventData,
  type TurnInterruption,
} from "@substrate/contracts/agent-work";
import { interruptionNote, type HostTurn } from "@substrate/contracts/agent-work/control";
import {
  type HarnessCommand,
  type HarnessEvent,
  type HarnessFolder,
  type TurnResult,
  type Usage,
} from "@substrate/contracts/harness-runtime";

import type { CatalogAgent, HostFinish, HostProgress } from "../ports.ts";
import {
  envelopeItem,
  handoffChange,
  localTime,
  renderEnvelope,
  sortItems,
  threadContextItem,
  unsentAnswerNudge,
} from "../turns/envelope.ts";
import { turnOutcome } from "../turns/outcome.ts";
import type { LiveTurn, RuntimeContext } from "./context.ts";
import { classifyFailure, retryDelayMs, type AgentWorkFailure } from "./failures.ts";
import { MemoryBudget, MemoryBudgetError } from "./memory/budget.ts";
import { createScopedMemory, memoryChanges } from "./memory/memory.ts";
import { reflectInput } from "./memory/reflection.ts";
import type { RequestBridge } from "./requests.ts";
import { inaccessibleItems, sourceRequest } from "./source-check.ts";
import { runtimeCall, type RuntimeWork, type RuntimeWorkError } from "./work.ts";
import { Deferred, Effect } from "effect";
import { createHash } from "node:crypto";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

const unknownFailureRetries = 6;
const unknownFailureWindowMs = 30 * 60_000;
const reportDelayMs = 2_000;
const stopTimeoutMs = 20_000;

function endedStatus(interruption: TurnInterruption | null) {
  return interruption === "stop" ? "cancelled" : "interrupted";
}

function folderOf(session: HostTurn["session"]): HarnessFolder {
  if (session.kind === "memory") return { keeper: true };
  return "main";
}

type InterruptResult = "sent" | "gone" | "failed";
type TurnRef = Pick<LiveTurn, "turnId" | "attempt" | "sessionId" | "userAgentId" | "handoff">;

const refOf = (turn: HostTurn["turn"]): TurnRef => ({
  turnId: turn.id,
  attempt: turn.attempt,
  sessionId: turn.sessionId,
  userAgentId: turn.userAgentId,
  handoff: turn.handoff,
});

interface PendingReport {
  cancel: () => void;
  activity?: string;
  usage?: Usage;
  consumed: Set<string>;
}

export function createTurnExecutor(
  context: RuntimeContext,
  deps: {
    requests: RequestBridge;
    /** How many host cycles have read the live turns so far. */
    cycles: () => number;
    work: RuntimeWork;
    schedule: (task: Effect.Effect<void>) => () => void;
  },
) {
  const live = new Map<string, LiveTurn>();
  const starting = new Map<string, HostTurn["turn"]>();
  const newerAttempt = new Set<string>();
  const ending = new Set<string>();
  const heldSessions = new Set<string>();
  const compacting = new Map<string, { userAgentId?: string; ids: Set<string> }>();
  const backoff = new Map<string, { attempts: number; since: number }>();
  const waitUntil = new Map<string, number>();
  const stopRequests = new Map<string, TurnInterruption>();
  const unreported = new Map<string, { attempt: number; input: HostFinish }>();
  const reports = new Map<string, PendingReport>();
  const keeperTurns = new Set<string>();
  let synchronized = false;
  const org = context.organizationId;

  const append = (turn: TurnContext, events: NewTurnEvent[]) =>
    context.store.events.append(org, turn, events, context.now());

  async function closeNative(sessionId: string) {
    await context.harness
      .execute({ type: "close", organizationId: org, sessionId })
      .catch(() => {});
  }

  async function progress(state: TurnContext, input: HostProgress) {
    try {
      const status = await context.host.progress(org, state.turnId, input);
      if (status === "stopping") context.changed({});
    } catch (error) {
      const failure = classifyFailure(error);
      if (failure.kind === "definitive" || failure.kind === "released") context.changed({});
    }
  }

  async function flush(state: LiveTurn) {
    const pending = reports.get(state.turnId);
    if (!pending) return;
    reports.delete(state.turnId);
    pending.cancel();
    const input: HostProgress = { attempt: state.attempt, consumedItemIds: [...pending.consumed] };
    if (pending.activity !== undefined) input.activity = pending.activity;
    if (pending.usage) input.usage = pending.usage;
    await progress(state, input);
  }

  function report(
    state: LiveTurn,
    fields: { activity?: string; usage?: Usage; consumed?: string },
  ) {
    let pending = reports.get(state.turnId);
    if (!pending) {
      const created: PendingReport = { cancel: () => {}, consumed: new Set() };
      created.cancel = context.later(() => {
        if (reports.get(state.turnId) === created && live.get(state.turnId) === state)
          return flush(state);
      }, reportDelayMs);
      reports.set(state.turnId, created);
      pending = created;
    }
    if (fields.activity !== undefined) pending.activity = fields.activity;
    if (fields.usage) pending.usage = fields.usage;
    if (fields.consumed) pending.consumed.add(fields.consumed);
  }

  async function reportEnd(turn: TurnContext, input: HostFinish) {
    try {
      const result = await context.host.finish(org, turn.turnId, input);
      unreported.delete(turn.turnId);
      return result;
    } catch (error) {
      const failure = classifyFailure(error);
      if (failure.kind === "outage" || failure.kind === "transient")
        unreported.set(turn.turnId, { attempt: turn.attempt, input });
      else unreported.delete(turn.turnId);
      context.log("Could not report the end of an agent turn.");
      return null;
    }
  }

  async function recordUnstartedKeeperEnd(turn: TurnRef, status: HostFinish["status"]) {
    if (!keeperTurns.has(turn.turnId)) return;
    const runs = await context.store.turnRuns.forTurn(org, turn.turnId);
    if (!runs.some((run) => run.attempt === turn.attempt))
      await context.store.turnRuns.begin(
        org,
        {
          turnId: turn.turnId,
          attempt: turn.attempt,
          sessionId: turn.sessionId,
          userAgentId: turn.userAgentId,
          epoch: (await context.store.nativeSessions.get(org, turn.sessionId))?.epoch ?? 0,
          envelope: renderEnvelope({
            time: new Date(context.now()).toISOString(),
            session: "memory",
            kind: "unattended",
            attempt: turn.attempt,
            changes: [],
            items: [],
            resume: null,
          }),
          prefixHash: sha256(""),
        },
        context.now(),
      );
    await append(turn, [{ kind: "turn_finished", data: { status, outcome: null } }]);
  }

  async function needsAttention(turn: TurnRef, reason: TurnAttentionReason, error: string) {
    const state = live.get(turn.turnId);
    if (state) Deferred.doneUnsafe(state.ended, Effect.void);
    live.delete(turn.turnId);
    await deps.requests.closeTurn(turn.turnId);
    if (turn.handoff || keeperTurns.has(turn.turnId)) {
      await closeNative(turn.sessionId);
      await reportEnd(turn, { attempt: turn.attempt, status: "failed", error });
      await recordUnstartedKeeperEnd(turn, "failed");
      await context.store.nativeSessions.rotate(org, turn.sessionId, context.now());
    } else
      await reportEnd(turn, {
        attempt: turn.attempt,
        status: "needs_attention",
        attentionReason: reason,
        error,
      });
    context.changed({ userAgentId: turn.userAgentId, turnId: turn.turnId });
    keeperTurns.delete(turn.turnId);
  }

  async function endUnstarted(turn: TurnRef, interruption: TurnInterruption) {
    stopRequests.delete(turn.turnId);
    await reportEnd(turn, {
      attempt: turn.attempt,
      status: endedStatus(interruption),
      interruption,
    });
    await recordUnstartedKeeperEnd(turn, endedStatus(interruption));
    keeperTurns.delete(turn.turnId);
    context.changed({ userAgentId: turn.userAgentId, turnId: turn.turnId });
  }

  async function retryLater(turn: TurnRef, cause: unknown) {
    const state = live.get(turn.turnId);
    if (state) return lostNative(state, { close: true });
    synchronized = false;
    const failure = classifyFailure(cause);
    const now = context.now();
    const previous = backoff.get(turn.sessionId);
    const failures = { attempts: (previous?.attempts ?? 0) + 1, since: previous?.since ?? now };
    backoff.set(turn.sessionId, failures);
    if (
      failure.kind !== "outage" &&
      (failures.attempts > unknownFailureRetries || now - failures.since >= unknownFailureWindowMs)
    ) {
      backoff.delete(turn.sessionId);
      return needsAttention(turn, "failed", "The agent's work could not start. Try again.");
    }
    const retryAfterSeconds =
      failure.kind === "outage" || failure.kind === "transient" ? failure.retryAfterSeconds : 0;
    const delay = retryDelayMs(failures.attempts, retryAfterSeconds);
    const result = await context.host
      .retryLater(org, turn.turnId, { attempt: turn.attempt, delayMs: delay })
      .catch(() => "kept" as const);
    if (result === "kept") waitUntil.set(turn.turnId, now + delay);
    context.log("Agent work waits for Substrate or the harness to be reachable.");
    context.later(() => context.changed({}), delay);
    context.changed({ userAgentId: turn.userAgentId });
  }

  async function resumeNote(turnId: string, previousAttempt: number): Promise<EnvelopeResumeNote> {
    const events = await context.store.events.ofKinds(org, turnId, [
      "tool_started",
      "tool_completed",
      "output",
    ]);
    const titles = new Map<string, string>();
    const open = new Set<string>();
    const completed: string[] = [];
    const outputs: string[] = [];
    for (const event of events) {
      if (event.kind === "tool_started" && event.itemId) {
        titles.set(event.itemId, event.data.title);
        open.add(event.itemId);
      }
      if (event.kind === "tool_completed" && event.itemId) {
        completed.push(titles.get(event.itemId) ?? event.itemId);
        open.delete(event.itemId);
      }
      if (event.kind === "output") outputs.push(`${event.data.kind} ${event.data.id}`);
    }
    return {
      turnId,
      previousAttempt,
      completedTools: completed,
      unfinishedTools: [...open].map((itemId) => titles.get(itemId) ?? itemId),
      outputs,
    };
  }

  async function prefix(
    native: NativeSessionRow,
    agent: CatalogAgent,
    handoff: boolean,
    isolated: boolean,
    profileAndNotes: () => Promise<MemoryEntry[]>,
  ) {
    // A session keeps its prefix bytes across policy versions that do not rotate it.
    if (
      !isolated &&
      native.prefix &&
      (handoff || (native.policyVersion ?? 0) >= POLICY_ROTATE_BELOW)
    )
      return {
        value: native.prefix,
        policyVersion: native.policyVersion ?? POLICY_VERSION,
        workspace: native.workspace,
      };
    const enabledApps = await context.enabledApps?.();
    const value = managedPrefix({
      agentName: agent.name,
      agentId: native.userAgentId,
      organizationId: org,
      enabledApps: enabledApps && agentApps(enabledApps, agent),
      profileEntries: (await profileAndNotes()).filter((entry) => entry.scope.kind === "profile"),
    });
    if (isolated) return { value, policyVersion: POLICY_VERSION, workspace: null };
    const workspace = native.prefix
      ? native.workspace
      : await context.store.workspaces.get(org, native.userAgentId);
    await context.store.nativeSessions.setPrefix(
      org,
      native.sessionId,
      { prefix: value, policyVersion: POLICY_VERSION, workspace },
      context.now(),
    );
    return { value, policyVersion: POLICY_VERSION, workspace };
  }

  /** The policy version whose updates an open session reads in this turn, or null for none. */
  function unreadPolicy(native: NativeSessionRow, handoff: boolean) {
    const version = native.policyVersion;
    const reads =
      !handoff &&
      native.prefix !== null &&
      version !== null &&
      version >= POLICY_ROTATE_BELOW &&
      version < POLICY_VERSION;
    return reads ? version : null;
  }

  async function changes(native: NativeSessionRow, handoffTurn: boolean) {
    const unread = unreadPolicy(native, handoffTurn);
    const policy = unread === null ? [] : policyChangesSince(unread);
    if (native.epoch === 0 || native.epochTurns > 0) return policy;
    const handoff = await context.store.handoffs.get(org, native.sessionId, native.epoch - 1);
    if (!handoff) return policy;
    return [handoffChange(handoff), ...policy];
  }

  async function nativeSession(hostTurn: HostTurn, harness: NativeSessionRow["harness"]) {
    const { turn, session } = hostTurn;
    const now = context.now();
    const native = await context.store.nativeSessions.ensure(
      org,
      { sessionId: session.id, userAgentId: session.userAgentId, harness },
      now,
    );
    const reset = session.resetGeneration > native.resetGeneration;
    if (!reset && (!native.rotation || turn.handoff)) return native;
    await closeNative(session.id);
    if (reset)
      await context.store.nativeSessions.applyReset(org, session.id, session.resetGeneration, now);
    else await context.store.nativeSessions.rotate(org, session.id, now);
    return (await context.store.nativeSessions.get(org, session.id))!;
  }

  const newest = (messages: { createdAt: string }[]) =>
    messages.reduce<string | null>(
      (latest, message) =>
        latest === null || Date.parse(message.createdAt) > Date.parse(latest)
          ? message.createdAt
          : latest,
      null,
    );

  async function input(hostTurn: HostTurn, native: NativeSessionRow) {
    const { turn, session } = hostTurn;
    const batch = hostTurn.items.filter((item) => !item.steered && item.status === "submitted");
    const sources = await context.server.sources(org, sourceRequest(batch));
    const messages = new Map(sources.messages.map((message) => [message.id, message]));
    const inaccessible = inaccessibleItems(batch, sources);
    const remaining = sortItems(batch.filter((item) => !inaccessible.includes(item)));
    const items = remaining.flatMap((item) => {
      const rendered = envelopeItem(item, { sessionKind: session.kind, messages });
      return rendered ? [rendered] : [];
    });
    const reflection = session.kind === "memory" ? await reflectInput(context, hostTurn) : null;
    if (reflection) for (const item of items) item.body = reflection.text;
    let threadSeenAt: string | null = null;
    if (session.kind === "thread" && !turn.handoff && session.origin?.threadId) {
      const { conversationId, threadId } = session.origin;
      const page = await context.server.threadMessages(org, conversationId, threadId);
      // The native session already holds what the epoch saw: add only newer messages.
      const cursor = native.threadCursor === null ? null : Date.parse(native.threadCursor);
      const fresh =
        cursor === null
          ? [threadId, ...page.map((message) => message.id)]
          : page
              .filter((message) => Date.parse(message.createdAt) > cursor)
              .map((message) => message.id);
      const ids = [...new Set(fresh)].filter((id) => !messages.has(id));
      const snapshot = await context.server.sources(org, ids);
      for (const message of snapshot.messages) messages.set(message.id, message);
      items.unshift(...snapshot.messages.map(threadContextItem));
      // Thread messages are context, not sources: the turn is placed under its own inputs.
      threadSeenAt = newest([
        ...page,
        ...snapshot.messages,
        ...sources.messages.filter(
          (message) => message.threadId === threadId || message.id === threadId,
        ),
      ]);
    }
    return { sources, messages, inaccessible, remaining, items, threadSeenAt, reflection };
  }

  async function start(hostTurn: HostTurn) {
    const { turn, session } = hostTurn;
    const ref = refOf(turn);
    const cyclesAtLaunch = deps.cycles();
    let agent;
    try {
      agent = await context.agents.get(turn.userAgentId);
      if (!agent?.enabled) {
        context.agents.invalidate();
        agent = await context.agents.get(turn.userAgentId);
      }
    } catch (error) {
      return retryLater(ref, error);
    }
    if (!agent?.enabled)
      return needsAttention(ref, "failed", "The agent is not set up on this desktop.");
    const recovery = turn.attempt > 1 || turn.resumesTurnId !== null || turn.recoveries > 0;
    const direct = turn.kind === "interactive" && !recovery && !turn.handoff;
    const workspaceGranted = turn.nativeAccess === "workspace";
    const isolated =
      !direct || !workspaceGranted || hostTurn.items.some((item) => item.source === "record_event");
    const native = await nativeSession(hostTurn, agent.harness);
    const main = session.kind !== "memory";
    if (session.kind === "memory") {
      await closeNative(session.id);
      await context.store.nativeSessions.rotate(org, session.id, context.now());
      Object.assign(native, (await context.store.nativeSessions.get(org, session.id))!);
    }
    let loaded;
    try {
      loaded = await input(hostTurn, isolated ? { ...native, threadCursor: null } : native);
    } catch (error) {
      return retryLater(ref, error);
    }
    let resume: EnvelopeResumeNote | null = null;
    if (turn.attempt > 1) resume = await resumeNote(turn.id, turn.attempt - 1);
    else if (turn.resumesTurnId) {
      const previous = (await context.store.turnRuns.forTurn(org, turn.resumesTurnId)).at(-1);
      if (previous) resume = await resumeNote(previous.turnId, previous.attempt);
    }
    const memoryAt = context.now();
    // A new epoch reads profile and notes for both its prefix and its memory block: read once.
    let entries: Promise<MemoryEntry[]> | undefined;
    const profileAndNotes = () =>
      (entries ??= context.store.memories
        .list(
          org,
          agent.id,
          isolated ? [{ kind: "profile" }] : [{ kind: "profile" }, { kind: "notes" }],
          memoryAt,
        )
        .then((rows) => (isolated ? rows.filter((entry) => !entry.originPrivate) : rows)));
    const managed =
      session.kind === "memory"
        ? { value: "", policyVersion: POLICY_VERSION, workspace: null }
        : await prefix(native, agent, turn.handoff, isolated, profileAndNotes);
    let memoryCursor = null;
    if (!isolated) {
      const previous = await context.store.turnRuns.firstMemoryCursor(org, turn.id);
      memoryCursor = previous ? previous.memoryCursor : native.memoryCursor;
    }
    let memory: string | null = null;
    let budget: MemoryBudget | undefined;
    try {
      if (main) {
        budget = new MemoryBudget(managed.value);
        memory = await memoryChanges(
          context,
          { ...native, prefix: managed.value, memoryCursor },
          profileAndNotes,
          budget,
        );
        const scopedMemory = createScopedMemory(
          context,
          turn.userAgentId,
          budget,
          isolated && !!session.destination,
        );
        const sources = new Map(loaded.remaining.map((item) => [item.id, item]));
        for (let index = 0; index < loaded.items.length; index++) {
          const item = loaded.items[index]!;
          const source = sources.get(item.id);
          if (source) loaded.items[index] = await scopedMemory(source, item);
        }
      }
    } catch (error) {
      if (error instanceof MemoryBudgetError) return needsAttention(ref, "failed", error.message);
      return retryLater(ref, error);
    }
    const envelope = renderEnvelope({
      time: new Date(context.now()).toISOString(),
      local: localTime(context.now()),
      session: session.kind,
      kind: turn.kind,
      attempt: turn.attempt,
      changes: [
        ...(isolated ? [] : await changes(native, turn.handoff)),
        ...(memory ? [memory] : []),
        ...(budget?.notice() ? [budget.notice()] : []),
      ],
      items: loaded.items,
      resume,
    });
    synchronized ||= await context.harness.synchronize().then(
      () => true,
      () => false,
    );
    const stop = stopRequests.get(turn.id);
    if (stop) return endUnstarted(ref, stop);
    // The start records the sources of a turn that runs, so no progress post follows it.
    const sourceMessages = loaded.sources.messages.map((message) => ({
      messageId: message.id,
      conversationId: message.conversationId,
      threadId: message.threadId,
      createdAt: message.createdAt,
    }));
    const start: Parameters<typeof context.host.start>[2] = {
      attempt: turn.attempt,
      droppedItemIds: loaded.inaccessible.map((item) => item.id),
    };
    if (sourceMessages.length) start.sourceMessages = sourceMessages;
    let status;
    try {
      status = await context.host.start(org, turn.id, start);
    } catch (error) {
      if (classifyFailure(error).kind === "released") return context.changed({});
      return retryLater(ref, error);
    }
    if (status === "stopping") return endUnstarted(ref, turn.interruption ?? "stop");
    if (status !== "running" && status !== "waiting") {
      context.changed({ userAgentId: turn.userAgentId, turnId: turn.id });
      return;
    }
    await context.store.turnRuns.begin(
      org,
      {
        turnId: turn.id,
        attempt: turn.attempt,
        sessionId: session.id,
        userAgentId: turn.userAgentId,
        epoch: native.epoch,
        envelope,
        prefixHash: sha256(managed.value),
        memoryCursor,
      },
      context.now(),
    );
    const laterEpoch = native.epoch > 0;
    const requireResume =
      Boolean(native.nativeSessionId) && (laterEpoch || turn.handoff || recovery);
    const open: Extract<HarnessCommand, { type: "open" }> = {
      type: "open",
      organizationId: org,
      sessionId: session.id,
      agentId: session.userAgentId,
      folder: folderOf(session),
      epoch: native.epoch,
      requireResume: !isolated && requireResume,
      prefix: managed.value,
      mcpServers:
        isolated || session.kind === "memory"
          ? []
          : await context.store.mcpConnections.forAgent(org, session.userAgentId),
    };
    if (isolated) open.isolation = "host-tools";
    else {
      if (managed.workspace) open.workspace = managed.workspace;
      if (native.nativeSessionId) open.nativeSessionId = native.nativeSessionId;
    }
    let opened;
    try {
      if (!context.transportAvailable()) return;
      opened = await context.harness.execute(open);
    } catch (error) {
      const failure = classifyFailure(error);
      if (failure.code === "unsupported-capability" && isolated)
        return needsAttention(
          ref,
          "failed",
          "This harness cannot run isolated work. Choose a supported harness or update it.",
        );
      if (failure.code === "resume-failed")
        return needsAttention(
          ref,
          "resume_failed",
          "The agent's previous session could not resume.",
        );
      if (failure.kind === "outage" || failure.kind === "transient") return retryLater(ref, error);
      if (failure.code === "invalid-workspace")
        return needsAttention(
          ref,
          "failed",
          "The agent's working folder is missing or can't be used. Choose another in its settings.",
        );
      return needsAttention(ref, "failed", "The agent could not start. Check its harness setup.");
    }
    if (
      isolated &&
      (opened.isolation !== "host-tools" || opened.resumed || !opened.capabilities.noAskProfile)
    ) {
      await closeNative(session.id);
      return needsAttention(ref, "failed", "The harness did not confirm the requested isolation.");
    }
    if (!isolated && session.kind !== "memory" && opened.nativeSessionId !== native.nativeSessionId)
      await context.store.nativeSessions.opened(
        org,
        session.id,
        // prefix() already stored managed.value and its policy version for this epoch.
        { nativeSessionId: opened.nativeSessionId },
        context.now(),
      );
    const stopped = stopRequests.get(turn.id);
    if (stopped) return endUnstarted(ref, stopped);
    const place = session.destination ?? session.origin;
    const state: LiveTurn = {
      ...ref,
      session,
      folderKey: turn.folderKey,
      harness: agent.harness,
      kind: turn.kind,
      isolated,
      generation: turn.generation,
      autoContinue: turn.autoContinue,
      ownerDm:
        session.kind === "dm" &&
        loaded.remaining.some((item) => {
          if (item.sourceRef.source !== "owner_message") return false;
          const source = loaded.messages.get(item.sourceRef.messageId);
          return (
            source?.conversationKind === "dm" &&
            source.author.kind === "owner" &&
            source.conversationId === session.origin?.conversationId
          );
        }),
      epoch: native.epoch,
      capabilities: opened.capabilities,
      items: loaded.remaining,
      steered: new Set(),
      consumed: new Set(),
      stillQueued: [],
      approvals: new Map<string, Parameters<LiveTurn["approvals"]["set"]>[1]>(),
      stopping: null,
      released: false,
      wrappedUp: !turn.autoContinue,
      usage: null,
      activity: null,
      conversationId: place?.conversationId ?? null,
      threadId: place?.threadId ?? null,
      sourceMessages,
      outputs: [],
      wroteText: false,
      nudged: false,
      reflection: loaded.reflection
        ? {
            through: loaded.reflection.through,
            sources: loaded.reflection.sources,
            private: loaded.reflection.private,
            committed: false,
          }
        : null,
      events: deps.work.serial(),
      ended: Deferred.makeUnsafe<void>(),
    };
    live.set(turn.id, state);
    try {
      if (!context.transportAvailable()) return;
      await context.harness.execute({
        type: "turn",
        organizationId: org,
        sessionId: session.id,
        turnId: turn.id,
        generation: turn.generation,
        mode: turn.kind,
        isolation: open.isolation,
        input: { inputIds: loaded.remaining.map((item) => item.id), text: envelope },
        context: { turnId: turn.id, attempt: turn.attempt },
      });
    } catch (error) {
      if (live.get(turn.id) !== state) return;
      await Effect.runPromise(state.events.drain);
      if (live.get(turn.id) !== state) return;
      const failure = classifyFailure(error);
      if (failure.kind === "outage" || failure.kind === "transient")
        return lostNative(state, { close: true });
      return needsAttention(ref, "failed", "The agent's turn could not start.");
    }
    backoff.delete(session.id);
    if (main && !isolated)
      await context.store.nativeSessions.advanceMemoryCursor(
        org,
        session.id,
        memoryAt,
        context.now(),
      );
    if (!isolated && unreadPolicy(native, turn.handoff) !== null)
      await context.store.nativeSessions.readPolicyChanges(
        org,
        session.id,
        POLICY_VERSION,
        context.now(),
      );
    if (!isolated && loaded.threadSeenAt)
      await context.store.nativeSessions.advanceThreadCursor(
        org,
        session.id,
        loaded.threadSeenAt,
        context.now(),
      );
    const late = stopRequests.get(turn.id);
    if (late) {
      stopRequests.delete(turn.id);
      await Effect.runPromise(requestStop(turn.id, late));
    }
    // A cycle that read the live turns while this one started could not steer into it: run
    // another. Without one, nothing for this turn waits, and hints bring what comes later.
    if (deps.cycles() !== cyclesAtLaunch)
      context.changed({ userAgentId: turn.userAgentId, turnId: turn.id });
    else context.progressed({ userAgentId: turn.userAgentId, turnId: turn.id });
  }

  function finishedStatus(state: LiveTurn, result: TurnResult): HostFinish["status"] {
    if (state.stopping) return endedStatus(state.stopping);
    if (result.status === "completed" && state.reflection && !state.reflection.committed)
      return "failed";
    if (result.status === "completed") return "completed";
    if (result.status === "failed")
      return state.handoff || state.session.kind === "memory" ? "failed" : "needs_attention";
    return endedStatus(state.stopping);
  }

  async function finish(state: LiveTurn, result: TurnResult, options: { resume?: string } = {}) {
    if (live.get(state.turnId) !== state) return;
    live.delete(state.turnId);
    Deferred.doneUnsafe(state.ended, Effect.void);
    ending.add(state.turnId);
    try {
      await finishLive(state, result, options);
    } finally {
      ending.delete(state.turnId);
    }
  }

  function attentionReason(result: TurnResult): TurnAttentionReason {
    return result.stopReason === "refusal" ? "refused" : "failed";
  }

  async function finishLive(state: LiveTurn, result: TurnResult, options: { resume?: string }) {
    const status = finishedStatus(state, result);
    const usage = result.usage ?? state.usage;
    const pending = reports.get(state.turnId);
    pending?.cancel();
    reports.delete(state.turnId);
    await deps.requests.closeTurn(state.turnId);
    if (state.isolated || state.handoff || state.session.kind === "memory")
      await closeNative(state.sessionId);
    const note = state.handoff ? null : interruptionNote(state.stopping);
    const resume = options.resume ?? note;
    const input: HostFinish = {
      attempt: state.attempt,
      status,
      outcome: status === "needs_attention" ? null : turnOutcome(state.outputs),
      error:
        result.status === "completed" && state.reflection && !state.reflection.committed
          ? "Memory review ended without a successful update_memory call."
          : (result.error ?? null),
      attentionReason: status === "needs_attention" ? attentionReason(result) : null,
      interruption: state.stopping,
      consumedItemIds: [...new Set([...(result.consumedInputIds ?? []), ...state.consumed])],
      stillQueuedItemIds: state.stillQueued,
      usage,
    };
    if (resume !== null && status === "interrupted") input.resume = resume;
    const received = [...state.approvals].flatMap(([id, status]) =>
      status === "received" ? [id] : [],
    );
    if (received.length) input.decidedRequestIds = received;
    const completed = status === "completed" && !state.handoff && state.session.kind !== "memory";
    if (completed) heldSessions.add(state.sessionId);
    try {
      const finished = state.released ? null : await reportEnd(state, input);
      // Keep the unfinished attempt and its tool evidence for server-authoritative recovery.
      // A rejected finish is not proof that the server ended this attempt.
      if (!finished && !context.transportAvailable()) return;
      const ended: TurnEventData["turn_finished"] = {
        status: finished?.status ?? status,
        outcome: input.outcome ?? null,
      };
      if (usage) ended.usage = usage;
      await append(state, [{ kind: "turn_finished", data: ended }]).catch(() => {});
      if (state.session.kind === "memory") {
        if (status === "completed" && state.reflection?.committed && !state.released)
          await context.store.memoryReflections.completed(
            org,
            state.userAgentId,
            state.reflection.through,
            context.now(),
          );
        await context.store.nativeSessions.rotate(org, state.sessionId, context.now());
      } else if (state.handoff)
        await context.store.nativeSessions.rotate(org, state.sessionId, context.now());
      else if (completed && finished?.status !== "needs_attention") {
        await context.store.nativeSessions.countTurn(org, state.sessionId, context.now());
      }
    } finally {
      heldSessions.delete(state.sessionId);
    }
    context.changed({ userAgentId: state.userAgentId, turnId: state.turnId });
    keeperTurns.delete(state.turnId);
  }

  async function recover(turn: Pick<TurnRef, "turnId" | "attempt" | "userAgentId">) {
    await deps.requests
      .closeOrphans(turn)
      .catch(() => context.log("Could not close agent requests."));
    const unfinished = await context.store.events.unfinishedTools(org, turn);
    try {
      await context.host.recover(org, turn.turnId, {
        attempt: turn.attempt,
        unfinishedTool: unfinished.titles.length > 0,
        unfinishedToolReplayable: unfinished.replayable,
      });
    } catch {
      context.log("Could not recover an agent turn.");
    }
  }

  async function lostNative(state: LiveTurn, options: { close?: boolean } = {}) {
    if (live.get(state.turnId) !== state) return;
    live.delete(state.turnId);
    Deferred.doneUnsafe(state.ended, Effect.void);
    synchronized = false;
    ending.add(state.turnId);
    try {
      if (options.close) await closeNative(state.sessionId);
      if (state.stopping || state.released) await finishLive(state, { status: "interrupted" }, {});
      else {
        await flush(state);
        await deps.requests.closeTurn(state.turnId, "orphaned");
        await recover(state);
      }
    } finally {
      ending.delete(state.turnId);
    }
    context.changed({ userAgentId: state.userAgentId, turnId: state.turnId });
  }

  async function nudgeUnsentAnswer(state: LiveTurn, result: TurnResult) {
    if (!context.transportAvailable()) return false;
    const unsent =
      result.status === "completed" &&
      state.kind === "interactive" &&
      state.wroteText &&
      !state.nudged &&
      !state.handoff &&
      !state.stopping &&
      !state.released &&
      state.outputs.length === 0 &&
      state.items.some((item) => item.source === "owner_message");
    if (!unsent) return false;
    state.nudged = true;
    try {
      await context.harness.execute({
        type: "turn",
        organizationId: org,
        sessionId: state.sessionId,
        turnId: state.turnId,
        generation: state.generation,
        mode: state.kind,
        isolation: state.isolated ? "host-tools" : undefined,
        input: { inputIds: state.items.map((item) => item.id), text: unsentAnswerNudge },
        context: { turnId: state.turnId, attempt: state.attempt },
      });
      return true;
    } catch {
      return false;
    }
  }

  async function handle(state: LiveTurn, event: Exclude<HarnessEvent, { type: "compaction" }>) {
    switch (event.type) {
      case "turn.started":
        await append(state, [{ kind: "turn_started", data: {} }]);
        return;
      case "text":
        if (event.text) {
          state.wroteText = true;
          await append(state, [{ kind: "text", data: { text: event.text } }]);
        }
        return;
      case "item.started":
        state.activity = event.title;
        await append(state, [
          {
            kind: "tool_started",
            itemId: event.itemId,
            data: {
              itemType: event.itemType,
              title: event.title,
              hostTool: event.hostTool === true,
            },
          },
        ]);
        report(state, { activity: event.title.slice(0, agentActivityMaxLength) });
        context.progressed({ turnId: state.turnId });
        return;
      case "item.completed":
        await append(state, [
          { kind: "tool_completed", itemId: event.itemId, data: { status: event.status } },
        ]);
        return;
      case "item.updated": {
        const progress: Extract<NewTurnEvent, { kind: "tool_updated" }> = {
          kind: "tool_updated",
          itemId: event.itemId,
          data: { title: event.title, itemType: event.itemType },
        };
        if (event.status) progress.data.status = event.status;
        if (event.summary !== undefined) progress.data.summary = event.summary;
        await append(state, [progress]);
        const ongoing =
          event.status !== "completed" && event.status !== "failed" && event.status !== "cancelled";
        if (ongoing && event.title !== state.activity) {
          state.activity = event.title;
          report(state, { activity: event.title.slice(0, agentActivityMaxLength) });
        }
        context.progressed({ turnId: state.turnId });
        return;
      }
      case "plan.updated":
        await append(state, [{ kind: "plan", data: { plan: event.plan } }]);
        context.progressed({ turnId: state.turnId });
        return;
      case "request.opened":
        await deps.requests.opened(state, event);
        return;
      case "request.closed":
        await deps.requests.withdrawn(state, event.requestId);
        return;
      case "input.consumed":
        state.consumed.add(event.inputId);
        await append(state, [{ kind: "input_consumed", data: { inputId: event.inputId } }]);
        if (state.steered.has(event.inputId)) report(state, { consumed: event.inputId });
        context.progressed({ turnId: state.turnId });
        return;
      case "usage.updated":
        // Owner decision D9: no row per update; turn_finished keeps the attempt's last usage.
        state.usage = event.usage;
        report(state, { usage: event.usage });
        return;
      case "error":
        await append(state, [
          { kind: "error", data: { code: event.code, message: event.message } },
        ]);
        return;
      case "notice":
        await append(state, [
          event.severity === "info"
            ? { kind: "note", data: { text: event.message } }
            : { kind: "error", data: { code: "notice", message: event.message } },
        ]);
        return;
      case "turn.completed":
        if (await nudgeUnsentAnswer(state, event.result)) return;
        await finish(state, event.result);
        return;
      case "session.closed":
        await lostNative(state);
        return;
    }
  }

  function compactionText(event: Extract<HarnessEvent, { type: "compaction" }>) {
    return `Context compaction ${event.compactionId}: ${event.status}${event.error ? ` — ${event.error}` : ""}`;
  }

  function observeCompaction(
    event: Extract<HarnessEvent, { type: "compaction" }>,
    userAgentId?: string,
  ) {
    const previous = compacting.has(event.sessionId);
    const current = compacting.get(event.sessionId) ?? { userAgentId, ids: new Set<string>() };
    if (event.status === "in_progress") current.ids.add(event.compactionId);
    else if (["completed", "failed", "cancelled"].includes(event.status))
      current.ids.delete(event.compactionId);
    if (current.ids.size) compacting.set(event.sessionId, current);
    else compacting.delete(event.sessionId);
    return previous !== compacting.has(event.sessionId);
  }

  async function noteOutside(
    event: Extract<HarnessEvent, { type: "text" | "compaction" }>,
    state?: LiveTurn,
  ) {
    if (event.type === "text" && !event.text) return;
    const latest = state ?? (await context.store.turnRuns.latestInSession(org, event.sessionId));
    if (latest) {
      await append(latest, [
        {
          kind: "note",
          data: { text: event.type === "text" ? event.text : compactionText(event) },
        },
      ]);
      context.progressed({ turnId: latest.turnId });
    }
    if (event.type === "compaction" && observeCompaction(event, latest?.userAgentId) && latest)
      context.changed({ userAgentId: latest.userAgentId });
  }

  const outside = deps.work.serial();

  const interrupt = Effect.fn("agentHost.interrupt")(function* (
    turnId: string,
  ): Effect.fn.Return<InterruptResult> {
    const state = live.get(turnId);
    if (!state) return "gone";
    return yield* runtimeCall(() =>
      context.harness.execute({
        type: "interrupt",
        organizationId: org,
        sessionId: state.sessionId,
        turnId,
      }),
    ).pipe(
      Effect.map((receipt): InterruptResult => {
        state.stillQueued.push(...(receipt.stillQueuedInputIds ?? []));
        return "sent";
      }),
      Effect.catch((error) =>
        Effect.succeed<InterruptResult>(
          classifyFailure(error).code === "no-live-turn" ? "gone" : "failed",
        ),
      ),
      Effect.raceFirst(Deferred.await(state.ended).pipe(Effect.as<InterruptResult>("gone"))),
    );
  });

  async function abandon(turnId: string, result: TurnResult) {
    const state = live.get(turnId);
    if (state) await finish(state, result);
  }

  const closeSessions = Effect.fn("agentHost.closeSessions")(function* (states: LiveTurn[]) {
    for (const state of states) yield* runtimeCall(() => closeNative(state.sessionId));
  });

  const interruptAndCloseSessions = Effect.fn("agentHost.interruptAndCloseSessions")(function* (
    states: LiveTurn[],
  ) {
    for (const state of states) {
      yield* interrupt(state.turnId);
      yield* runtimeCall(() => closeNative(state.sessionId));
    }
  });

  const end = Effect.fn("agentHost.end")(function* (
    turnIds: string[],
    interruption: TurnInterruption,
    stopNative: (
      states: LiveTurn[],
    ) => Effect.Effect<void, RuntimeWorkError | AgentWorkFailure> = closeSessions,
  ) {
    const states = turnIds.flatMap((turnId) => {
      const state = live.get(turnId);
      return state ? [state] : [];
    });
    for (const state of states) state.stopping ??= interruption;
    yield* stopNative(states);
    for (const state of states) {
      yield* state.events.drain;
      yield* runtimeCall(() => finish(state, { status: "interrupted" })).pipe(
        Effect.catch(() => Effect.sync(() => context.log("Could not end an agent turn."))),
      );
    }
  });

  const requestStop = Effect.fn("agentHost.requestStop")(function* (
    turnId: string,
    interruption: TurnInterruption,
  ) {
    const state = live.get(turnId);
    if (!state) {
      if (starting.has(turnId)) stopRequests.set(turnId, interruption);
      return;
    }
    if (state.stopping) return;
    state.stopping = interruption;
    const cancel = deps.schedule(
      Effect.sleep(stopTimeoutMs).pipe(
        Effect.raceFirst(Deferred.await(state.ended)),
        Effect.andThen(
          Effect.sync(() => {
            if (context.transportAvailable() && live.get(turnId) === state)
              deps.work.fork(end([turnId], interruption), "Could not end a stopped agent turn.");
          }),
        ),
      ),
    );
    if ((yield* interrupt(turnId)) === "gone") {
      cancel();
      yield* runtimeCall(() => abandon(turnId, { status: "interrupted" }));
    }
  });

  function launch(hostTurn: HostTurn) {
    if (!context.transportAvailable()) return;
    const id = hostTurn.turn.id;
    if (hostTurn.session.kind === "memory") keeperTurns.add(id);
    starting.set(id, hostTurn.turn);
    deps.work.fork(
      runtimeCall(() => start(hostTurn)).pipe(
        Effect.catch(() =>
          runtimeCall(() =>
            needsAttention(refOf(hostTurn.turn), "failed", "The agent could not start."),
          ),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            starting.delete(id);
            stopRequests.delete(id);
            if (newerAttempt.delete(id)) context.changed({});
          }),
        ),
      ),
      "Could not start an agent turn.",
    );
  }

  return {
    markStopping(interruption: TurnInterruption) {
      for (const state of live.values()) state.stopping ??= interruption;
      for (const turnId of starting.keys()) stopRequests.set(turnId, interruption);
    },
    busy(agentId: string) {
      return (
        [...starting.values()].some((turn) => turn.userAgentId === agentId) ||
        [...live.values()].some((turn) => turn.userAgentId === agentId) ||
        [...compacting.values()].some((session) => session.userAgentId === agentId)
      );
    },
    live,
    busySessionIds() {
      return [
        ...new Set([
          ...heldSessions,
          ...compacting.keys(),
          ...[...live.values()].map((turn) => turn.sessionId),
          ...[...starting.values()].map((turn) => turn.sessionId),
        ]),
      ];
    },
    closeNative,
    unsynchronize() {
      synchronized = false;
    },
    async reconcile(turns: HostTurn[]) {
      const now = context.now();
      const byId = new Map(turns.map((entry) => [entry.turn.id, entry.turn]));
      const failed = () => context.log("Could not end an agent turn.");
      for (const state of live.values()) {
        const turn = byId.get(state.turnId);
        if (!turn || turn.attempt !== state.attempt) {
          state.released = true;
          await Effect.runPromise(end([state.turnId], "moved", interruptAndCloseSessions)).catch(
            failed,
          );
        } else if (turn.status === "stopping")
          deps.work.fork(
            requestStop(state.turnId, turn.interruption ?? "stop"),
            "Could not end an agent turn.",
          );
      }
      for (const hostTurn of turns) {
        const { turn } = hostTurn;
        if (live.has(turn.id) || ending.has(turn.id) || unreported.has(turn.id)) continue;
        const startingTurn = starting.get(turn.id);
        if (startingTurn) {
          if (turn.status === "stopping") stopRequests.set(turn.id, turn.interruption ?? "stop");
          if (startingTurn.attempt !== turn.attempt) newerAttempt.add(turn.id);
          continue;
        }
        const kept = waitUntil.get(turn.id);
        if (kept !== undefined && kept > now) continue;
        waitUntil.delete(turn.id);
        if (turn.status === "assigned" || kept !== undefined) launch(hostTurn);
        else {
          ending.add(turn.id);
          await recover(refOf(turn)).finally(() => ending.delete(turn.id));
          context.changed({ userAgentId: turn.userAgentId, turnId: turn.id });
        }
      }
    },
    async reportEnds() {
      for (const [turnId, { attempt, input }] of unreported)
        await reportEnd({ turnId, attempt }, input);
    },
    onEvent(event: HarnessEvent) {
      // A compaction can span turn and session scopes. Keep its lifecycle on one chain so a
      // terminal session event cannot overtake an in-progress event still being persisted.
      if (event.type === "compaction") {
        const state = event.turnId ? live.get(event.turnId) : undefined;
        if (
          event.turnId &&
          (!state ||
            state.sessionId !== event.sessionId ||
            (event.generation !== null && event.generation !== state.generation))
        )
          return;
        outside.run(
          runtimeCall(() => noteOutside(event, state)),
          "Could not record context compaction.",
        );
        return;
      }
      if (event.type === "session.closed") {
        outside.run(
          Effect.sync(() => compacting.delete(event.sessionId)),
          "Could not clear context compaction.",
        );
      }
      let state: LiveTurn | undefined;
      if (event.turnId) state = live.get(event.turnId);
      else if (event.type === "session.closed")
        state = [...live.values()].find((entry) => entry.sessionId === event.sessionId);
      else if (event.type === "text") {
        outside.run(
          runtimeCall(() => noteOutside(event)),
          "Could not record agent output.",
        );
        return;
      }
      if (!state || state.sessionId !== event.sessionId) return;
      if (event.turnId && event.generation !== null && event.generation !== state.generation)
        return;
      const target = state;
      target.events.run(
        runtimeCall(() => handle(target, event)),
        "Could not record an agent event.",
      );
    },
    append,
    progress,
    flush,
    requestStop,
    end,
  };
}
export type TurnExecutor = ReturnType<typeof createTurnExecutor>;

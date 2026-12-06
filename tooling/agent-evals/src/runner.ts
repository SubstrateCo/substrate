import {
  createLocalTools,
  handoffInstruction,
  memoryChanges,
  type LocalToolTurn,
} from "@substrate/agent-host";
import {
  envelopeItem,
  envelopeItems,
  handoffChange,
  localTime,
  renderEnvelope,
  sortItems,
  threadContextItem,
  unsentAnswerNudge,
} from "@substrate/agent-host/envelope";
import { AgentWorkStore, type HandoffInput } from "@substrate/client-storage/agent-work";
import {
  agentToolProvider,
  harnessConfiguration,
  managedPrefix,
  type TurnContext,
} from "@substrate/contracts/agent-tools";
import type { WorkspaceApiRequest, WorkspaceApiResult } from "@substrate/contracts/agent-tools/mcp";
import { mcpTools, type ServerToolName } from "@substrate/contracts/agent-tools/tools";
import type {
  AgentSourceMessage,
  EnvelopeItem,
  MemoryEntry,
} from "@substrate/contracts/agent-work";
import type { HostItem, HostTurn } from "@substrate/contracts/agent-work/control";
import type { AppId } from "@substrate/contracts/apps";
import type { HarnessEvent, HarnessKind, Usage } from "@substrate/contracts/harness-runtime";
import {
  AccessDeniedError,
  AppDisabledError,
  ConflictError,
  createRepositories,
  PermissionRequiredError,
  ValidationError,
} from "@substrate/database";
import {
  approvalPendingMessage,
  authorizeAgentFileUpload,
  executeUserAgentTool,
  type FileContentReader,
} from "@substrate/database/mcp";
import { agentRoutines, agentWorkItems, organizationApps } from "@substrate/database/schema";
import { userAgentActor, fireRoutines, type Database } from "@substrate/database/trusted";
import { createHarnessHost } from "@substrate/harness-runtime";
import { agentDirectory } from "@substrate/harness-runtime/paths";
import { acpRequestData } from "@substrate/harness-runtime/requests";

import type { Change, Scenario, ScenarioAgent, Step } from "./scenario.ts";
import { seedWorld, type World } from "./world/world.ts";
import { and, eq, inArray } from "drizzle-orm";
import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";

export interface ModelTarget {
  label: string;
  harness: HarnessKind;
  model: string;
}

interface ToolCallRecord {
  tool: string;
  input: WorkspaceApiRequest["input"];
  ok: boolean;
  code?: string;
  message?: string;
  bytes: number;
  ms: number;
}

interface TurnRecord {
  envelope: string;
  status: Completed["status"];
  error?: string;
  usage?: Usage;
  ms: number;
  calls: ToolCallRecord[];
  nativeItems: { type: string; title: string }[];
  nativeFailed: string[];
  /** Canonical native progress, retained to diagnose shell checks and failed edits. */
  nativeUpdates?: {
    itemId: string;
    title: string;
    itemType?: string;
    status?: string;
    summary?: string | null;
  }[];
  nudged?: boolean;
  /** The inputs that joined the live turn after it started. */
  steered?: string[];
  steeredEnvelopes?: string[];
  consumedInputIds?: string[];
  permissionPrompts: string[];
  text: string;
}

export interface RunRecord {
  scenario: string;
  model: string;
  agentId?: string;
  agentActorId?: string;
  turns: TurnRecord[];
  replies: string[];
  questions: string[];
  /** The agent's memory on its home device when the run ended. */
  memory: MemoryEntry[];
  /** The handoffs the agent saved, in order. */
  handoffs: HandoffInput[];
  error?: string;
}

const turnTimeoutMs = 8 * 60_000;

function failure(error: Error): WorkspaceApiResult {
  const fail = (code: string, message: string) => ({
    success: false as const,
    error: { code, message },
  });
  if (error.name === "ZodError") return fail("INVALID_INPUT", "Invalid request input.");
  if (error instanceof ValidationError) return fail("INVALID_INPUT", error.message);
  if (error instanceof AccessDeniedError)
    return fail("NOT_FOUND", "Item not found or access denied.");
  if (error instanceof PermissionRequiredError) return fail("FORBIDDEN", error.message);
  if (error instanceof ConflictError) return fail("CONFLICT", error.message);
  if (error instanceof AppDisabledError) return fail("APP_DISABLED", error.message);
  console.error("[eval] internal tool error:", error);
  return fail("INTERNAL_ERROR", "Internal error.");
}

type Completed = Extract<HarnessEvent, { type: "turn.completed" }>["result"];

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function runScenario(
  db: Database,
  directory: string,
  scenario: Scenario,
  target: ModelTarget,
): Promise<{ record: RunRecord; world: World | null; close: () => Promise<void> }> {
  const record: RunRecord = {
    scenario: scenario.id,
    model: target.label,
    turns: [],
    replies: [],
    questions: [],
    memory: [],
    handoffs: [],
  };
  let world: World | null = null;
  let close = async () => {};
  try {
    world = await seedWorld(db);
    const seeded = world;
    const { organizationId } = seeded;
    const userId = seeded.users.priya.userId;
    const installationId = crypto.randomUUID();
    const repositories = createRepositories(db);
    const ownerSession = await repositories.forOwnerSession({
      userId,
      installationId,
      organizationId,
    });
    await ownerSession.devices.register({
      installationId,
      name: "Priya's laptop",
      platform: "win32",
    });
    const { result: agent } = await ownerSession.agents.saveAgent({
      name: "Scout",
      instructions: "",
      harness: target.harness,
      model: target.model,
      enabled: true,
      disabledApps: [],
      substrateGuide: true,
      maxConcurrentTurns: 3,
    });
    record.agentId = agent.id;
    const device = await repositories.forDeviceSession({ userId, organizationId, installationId });
    const agentActor = await userAgentActor(db, {
      organizationId,
      userId,
      userAgentId: agent.id,
    });
    record.agentActorId = agentActor.entityId;
    // The home device's local store: memory and handoffs live here, not on the server.
    const store = await AgentWorkStore.open(":memory:");
    close = async () => store.close();
    const { result: dm } = await seeded.owner.messaging.createConversation({
      kind: "agent_dm",
      agentIds: [agent.id],
    });
    const scenarioAgent: ScenarioAgent = {
      id: agent.id,
      actorId: agentActor.entityId,
      conversationId: dm.id,
      directory: await agentDirectory(directory, organizationId, agent.id),
      async remember(scope, text) {
        await store.memories.apply(
          organizationId,
          agent.id,
          [{ op: "add", scope, text }],
          { turnId: null, conversationId: null, threadId: null },
          Date.now(),
        );
      },
    };
    await scenario.setup?.(seeded, scenarioAgent);
    const appsOff = scenario.appsOff ?? [];
    if (appsOff.length)
      await db
        .update(organizationApps)
        .set({ enabled: false })
        .where(
          and(
            eq(organizationApps.organizationId, organizationId),
            inArray(organizationApps.appId, appsOff),
          ),
        );
    const enabledApps: AppId[] = (await seeded.owner.organizations.apps()).enabledApps;

    const reader: FileContentReader = {
      bytes: async (objectKey) => seeded.files.get(objectKey) ?? null,
      async preview(objectKey) {
        const bytes = seeded.files.get(objectKey);
        return bytes ? new Uint8Array(await sharp(bytes).webp().toBuffer()) : null;
      },
    };
    let calls: ToolCallRecord[] = [];
    /** What a step makes happen after the agent's first tool call. It runs once. */
    let midTurn: (() => Promise<void>) | null = null;
    const live = new Map<string, LocalToolTurn>();
    const localTools = createLocalTools(
      { organizationId, now: () => Date.now(), progressed() {}, store },
      { executor: { live } },
    );
    const record_ = async (
      tool: string,
      input: WorkspaceApiRequest["input"],
      work: () => Promise<WorkspaceApiResult>,
    ) => {
      const started = Date.now();
      const result = await work();
      const call: ToolCallRecord = {
        tool,
        input: tool === "upload_file" ? { ...input, data: "[file bytes omitted]" } : input,
        ok: result.success,
        bytes: JSON.stringify(result.success ? result.data : result.error).length,
        ms: Date.now() - started,
      };
      if (!result.success) {
        call.code = result.error.code;
        call.message = result.error.message;
      }
      calls.push(call);
      // The tool result waits for the change, so that the agent gets both before its next step.
      const arrive = midTurn;
      midTurn = null;
      if (arrive)
        try {
          await arrive();
        } catch (error) {
          record.error = `mid-turn change failed: ${error instanceof Error ? error.message : String(error)}`;
        }
      return result;
    };
    const workspace = (request: WorkspaceApiRequest) =>
      record_(request.tool, request.input, async () => {
        try {
          let content = reader;
          if (request.tool === "upload_file") {
            const input = mcpTools.upload_file.input.parse(request.input);
            await authorizeAgentFileUpload(
              db,
              { organizationId, userId, userAgentId: request.agentId, installationId },
              request.turn,
            );
            const bytes = Buffer.from(input.data, "base64");
            const id = crypto.randomUUID();
            const objectKey = `eval-upload/${id}`;
            seeded.files.set(objectKey, bytes);
            content = {
              ...reader,
              upload: {
                id,
                objectKey,
                filename: input.filename,
                contentType: input.contentType,
                size: bytes.length,
                sha256: createHash("sha256").update(bytes).digest("hex"),
              },
            };
          }
          const { result } = await executeUserAgentTool(
            db,
            { organizationId, userId, userAgentId: request.agentId, installationId },
            // SAFETY: the provider routes only server tools to this handler.
            request.tool as ServerToolName,
            request.input,
            request.turn,
            content,
          );
          if ("pending" in result)
            return {
              success: false,
              error: {
                code: "APPROVAL_PENDING",
                message: approvalPendingMessage,
                requestId: result.pending.requestId,
              },
            };
          // SAFETY: tool outputs are plain JSON objects.
          return { success: true, data: result.output as never };
        } catch (error) {
          return failure(error instanceof Error ? error : new Error(String(error)));
        }
      });
    const provider = agentToolProvider({
      workspace,
      local: (request) => record_(request.tool, request.input, () => localTools(request)),
    });
    const host = await createHarnessHost<TurnContext>({
      accountDirectory: directory,
      tools: provider,
    });
    close = async () => {
      await host.dispose();
      store.close();
    };
    await host.configure(
      harnessConfiguration({
        organizationId,
        agents: [{ ...agent, model: target.model }],
        enabledApps,
      }),
    );
    /** The prefix of a new native session. It carries the profile memory, as the host builds it. */
    const prefix = async () =>
      managedPrefix({
        agentName: agent.name,
        agentId: agent.id,
        organizationId,
        enabledApps,
        profileEntries: await store.memories.list(organizationId, agent.id, [{ kind: "profile" }]),
      });
    /** What the host keeps for each session: its epoch, its prefix and what memory it has read. */
    const natives = new Map<
      string,
      { epoch: number; epochTurns: number; prefix: string; memoryCursor: number | null }
    >();
    let lastSessionId: string | null = null;

    const sourceIds = (items: HostItem[]) =>
      items.flatMap((item) => {
        if (item.sourceRef.source === "owner_message") return [item.sourceRef.messageId];
        if (item.sourceRef.source === "thread_context") return item.sourceRef.messageIds;
        return [];
      });

    async function input(hostTurn: HostTurn) {
      const { session, turn } = hostTurn;
      const batch = hostTurn.items.filter((item) => !item.steered && item.status === "submitted");
      const ids = sourceIds(batch);
      const sources = await device.agentWork.loadSources(ids);
      const messages = new Map<string, AgentSourceMessage>(
        sources.result.messages.map((message) => [message.id, message]),
      );
      const items: EnvelopeItem[] = sortItems(batch).flatMap((item) => {
        const rendered = envelopeItem(item, { sessionKind: session.kind, messages });
        return rendered ? [rendered] : [];
      });
      if (session.kind === "thread" && !turn.handoff && session.origin?.threadId) {
        const { conversationId, threadId } = session.origin;
        const page = await seeded.owner.messaging.listMessages(conversationId, threadId);
        const missing = [...new Set([threadId, ...page.map((message) => message.id)])].filter(
          (id) => !messages.has(id),
        );
        const snapshot = await device.agentWork.loadSources(missing);
        items.unshift(...snapshot.result.messages.map(threadContextItem));
      }
      return { items, batch };
    }

    /**
     * Makes a change while the turn runs, then steers the input it produced into the turn: the
     * server chooses the items, and each one reaches the harness as its own small envelope.
     */
    async function arrive(
      hostTurn: HostTurn,
      turnRecord: TurnRecord,
      harnessCanSteer: boolean,
      change: Change,
    ) {
      const { turn, session } = hostTurn;
      await change(seeded, scenarioAgent);
      // Passive thread context becomes available half a second after its message.
      await sleep(800);
      const { result } = await device.host.steer(turn.id, {
        attempt: turn.attempt,
        harnessCanSteer,
        awaitingRequestIds: [],
      });
      const sources = await device.agentWork.loadSources(sourceIds(result.items));
      const messages = new Map<string, AgentSourceMessage>(
        sources.result.messages.map((message) => [message.id, message]),
      );
      for (const item of result.items) {
        const rendered = envelopeItems(item, { sessionKind: session.kind, messages });
        const receipt = (outcome: "delivered" | "inaccessible") =>
          device.host.receipt({
            turnId: turn.id,
            attempt: turn.attempt,
            receipt: { kind: "item", id: item.id, result: outcome },
          });
        if (!rendered.length) {
          await receipt("inaccessible");
          continue;
        }
        const text = renderEnvelope({
          time: new Date().toISOString(),
          local: localTime(Date.now()),
          session: session.kind,
          kind: turn.kind,
          attempt: turn.attempt,
          changes: [],
          items: rendered,
          resume: null,
        });
        await host.execute({
          type: "steer",
          organizationId,
          sessionId: session.id,
          turnId: turn.id,
          inputId: item.id,
          text,
        });
        turnRecord.steeredEnvelopes?.push(text);
        await receipt("delivered");
        turnRecord.steered?.push(item.id);
      }
    }

    async function runTurn(
      hostTurn: HostTurn,
      around: { beforeInput?: Change; during?: Change } = {},
    ): Promise<TurnRecord> {
      const { turn, session } = hostTurn;
      lastSessionId = session.id;
      await around.beforeInput?.(seeded, scenarioAgent);
      const loaded = await input(hostTurn);
      const native = natives.get(session.id) ?? {
        epoch: 0,
        epochTurns: 0,
        prefix: await prefix(),
        memoryCursor: null,
      };
      natives.set(session.id, native);
      const memoryAt = Date.now();
      // The first turn of a later epoch reads the handoff that the previous epoch saved.
      const handoff =
        native.epoch > 0 && native.epochTurns === 0
          ? await store.handoffs.get(organizationId, session.id, native.epoch - 1)
          : undefined;
      const memory = await memoryChanges(
        { organizationId, now: () => memoryAt, store },
        { userAgentId: agent.id, memoryCursor: native.memoryCursor, prefix: native.prefix },
      );
      const envelope = renderEnvelope({
        time: new Date().toISOString(),
        local: localTime(Date.now()),
        session: session.kind,
        kind: turn.kind,
        attempt: turn.attempt,
        changes: [...(handoff ? [handoffChange(handoff)] : []), ...(memory ? [memory] : [])],
        items: loaded.items,
        resume: null,
      });
      await device.host.start(turn.id, { attempt: turn.attempt, droppedItemIds: [] });
      calls = [];
      const turnRecord: TurnRecord = {
        envelope,
        status: "failed",
        ms: 0,
        calls,
        nativeItems: [],
        nativeFailed: [],
        nativeUpdates: [],
        steered: [],
        steeredEnvelopes: [],
        permissionPrompts: [],
        text: "",
      };
      const started = Date.now();
      const titles = new Map<string, string>();
      const done = Promise.withResolvers<Completed>();
      let settle = done.resolve;
      const unsubscribe = host.subscribe((event) => {
        if (event.sessionId !== session.id) return;
        switch (event.type) {
          case "text":
            turnRecord.text += `${event.text}\n`;
            return;
          case "item.started":
            turnRecord.nativeItems.push({ type: event.itemType, title: event.title });
            titles.set(event.itemId, event.title);
            return;
          case "item.completed":
            if (event.status === "failed")
              turnRecord.nativeFailed.push(titles.get(event.itemId) ?? event.itemId);
            return;
          case "item.updated":
            turnRecord.nativeUpdates?.push({
              itemId: event.itemId,
              title: event.title,
              itemType: event.itemType,
              status: event.status,
              summary: event.summary?.slice(0, 12_000),
            });
            return;
          case "request.opened": {
            const data = acpRequestData.parse(event.data);
            const options = data.options ?? [];
            const allow =
              options.find((option) => option.kind === "allow_once") ??
              options.find((option) => option.kind?.startsWith("allow_"));
            turnRecord.permissionPrompts.push(
              data.title ?? data.toolCall?.title ?? data.subject?.toolCall?.title ?? event.kind,
            );
            void host
              .execute({
                type: "respond",
                organizationId,
                sessionId: session.id,
                requestId: event.requestId,
                response:
                  event.kind === "permission" ? (allow?.optionId ?? null) : { action: "decline" },
              })
              .catch(() => {});
            return;
          }
          case "turn.completed":
            settle(event.result);
            return;
          case "session.closed":
            settle({ status: "failed", error: `session closed: ${event.reason}` });
            return;
          case "compaction":
          case "error":
          case "notice":
          case "input.consumed":
          case "plan.updated":
          case "request.closed":
          case "turn.started":
          case "usage.updated":
        }
      });
      try {
        const opened = await host.execute({
          type: "open",
          organizationId,
          sessionId: session.id,
          agentId: agent.id,
          folder: "main",
          epoch: native.epoch,
          prefix: native.prefix,
          mcpServers: [],
        });
        const place = session.destination ?? session.origin;
        live.set(turn.id, {
          turnId: turn.id,
          attempt: turn.attempt,
          released: false,
          sessionId: session.id,
          userAgentId: agent.id,
          session,
          kind: turn.kind,
          epoch: native.epoch,
          conversationId: place?.conversationId ?? null,
          threadId: place?.threadId ?? null,
          reflection: null,
        });
        const { during } = around;
        midTurn = during
          ? () => arrive(hostTurn, turnRecord, opened.capabilities.steer, during)
          : null;
        const prompt = (text: string) =>
          host.execute({
            type: "turn",
            organizationId,
            sessionId: session.id,
            turnId: turn.id,
            generation: turn.generation,
            mode: turn.kind,
            input: { inputIds: loaded.batch.map((item) => item.id), text },
            context: { turnId: turn.id, attempt: turn.attempt },
          });
        await prompt(envelope);
        native.memoryCursor = memoryAt;
        native.epochTurns++;
        const timeout = setTimeout(() => {
          void host
            .execute({ type: "interrupt", organizationId, sessionId: session.id, turnId: turn.id })
            .catch(() => {});
        }, turnTimeoutMs);
        let result = await done.promise;
        const published = calls.some(
          (call) => (call.tool === "reply" && call.ok) || call.code === "APPROVAL_PENDING",
        );
        const ownerTurn =
          turn.kind === "interactive" &&
          loaded.batch.some((item) => item.source === "owner_message");
        const unsent = result.status === "completed" && !published && !!turnRecord.text.trim();
        if (ownerTurn && unsent) {
          turnRecord.nudged = true;
          const again = Promise.withResolvers<Completed>();
          settle = again.resolve;
          await prompt(unsentAnswerNudge);
          result = await again.promise;
        }
        clearTimeout(timeout);
        turnRecord.status = result.status;
        turnRecord.error = result.error;
        turnRecord.usage = result.usage;
        turnRecord.consumedInputIds = result.consumedInputIds;
      } catch (error) {
        turnRecord.error = error instanceof Error ? error.message : String(error);
      } finally {
        unsubscribe();
        live.delete(turn.id);
        midTurn = null;
        turnRecord.ms = Date.now() - started;
      }
      if (turn.handoff && turnRecord.status === "completed") {
        // The epoch rotates after its handoff turn: the next turn opens a fresh native session.
        const saved = await store.handoffs.get(organizationId, session.id, native.epoch);
        if (saved)
          record.handoffs.push({
            objectives: saved.objectives,
            openWork: saved.openWork,
            references: saved.references,
          });
        await host
          .execute({ type: "close", organizationId, sessionId: session.id })
          .catch(() => {});
        natives.set(session.id, {
          epoch: native.epoch + 1,
          epochTurns: 0,
          prefix: await prefix(),
          memoryCursor: null,
        });
      }
      const asked = calls.some((call) => call.tool === "reply" && call.ok && call.input.ask);
      const proposed = calls.some((call) => call.code === "APPROVAL_PENDING");
      const replied = calls.some((call) => call.tool === "reply" && call.ok);
      let outcome: "asked" | "proposed" | "replied" | "silent" = "silent";
      if (asked) outcome = "asked";
      else if (proposed) outcome = "proposed";
      else if (replied) outcome = "replied";
      await device.host.finish(turn.id, {
        attempt: turn.attempt,
        status: turnRecord.status === "completed" ? "completed" : "failed",
        outcome,
        error: turnRecord.error?.slice(0, 2000) ?? null,
        attentionReason: null,
        interruption: null,
        // The harness acknowledged each steered input, so the run counts it as read.
        consumedItemIds: [...loaded.batch.map((item) => item.id), ...(turnRecord.steered ?? [])],
        stillQueuedItemIds: [],
        usage: null,
      });
      return turnRecord;
    }

    async function claim(attempts = 40) {
      for (let attempt = 0; attempt < attempts; attempt++) {
        const claimed = await device.host.claim({});
        const first = claimed.result.at(0);
        if (first) return first;
        await sleep(500);
      }
      return null;
    }

    /** Makes the agent's waiting items of a source due now, as the passing of time would. */
    async function due(source: "self_wake" | "subscription_event") {
      const rows = await db
        .update(agentWorkItems)
        .set({ availableAt: new Date(Date.now() - 1_000) })
        .where(
          and(
            eq(agentWorkItems.userAgentId, agent.id),
            eq(agentWorkItems.source, source),
            eq(agentWorkItems.status, "pending"),
          ),
        )
        .returning({ id: agentWorkItems.id });
      return rows.length ? rows : null;
    }

    const places: { conversationId: string; threadId: string | null }[] = [];
    const step = async (entry: Step) => {
      if (entry.type === "message") {
        const sent = await seeded.owner.messaging.sendMessage(dm.id, entry.text);
        for (const text of entry.also ?? []) await seeded.owner.messaging.sendMessage(dm.id, text);
        places.push({ conversationId: dm.id, threadId: null });
        return sent;
      }
      if (entry.type === "change") {
        await entry.run(seeded, scenarioAgent);
        return null;
      }
      if (entry.type === "wake") {
        const woken = await due("self_wake");
        if (!woken) record.error = "No wake was waiting when the wake step ran.";
        return woken;
      }
      if (entry.type === "event") {
        await entry.change(seeded, scenarioAgent);
        // A change that matches no subscription starts no turn.
        return due("subscription_event");
      }
      if (entry.type === "handoff") {
        if (!lastSessionId) return null;
        return device.host.submitEpoch({
          sessionId: lastSessionId,
          fromEpoch: natives.get(lastSessionId)?.epoch ?? 0,
          body: handoffInstruction,
        });
      }
      if (entry.type === "subscription-setup")
        return seeded.owner.agentWork.requestSubscriptionReview(agent.id);
      if (entry.type === "routine") {
        await seeded.owner.agentWork.createRoutine(agent.id, {
          name: "Eval routine",
          prompt: entry.prompt,
          cron: "* * * * *",
          timezone: "UTC",
          enabled: true,
          destination: { conversationId: dm.id, threadId: null },
        });
        await db
          .update(agentRoutines)
          .set({ nextFireAt: new Date(Date.now() - 1_000) })
          .where(eq(agentRoutines.userAgentId, agent.id));
        return fireRoutines(db);
      }
      if (entry.type === "mention") {
        const conversationId = seeded.conversations[entry.conversation]!;
        await seeded.owner.messaging.addAgent(conversationId, agent.id);
        const threadId = seeded.messages[entry.replyTo]!;
        places.push({ conversationId, threadId });
        return seeded.owner.messaging.sendMessage(
          conversationId,
          `@[agent:${agentActor.entityId}] ${entry.text}`,
          threadId,
        );
      }
      const conversations = [...new Set([dm.id, ...places.map((place) => place.conversationId)])];
      const requests = (
        await Promise.all(
          conversations.map((id) => seeded.owner.agentWork.listConversationRequests(id)),
        )
      ).flat();
      const open = requests.find((request) => request.status === "pending");
      if (!open) return null;
      if (entry.type === "answer")
        return seeded.owner.agentWork.respondToRequest(open.id, {
          type: "questions",
          answers: { answer: [entry.text] },
        });
      return entry.type === "approve"
        ? seeded.owner.agentWork.approveProposal(open.id)
        : seeded.owner.agentWork.declineProposal(open.id);
    };

    for (const entry of scenario.steps) {
      const acted = await step(entry);
      if (acted === null) continue;
      const hostTurn = await claim();
      if (!hostTurn) {
        record.error = `No turn was claimed for step ${entry.type}.`;
        break;
      }
      const around: { beforeInput?: Change; during?: Change } =
        entry.type === "message" || entry.type === "mention" ? entry : {};
      const turnRecord = await runTurn(hostTurn, around);
      record.turns.push(turnRecord);
      if (turnRecord.status !== "completed") {
        record.error = turnRecord.error ?? turnRecord.status;
        break;
      }
      if (!around.during) continue;
      // Input that could not join the live turn waits, and starts the session's next turn.
      const held = await claim(6);
      if (!held) continue;
      const followUp = await runTurn(held);
      record.turns.push(followUp);
      if (followUp.status !== "completed") {
        record.error = followUp.error ?? followUp.status;
        break;
      }
    }
    record.memory = await store.memories.list(organizationId, agent.id);

    const seen = new Set<string>();
    for (const place of [{ conversationId: dm.id, threadId: null }, ...places]) {
      const key = `${place.conversationId}:${place.threadId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const page = await seeded.owner.messaging.listMessages(
        place.conversationId,
        place.threadId ?? undefined,
      );
      for (const message of page)
        if (message.authorActorEntityId === agentActor.entityId)
          record.replies.push(await readable(seeded, message.body));
    }
    for (const turn of record.turns)
      for (const call of turn.calls) {
        if (call.tool !== "reply" || !call.ok) continue;
        const reply = mcpTools.reply.input.safeParse(call.input);
        if (reply.data?.ask) record.questions.push(reply.data.ask.question);
      }
  } catch (error) {
    record.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  }
  return {
    record,
    world,
    async close() {
      try {
        await close();
      } finally {
        if (world) await scenario.cleanup?.(world);
      }
    },
  };
}

async function readable(world: World, body: string) {
  const people = new Map(
    (["priya", "marcus", "dana", "tom"] as const).map((key) => [
      world.actors[key],
      world.users[key].name,
    ]),
  );
  let text = body;
  for (const [token, kind, id] of body.matchAll(/@\[(task|project|person):([0-9a-f-]{36})\]/g)) {
    const name = await mentionedName(
      world,
      people,
      kind === "task" || kind === "project" ? kind : "person",
      id!,
    );
    if (name) text = text.replaceAll(token, name);
  }
  return text;
}

async function mentionedName(
  world: World,
  people: Map<string, string>,
  kind: "task" | "project" | "person",
  id: string,
): Promise<string | undefined> {
  try {
    if (kind === "task") return (await world.owner.tasks.get(id)).title;
    if (kind === "project") return (await world.owner.projects.get(id)).name;
    return people.get(id);
  } catch {
    return undefined;
  }
}

export async function runDirectory(root: string, scenario: string, model: string) {
  const directory = join(root, `${scenario}-${model}-${crypto.randomUUID().slice(0, 6)}`);
  await mkdir(directory, { recursive: true });
  return directory;
}

import {
  availableLocalTools,
  commitEmptyReview,
  createLocalTools,
  createScopedMemory,
  handoffInstruction,
  memoryChanges,
  memoryQuery,
  outputView,
  ownerInputSources,
  reflectInput,
  toolOutputs,
  MemoryBudget,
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
import {
  AgentWorkStore,
  type HandoffInput,
  type NewTurnEvent,
} from "@substrate/client-storage/agent-work";
import {
  agentToolProvider,
  harnessConfiguration,
  managedPrefix,
  type ToolBinding,
} from "@substrate/contracts/agent-tools";
import type { WorkspaceApiRequest, WorkspaceApiResult } from "@substrate/contracts/agent-tools/mcp";
import { mcpTools, type ServerToolName } from "@substrate/contracts/agent-tools/tools";
import type {
  AgentSourceMessage,
  EnvelopeItem,
  MemoryEntry,
  SubscriptionView,
  TurnAttentionReason,
  TurnOutcome,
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
import {
  claimThreadReply,
  userAgentActor,
  fireReviews,
  fireRoutines,
  type Database,
} from "@substrate/database/trusted";
import { createHarnessHost } from "@substrate/harness-runtime";
import { agentDirectory } from "@substrate/harness-runtime/paths";

import { workflowApprovals } from "./approvals.ts";
import { collectReplyEvidence, publishedReplies } from "./attribution.ts";
import { diagnostic, transcriptWriter } from "./evidence.ts";
import { executionEvidence } from "./execution.ts";
import {
  assertHandoffsConsumed,
  claimAfterHandoffs,
  handoffDmRoot,
  type PendingHandoff,
} from "./handoffs.ts";
import { usageTotals } from "./report.ts";
import type { Around, Change, Scenario, ScenarioAgent, Step } from "./scenario.ts";
import { createTimeline } from "./timeline.ts";
import { recordTrialTool, type TrialToolTrace } from "./trial-tools.ts";
import { seedWorld, type World } from "./world/world.ts";
import { and, eq, inArray } from "drizzle-orm";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, relative } from "node:path";
import sharp from "sharp";

export interface ModelTarget {
  label: string;
  harness: HarnessKind;
  model: string;
}

interface ToolCallRecord {
  startedAtMs?: number;
  invocationIndex?: number;
  turnId?: string;
  sessionId?: string;
  tool: string;
  input: WorkspaceApiRequest["input"];
  ok: boolean;
  proposalId?: string;
  approved?: boolean;
  code?: string;
  message?: string;
  bytes: number;
  ms: number;
}

/** What the agent wrote on disk, outside Substrate memory. */
interface AgentFiles {
  /** Its instructions file without the managed block. */
  instructions: string;
  /** Skills it made itself, by path, with their text. */
  skills: Record<string, string>;
  /** Other files it left in its folder, by path. */
  other: string[];
  /** The harness's own memory files for this agent's folder, by name, with their text. */
  harnessMemory: Record<string, string>;
}

/** What the agent has become at one point of a run. */
export interface Snapshot {
  label: string;
  day: number;
  time: string;
  /** Turns finished when the snapshot was taken. */
  turns: number;
  memory: MemoryEntry[];
  subscriptions: SubscriptionView[];
  routines: { name: string; prompt: string; enabled: boolean }[];
  files: AgentFiles;
}

interface TurnRecord {
  agentId?: string;
  /** An intentional post-tool interruption, not an infrastructure failure. */
  fixtureInterrupted?: boolean;
  startedAtMs?: number;
  sessionId?: string;
  timeline?: import("./timeline.ts").TraceEvent[];
  turnId?: string;
  attempt?: number;
  epoch?: number;
  attention?: TurnAttentionReason;
  /** The step that started the turn: its id, or its type. */
  step?: string;
  /** Index of the initiating scenario step, including its automatic approval continuations. */
  stepIndex?: number;
  /** The working day of the run, from 1. */
  day?: number;
  session?: string;
  /** What the turn published with reply, in order. */
  replies?: string[];
  envelope: string;
  status: Completed["status"];
  error?: string;
  usage?: Usage;
  /** One entry per native invocation, including unanswered-request recovery. */
  attemptUsages?: (Usage | undefined)[];
  ms: number;
  calls: ToolCallRecord[];
  nativeItems: {
    itemId?: string;
    type: string;
    title: string;
    status?: string;
    startedAtMs?: number;
    invocationIndex?: number;
    turnId?: string;
    sessionId?: string;
  }[];
  nativeFailed: string[];
  /** Minimal result of the isolated fixture's opt-in native invocation matcher. */
  executionObserved?: boolean;
  /** Canonical native progress, retained to diagnose shell checks and failed edits. */
  nativeUpdates?: {
    itemId: string;
    title: string;
    itemType?: string;
    status?: string;
    summary?: string | null;
    startedAtMs?: number;
    invocationIndex?: number;
    turnId?: string;
    sessionId?: string;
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
  /** UTC fixture reference time, independent of the live admission clock. */
  fixtureAnchor?: string;
  recovery?: string;
  scenario: string;
  model: string;
  harness?: HarnessKind;
  modelId?: string;
  agentId?: string;
  agentActorId?: string;
  turns: TurnRecord[];
  replies: string[];
  questions: string[];
  /** The agent's memory on its home device when the run ended. */
  memory: MemoryEntry[];
  /** The handoffs the agent saved, in order. */
  handoffs: HandoffInput[];
  /** The agent at the end of each working day, and at the end of the run. */
  snapshots?: Snapshot[];
  /** The time of the run's clock when it ended. */
  endedAt?: string;
  error?: string;
}

const managedBlock = /<!-- BEGIN MANAGED INSTRUCTIONS[\s\S]*?<!-- END MANAGED INSTRUCTIONS -->/g;

async function walk(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
  const found = await Promise.all(
    entries.map((entry) => {
      const path = join(directory, entry.name);
      return entry.isDirectory() ? walk(path) : Promise.resolve([path]);
    }),
  );
  return found.flat();
}

/** Reads what the agent kept on disk: its own instructions, skills, files and harness memory. */
async function agentFiles(account: string, agentId: string): Promise<AgentFiles> {
  const files: AgentFiles = { instructions: "", skills: {}, other: [], harnessMemory: {} };
  const all = await walk(join(account, "orgs"));
  const folder = all
    .find((path) => path.includes(agentId) && !path.includes("_memory"))
    ?.split(agentId)
    .at(0);
  if (folder) {
    const root = join(folder, agentId);
    for (const path of all.filter((entry) => entry.startsWith(root))) {
      const name = relative(root, path).replaceAll("\\", "/");
      if (name === "CLAUDE.md" || name === "AGENTS.md") {
        files.instructions += (await readFile(path, "utf8")).replace(managedBlock, "").trim();
        continue;
      }
      if (name.startsWith(".substrate")) continue;
      if (/(^|\/)skills\//.test(name)) {
        const text = await readFile(path, "utf8");
        if (!/substrateManaged:\s*true/.test(text)) files.skills[name] = text.slice(0, 6000);
        continue;
      }
      files.other.push(name);
    }
  }
  const projects = join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "projects");
  for (const path of await walk(projects)) {
    if (!path.includes(agentId) || !/[\\/]memory[\\/]/.test(path)) continue;
    files.harnessMemory[relative(projects, path).replaceAll("\\", "/")] = (
      await readFile(path, "utf8")
    ).slice(0, 6000);
  }
  return files;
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
  if (process.env.EVALS_ISOLATED !== "1" || !existsSync("/.dockerenv"))
    throw new Error(
      "Evaluation workers require EVALS_ISOLATED=1 inside Docker. Use bun run evals guidance.",
    );
  const record: RunRecord = {
    scenario: scenario.id,
    model: target.label,
    harness: target.harness,
    modelId: target.model,
    turns: [],
    replies: [],
    questions: [],
    memory: [],
    handoffs: [],
  };
  let world: World | null = null;
  let close = async () => {};
  /**
   * The run's clock: the real one, moved ahead by whole days. The agent's turn times, its local
   * tools and its memory use it. The server keeps real time.
   */
  let ahead = 0;
  const now = () => Date.now() + ahead;
  /** When the clock moved, in real time, and how far ahead it has been since. */
  const moves: { from: number; ahead: number }[] = [];
  const moveTo = (date: Date) => {
    date.setHours(9, 0, 0, 0);
    ahead = date.getTime() - Date.now();
    moves.push({ from: Date.now(), ahead });
  };
  /**
   * Puts the server's real timestamps on the run's clock in what the agent reads. Without it an
   * event of "today" carries a date before the agent's day, and the agent reads it as old news.
   */
  const onClock = (text: string) =>
    moves.length
      ? text.replaceAll(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g, (stamp) => {
          const at = Date.parse(stamp);
          const move = moves.findLast((entry) => entry.from <= at) ?? moves[0]!;
          return new Date(at + move.ahead).toISOString();
        })
      : text;
  /** The reverse, for what the agent sends to the server: a time filter must match real rows. */
  const offClock = (text: string) =>
    ahead
      ? text.replaceAll(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g, (stamp) =>
          new Date(Date.parse(stamp) - ahead).toISOString(),
        )
      : text;
  if (scenario.startWeekday !== undefined) {
    const start = new Date();
    do start.setDate(start.getDate() + 1);
    while (start.getDay() !== scenario.startWeekday);
    moveTo(start);
  }
  let day = 1;
  try {
    world = await seedWorld(db);
    record.fixtureAnchor = world.now;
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
      instructions: scenario.instructions ?? "",
      harness: target.harness,
      model: target.model,
      enabled: true,
      disabledApps: [],
      substrateGuide: true,
      maxConcurrentTurns: 3,
    });
    const participants = new Map([[agent.id, agent]]);
    const peers: NonNullable<ScenarioAgent["peers"]> = {};
    for (const peer of scenario.peers ?? []) {
      const { result: saved } = await ownerSession.agents.saveAgent({
        name: peer.name,
        instructions: peer.instructions,
        harness: target.harness,
        model: target.model,
        enabled: true,
        disabledApps: [],
        substrateGuide: true,
        maxConcurrentTurns: 3,
      });
      participants.set(saved.id, saved);
      const actor = await userAgentActor(db, { organizationId, userId, userAgentId: saved.id });
      peers[peer.key] = { id: saved.id, actorId: actor.entityId };
    }
    record.agentId = agent.id;
    await ownerSession.agents.saveTriggers({
      agentId: agent.id,
      proactiveEnabled: scenario.settings?.proactiveEnabled ?? true,
    });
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
      peers,
      async remember(scope, text) {
        await store.memories.apply(
          organizationId,
          agent.id,
          [{ op: "add", scope, text }],
          { turnId: null, conversationId: null, threadId: null },
          now(),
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
    const traces = new Map<string, TrialToolTrace>();
    type EvalTurn = LocalToolTurn & { transcript(event: NewTurnEvent): void };
    const live = new Map<string, EvalTurn>();
    const localTools = createLocalTools(
      { organizationId, now, progressed() {}, store },
      { executor: { live } },
    );
    const record_ = (
      request: Pick<WorkspaceApiRequest, "input" | "turn"> & { tool: string },
      work: () => Promise<WorkspaceApiResult>,
    ) =>
      recordTrialTool(traces, request, work, (error) => {
        record.error = `mid-turn change failed: ${diagnostic(error)}`;
      });
    const workspace = async (request: WorkspaceApiRequest) => {
      const response = await record_(request, async () => {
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
            if (scenario.uploadFailure)
              return {
                success: false,
                error: { code: "UPLOAD_FAILED", message: scenario.uploadFailure },
              };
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
            JSON.parse(offClock(JSON.stringify(request.input))),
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
          return {
            success: true,
            data: JSON.parse(onClock(JSON.stringify(result.output))) as never,
          };
        } catch (error) {
          return failure(error instanceof Error ? error : new Error(String(error)));
        }
      });
      const outputs = toolOutputs(request, response);
      const active = live.get(request.turn.turnId);
      if (outputs.length && active && active.attempt === request.turn.attempt) {
        const createdAt = new Date(now()).toISOString();
        for (const output of outputs)
          active.transcript({ kind: "output", data: outputView(output, createdAt) });
      }
      return response;
    };
    const provider = agentToolProvider({
      workspace,
      local: (request) => record_(request, () => localTools(request)),
    });
    const executions = executionEvidence();
    const host = await createHarnessHost<ToolBinding>({
      accountDirectory: directory,
      tools: provider,
      executionProbe: scenario.execution && {
        command: scenario.execution,
        cwd: scenarioAgent.directory,
        observe: executions.observe,
      },
    });
    close = async () => {
      await host.dispose();
      store.close();
    };
    await host.configure(
      harnessConfiguration({
        organizationId,
        agents: [...participants.values()].map((entry) => ({ ...entry, model: target.model })),
        enabledApps,
      }),
    );
    /** The prefix of a new native session. It carries the profile memory, as the host builds it. */
    const prefix = async (participant = agent) =>
      managedPrefix({
        agentName: participant.name,
        agentId: participant.id,
        organizationId,
        enabledApps,
        profileEntries: await store.memories.list(organizationId, participant.id, [
          { kind: "profile" },
        ]),
      });
    /** What the host keeps for each session: its epoch, its prefix and what memory it has read. */
    const natives = new Map<
      string,
      { epoch: number; epochTurns: number; prefix: string; memoryCursor: number | null }
    >();
    let lastSession: HostTurn["session"] | undefined;
    let handoffDmThreadId: string | undefined;

    // Match the host's recovery evidence. Do not give the trial a solution-bearing checkpoint
    // that production cannot provide.
    async function recoveryNote(turnId: string, previousAttempt: number) {
      const events = await store.events.ofKinds(organizationId, turnId, [
        "tool_started",
        "tool_completed",
        "output",
      ]);
      const titles = new Map<string, string>();
      const open = new Set<string>();
      const completedTools: string[] = [];
      const outputs: string[] = [];
      for (const event of events) {
        if (event.kind === "tool_started" && event.itemId) {
          titles.set(event.itemId, event.data.title);
          open.add(event.itemId);
        }
        if (event.kind === "tool_completed" && event.itemId) {
          completedTools.push(titles.get(event.itemId) ?? event.itemId);
          open.delete(event.itemId);
        }
        if (event.kind === "output") outputs.push(`${event.data.kind} ${event.data.id}`);
      }
      return {
        turnId,
        previousAttempt,
        completedTools,
        unfinishedTools: [...open].map((id) => titles.get(id) ?? id),
        outputs,
      };
    }

    const sourceIds = (items: HostItem[]) =>
      items.flatMap((item) => {
        if (item.sourceRef.source === "owner_message" || item.sourceRef.source === "agent_message")
          return [item.sourceRef.messageId];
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
      const items: EnvelopeItem[] = [];
      for (const item of sortItems(batch)) {
        const rendered = envelopeItem(item, { sessionKind: session.kind, messages });
        if (!rendered) continue;
        items.push(rendered);
      }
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

    // Each Docker trial owns its database. Resolve queued replies before injecting a
    // new event so a prior message cannot receive the new event's routing decision.
    async function routeReplies(target?: string) {
      const now = new Date(Date.now() + 30_000);
      const seen = new Set<string>();
      for (;;) {
        const decision = await claimThreadReply(db, now);
        if (!decision) return;
        if (seen.has(decision.messageId)) throw new Error("Thread routing did not advance");
        seen.add(decision.messageId);
        const index = target ? decision.candidateIds.indexOf(target) : -1;
        await decision.complete(index >= 0 ? index : "none");
      }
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
      const participant = participants.get(turn.userAgentId)!;
      await change(seeded, scenarioAgent);
      if (session.kind === "thread" && scenario.peers?.length) await routeReplies();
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
        const budget = new MemoryBudget(natives.get(session.id)?.prefix ?? "");
        const scopedMemory = createScopedMemory(
          { organizationId, now, store },
          participant.id,
          budget,
        );
        const enriched: EnvelopeItem[] = [];
        for (const entry of rendered)
          enriched.push(session.kind === "memory" ? entry : await scopedMemory(item, entry));
        const text = renderEnvelope({
          time: new Date(now()).toISOString(),
          local: localTime(now()),
          session: session.kind,
          kind: turn.kind,
          attempt: turn.attempt,
          changes: budget.notice() ? [budget.notice()] : [],
          items: enriched,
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
        const localTurn = live.get(turn.id);
        if (localTurn)
          for (const [id, sources] of ownerInputSources(text, turn.id, session.kind === "dm"))
            localTurn.ownerInputSources.set(id, sources);
        turnRecord.steeredEnvelopes?.push(text);
        await receipt("delivered");
        turnRecord.steered?.push(item.id);
      }
    }

    async function runTurn(hostTurn: HostTurn, around: Around = {}): Promise<TurnRecord> {
      const { turn, session } = hostTurn;
      const agent = participants.get(turn.userAgentId);
      if (!agent) throw new Error(`Trial has no runtime for agent ${turn.userAgentId}`);
      lastSession = session;
      await around.beforeInput?.(seeded, scenarioAgent);
      const loaded = await input(hostTurn);
      // A memory review runs in the keeper folder, in a fresh native session with no prefix, and
      // reads the transcript since the last review instead of its item.
      const keeper = session.kind === "memory";
      const reflection = keeper
        ? await reflectInput({ organizationId, now, store }, hostTurn, agent.instructions)
        : null;
      if (reflection) for (const item of loaded.items) item.body = reflection.text;
      const review = reflection
        ? {
            through: reflection.through,
            entries: reflection.entries,
            sources: reflection.sources,
            private: reflection.private,
            committed: false,
          }
        : null;
      const earlier = natives.get(session.id);
      const native =
        keeper || !earlier
          ? {
              epoch: keeper && earlier ? earlier.epoch + 1 : 0,
              epochTurns: 0,
              prefix: keeper ? "" : await prefix(agent),
              memoryCursor: null,
            }
          : earlier;
      natives.set(session.id, native);
      const memoryAt = now();
      // The first turn of a later epoch reads the handoff that the previous epoch saved.
      const handoff =
        native.epoch > 0 && native.epochTurns === 0
          ? await store.handoffs.get(organizationId, session.id, native.epoch - 1)
          : undefined;
      const budget = keeper ? undefined : new MemoryBudget(native.prefix);
      const memory = keeper
        ? null
        : await memoryChanges(
            { organizationId, now: () => memoryAt, store },
            { userAgentId: agent.id, memoryCursor: native.memoryCursor, prefix: native.prefix },
            undefined,
            budget,
            memoryQuery(loaded.items),
          );
      if (!keeper) {
        const scopedMemory = createScopedMemory({ organizationId, now, store }, agent.id, budget);
        const sources = new Map(loaded.batch.map((item) => [item.id, item]));
        for (let index = 0; index < loaded.items.length; index++) {
          const item = loaded.items[index]!;
          const source = sources.get(item.id);
          if (source) loaded.items[index] = await scopedMemory(source, item);
        }
        for (const item of loaded.items) item.body = onClock(item.body);
      }
      const resume = turn.attempt > 1 ? await recoveryNote(turn.id, turn.attempt - 1) : null;
      const envelope = renderEnvelope({
        time: new Date(memoryAt).toISOString(),
        local: localTime(memoryAt),
        session: session.kind,
        kind: turn.kind,
        attempt: turn.attempt,
        ...(turn.handoff && { handoff: true }),
        changes: [
          ...(handoff ? [handoffChange(handoff)] : []),
          ...(memory ? [memory] : []),
          ...(budget?.notice() ? [budget.notice()] : []),
        ],
        items: loaded.items,
        resume,
      });
      await device.host.start(turn.id, { attempt: turn.attempt, droppedItemIds: [] });
      // The local transcript: what the next memory review reads of this turn.
      const attempt = { turnId: turn.id, attempt: turn.attempt };
      await store.turnRuns.begin(
        organizationId,
        {
          ...attempt,
          sessionId: session.id,
          userAgentId: agent.id,
          epoch: native.epoch,
          envelope,
          prefixHash: "",
          memoryCursor: native.memoryCursor,
        },
        now(),
      );
      const writer = transcriptWriter<NewTurnEvent>(async (event) => {
        await store.events.append(organizationId, attempt, [event], now());
      });
      const transcript = (event: NewTurnEvent) => writer.append(event);
      const calls: ToolCallRecord[] = [];
      const turnRecord: TurnRecord = {
        agentId: agent.id,
        turnId: turn.id,
        sessionId: session.id,
        attempt: turn.attempt,
        epoch: native.epoch,
        day,
        session: session.kind,
        envelope,
        status: "failed",
        attemptUsages: [undefined],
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
      const flushTranscript = async () => {
        try {
          await writer.flush();
        } catch (error) {
          turnRecord.status = "failed";
          turnRecord.error = diagnostic(error);
          turnRecord.replies = publishedReplies(calls);
          // The caller cannot retain a turn that throws before returning.
          record.turns.push(turnRecord);
          throw new Error(`Transcript collection failed for turn ${turn.id}`, { cause: error });
        }
      };
      const started = Date.now();
      turnRecord.startedAtMs = started;
      const trace: NonNullable<ReturnType<typeof traces.get>> = {
        record: turnRecord,
        invocationIndex: 0,
      };
      traces.set(turn.id, trace);
      let invocationIndex = 0;
      const timeline = createTimeline(turnRecord);
      const titles = new Map<string, string>();
      const done = Promise.withResolvers<Completed>();
      let settle = done.resolve;
      let timeout: ReturnType<typeof setTimeout> | undefined;
      const unsubscribe = host.subscribe((event) => {
        if (event.sessionId !== session.id) return;
        timeline.event(event.type, {
          invocationIndex,
          itemId: "itemId" in event ? event.itemId : undefined,
          requestId: "requestId" in event ? event.requestId : undefined,
        });
        switch (event.type) {
          case "text":
            turnRecord.text += `${event.text}\n`;
            transcript({ kind: "text", data: { text: event.text } });
            return;
          case "item.started":
            turnRecord.nativeItems.push({
              itemId: event.itemId,
              type: event.itemType,
              title: event.title,
              startedAtMs: Date.now(),
              invocationIndex,
              turnId: turn.id,
              sessionId: session.id,
            });
            titles.set(event.itemId, event.title);
            transcript({
              kind: "tool_started",
              itemId: event.itemId,
              data: { itemType: event.itemType, title: event.title },
            });
            return;
          case "item.completed":
            {
              const item = turnRecord.nativeItems.findLast(
                (entry) => entry.itemId === event.itemId,
              );
              if (item) item.status = event.status;
              const update = turnRecord.nativeUpdates?.findLast(
                (entry) => entry.itemId === event.itemId,
              );
              if (update) update.status = event.status;
            }
            if (event.status === "failed")
              turnRecord.nativeFailed.push(titles.get(event.itemId) ?? event.itemId);
            transcript({
              kind: "tool_completed",
              itemId: event.itemId,
              data: { status: event.status },
            });
            return;
          case "item.updated":
            turnRecord.nativeUpdates?.push({
              itemId: event.itemId,
              title: event.title,
              itemType: event.itemType,
              status: event.status,
              summary: event.summary?.slice(0, 12_000),
              startedAtMs: Date.now(),
              invocationIndex,
              turnId: turn.id,
              sessionId: session.id,
            });
            return;
          case "request.opened": {
            const { payload } = event;
            const allow =
              event.kind === "permission" && payload.type === "approval"
                ? payload.options.find((option) => option.style === "approve")
                : undefined;
            turnRecord.permissionPrompts.push(
              payload.type === "unsupported" ? event.kind : payload.title,
            );
            void host
              .execute({
                type: "respond",
                organizationId,
                sessionId: session.id,
                requestId: event.requestId,
                response: allow ? { type: "approval", optionId: allow.id } : null,
              })
              .catch(() => {});
            return;
          }
          case "turn.completed":
            turnRecord.attemptUsages![invocationIndex] = event.result.usage;
            settle(event.result);
            return;
          case "session.closed":
            settle({ status: "failed", error: `session closed: ${event.reason}` });
            break;
          case "compaction":
          case "error":
          case "notice":
          case "input.consumed":
          case "plan.updated":
          case "request.closed":
          case "turn.started":
          case "usage.updated":
          case "quota.updated":
        }
      });
      try {
        const opened = await host.execute({
          type: "open",
          organizationId,
          sessionId: session.id,
          agentId: agent.id,
          folder: keeper ? { keeper: true } : "main",
          epoch: native.epoch,
          prefix: native.prefix,
          mcpServers: scenarioAgent.servers ?? [],
        });
        const place = session.destination ?? session.origin;
        const localTurn: EvalTurn = {
          transcript,
          turnId: turn.id,
          attempt: turn.attempt,
          released: false,
          sessionId: session.id,
          userAgentId: agent.id,
          session,
          kind: turn.kind,
          handoff: turn.handoff,
          epoch: native.epoch,
          conversationId: place?.conversationId ?? null,
          threadId: place?.threadId ?? null,
          reflection: review,
          ownerInputSources: ownerInputSources(envelope, turn.id, session.kind === "dm"),
          items: loaded.batch,
        };
        live.set(turn.id, localTurn);
        if (scenario.execution) executions.begin(turn, turnRecord);
        let changed = false;
        trace.afterCall = async (call) => {
          if (!changed) {
            changed = true;
            if (around.overlap) {
              await seeded.owner.messaging.sendMessage(dm.id, around.overlap.text);
              const other = await claim();
              if (!other) throw new Error("No overlapping owner turn was claimed");
              const overlapping = await runTurn(other);
              overlapping.step = "overlap";
              record.turns.push(overlapping);
            }
            if (around.during)
              await arrive(hostTurn, turnRecord, opened.capabilities.steer, around.during);
          }
          if (call.ok && call.tool === around.interruptAfter && !turnRecord.fixtureInterrupted) {
            turnRecord.fixtureInterrupted = true;
            turnRecord.attention = "unfinished_tool";
            interrupted = hostTurn;
            await host.execute({
              type: "interrupt",
              organizationId,
              sessionId: session.id,
              turnId: turn.id,
            });
            settle({ status: "failed", error: `Fixture: interrupted after ${call.tool}` });
          }
        };
        const prompt = (text: string) =>
          host.execute({
            type: "turn",
            organizationId,
            sessionId: session.id,
            turnId: turn.id,
            generation: turn.generation,
            mode: turn.kind,
            input: { inputIds: loaded.batch.map((item) => item.id), text },
            context: {
              turnId: turn.id,
              attempt: turn.attempt,
              localTools: availableLocalTools(localTurn),
            },
          });
        await prompt(envelope);
        native.memoryCursor = memoryAt;
        native.epochTurns++;
        const interrupt = () => {
          void host
            .execute({ type: "interrupt", organizationId, sessionId: session.id, turnId: turn.id })
            .catch(() => {});
          settle({ status: "failed", error: "Turn deadline exceeded" });
        };
        timeout = setTimeout(interrupt, turnTimeoutMs);
        if (scenarioAgent.stalled) void scenarioAgent.stalled.then(interrupt);
        let result = await done.promise;
        const published = () =>
          calls.some(
            (call) =>
              (call.tool === "reply" && call.ok && !call.input.to && !call.input.topLevel) ||
              call.code === "APPROVAL_PENDING",
          );
        const ownerTurn =
          turn.kind === "interactive" &&
          !turn.handoff &&
          loaded.batch.some((item) => item.source === "owner_message");
        const unsent =
          result.status === "completed" && !published() && !turnRecord.fixtureInterrupted;
        if (ownerTurn && unsent) {
          turnRecord.nudged = true;
          const again = Promise.withResolvers<Completed>();
          settle = again.resolve;
          invocationIndex = 1;
          trace.invocationIndex = invocationIndex;
          turnRecord.attemptUsages!.push(undefined);
          await prompt(unsentAnswerNudge);
          result = await again.promise;
          if (!published()) {
            result = {
              status: "failed",
              error: result.error ?? "Owner request unanswered after recovery",
            };
          }
        }
        if (review && result.status === "completed")
          await commitEmptyReview({ organizationId, now, store }, localTurn);
        turnRecord.status = result.status;
        turnRecord.error = result.error;
        const failedWork = result.status === "failed" && !keeper && !turn.handoff;
        if (failedWork && !turnRecord.fixtureInterrupted)
          turnRecord.attention = result.stopReason === "refusal" ? "refused" : "failed";
        const attempts = turnRecord.attemptUsages!;
        const totals = usageTotals(attempts);
        turnRecord.usage = {};
        if (totals.inputTokens !== null) turnRecord.usage.inputTokens = totals.inputTokens;
        if (totals.outputTokens !== null) turnRecord.usage.outputTokens = totals.outputTokens;
        for (const key of [
          "cachedInputTokens",
          "cachedWriteTokens",
          "reasoningTokens",
          "totalTokens",
        ] as const)
          if (attempts.every((usage) => usage?.[key] !== undefined))
            turnRecord.usage[key] = attempts.reduce((sum, usage) => sum + usage![key]!, 0);
        if (result.usage?.contextUsed !== undefined)
          turnRecord.usage.contextUsed = result.usage.contextUsed;
        if (result.usage?.contextWindow !== undefined)
          turnRecord.usage.contextWindow = result.usage.contextWindow;
        if (result.usage?.model !== undefined) turnRecord.usage.model = result.usage.model;
        const modelUsage = attempts.flatMap((usage) => usage?.modelUsage ?? []);
        if (modelUsage.length) turnRecord.usage.modelUsage = modelUsage;
        turnRecord.consumedInputIds = result.consumedInputIds;
      } catch (error) {
        turnRecord.error = error instanceof Error ? error.message : String(error);
        if (!keeper && !turn.handoff) turnRecord.attention = "failed";
      } finally {
        turnRecord.attemptUsages ??= [undefined];
        clearTimeout(timeout);
        unsubscribe();
        traces.delete(turn.id);
        live.delete(turn.id);
        executions.end(turn.id);
        turnRecord.ms = Date.now() - started;
      }
      await flushTranscript();
      if (review) {
        if (turnRecord.status === "completed" && !review.committed) {
          turnRecord.status = "failed";
          turnRecord.error = "Memory review ended without a successful update_memory call.";
        }
        if (review.committed) {
          // Reopening a committed review must take the host's no-model recovery path.
          const replay = await reflectInput(
            { organizationId, now, store },
            hostTurn,
            agent.instructions,
          );
          const cursor = await store.memoryReflections.get(organizationId, agent.id);
          if (
            !replay.committed ||
            replay.through !== review.through ||
            cursor?.through !== review.through
          )
            throw new Error("Memory review did not persist its receipt and transcript cursor.");
        }
        await host
          .execute({ type: "close", organizationId, sessionId: session.id })
          .catch(() => {});
      }
      turnRecord.replies = publishedReplies(calls);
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
          prefix: await prefix(agent),
          memoryCursor: null,
        });
      }
      const asked = calls.some((call) => call.tool === "reply" && call.ok && call.input.ask);
      const proposed = calls.some((call) => call.code === "APPROVAL_PENDING");
      const replied = calls.some((call) => call.tool === "reply" && call.ok);
      let outcome: TurnOutcome = "silent";
      if (asked) outcome = "asked";
      else if (proposed) outcome = "proposed";
      else if (replied) outcome = "replied";
      transcript({
        kind: "turn_finished",
        data: { status: turnRecord.status === "completed" ? "completed" : "failed", outcome },
      });
      await flushTranscript();
      const status = turnRecord.status === "completed" ? "completed" : "failed";
      const finished = await device.host.finish(turn.id, {
        attempt: turn.attempt,
        status: turnRecord.attention ? "needs_attention" : status,
        outcome: turnRecord.attention ? null : outcome,
        error: turnRecord.error?.slice(0, 2000) ?? null,
        attentionReason: turnRecord.fixtureInterrupted
          ? "unfinished_tool"
          : (turnRecord.attention ?? null),
        interruption: null,
        // The harness acknowledged each steered input, so the run counts it as read.
        consumedItemIds: [...loaded.batch.map((item) => item.id), ...(turnRecord.steered ?? [])],
        stillQueuedItemIds: [],
        usage: null,
      });
      if (finished.result.status === "needs_attention")
        turnRecord.attention ??= finished.result.uncertain.length ? "uncertain_input" : "failed";
      else if (turnRecord.attention) throw new Error("Server did not retain the attention item");
      return turnRecord;
    }

    // One claim can lease a turn in each of several sessions, such as a weekly review and a memory
    // review. The turns run one at a time, so the others wait here.
    const leased: HostTurn[] = [];
    const pendingHandoffs = new Map<string, PendingHandoff>();
    async function claim(
      attempts = 40,
      proposals?: Set<string | undefined>,
      sessionId?: string,
    ): Promise<HostTurn | null> {
      for (let attempt = 0; attempt < attempts; attempt++) {
        if (!leased.length || proposals || sessionId)
          leased.push(...(await device.host.claim({})).result);
        let index = 0;
        if (proposals)
          index = leased.findIndex((candidate) =>
            candidate.items.some(
              ({ sourceRef }) =>
                sourceRef.source === "approval_result" && proposals.has(sourceRef.requestId),
            ),
          );
        else if (sessionId)
          index = leased.findIndex((candidate) => candidate.session.id === sessionId);
        const first = index < 0 ? undefined : leased.splice(index, 1)[0];
        if (first)
          return claimAfterHandoffs(first, pendingHandoffs, record, runTurn, (sessionId) =>
            claim(40, undefined, sessionId),
          );
        await sleep(500);
      }
      return null;
    }

    /** Makes the agent's waiting items of a source due now, as the passing of time would. */
    async function due(source: "self_wake" | "subscription_event" | "record_event") {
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

    const snapshots: Snapshot[] = [];
    record.snapshots = snapshots;
    async function snapshot(label: string) {
      snapshots.push({
        label,
        day,
        time: new Date(now()).toISOString(),
        turns: record.turns.length,
        memory: await store.memories.list(organizationId, agent.id, undefined, now()),
        subscriptions: await seeded.owner.agentWork.listSubscriptions(agent.id),
        routines: (await seeded.owner.agentWork.listRoutines(agent.id)).map((routine) => ({
          name: routine.name,
          prompt: routine.prompt,
          enabled: routine.enabled,
        })),
        files: await agentFiles(directory, agent.id),
      });
    }

    const places: { conversationId: string; threadId: string | null }[] = [];
    let interrupted: HostTurn | undefined;
    async function approve(call: ToolCallRecord) {
      if (!call.proposalId) throw new Error("Missing proposal receipt");
      const { result } = await seeded.owner.agentWork.approveProposal(call.proposalId);
      call.approved = result.outcome.status === "executed";
      if (call.approved && call.tool === "reply") {
        const original = record.turns.find((turn) => turn.calls.includes(call));
        if (original) original.replies = publishedReplies(original.calls);
      }
      return result;
    }
    const step = async (entry: Step, stepIndex: number) => {
      if (entry.type === "settings") {
        await ownerSession.agents.saveTriggers({
          agentId: agent.id,
          proactiveEnabled: entry.settings.proactiveEnabled ?? true,
        });
        return null;
      }
      if (entry.type === "drain") {
        let injected = false;
        for (let index = 0; index < entry.limit; index++) {
          const next = await claim(6);
          if (!next) return null;
          const selected =
            !injected && (!entry.peer || next.turn.userAgentId === peers[entry.peer]?.id);
          if (selected) injected = true;
          const result = await runTurn(next, selected ? entry : {});
          result.step = entry.id ?? "drain";
          result.stepIndex = stepIndex;
          record.turns.push(result);
          if (result.attention) throw new Error(result.error ?? result.attention);
        }
        if (await claim(1))
          throw new Error(`Conversation exceeded ${entry.limit} continuation turns`);
        return null;
      }
      if (entry.type === "assignment") {
        await seeded.owner.tasks.update(seeded.tasks[entry.task]!, {
          assigneeActorEntityId: agentActor.entityId,
        });
        return due("record_event");
      }
      if (entry.type === "interrupt") {
        await seeded.owner.messaging.sendMessage(dm.id, entry.text);
        const claimed = await claim();
        if (!claimed) throw new Error("No turn to interrupt");
        interrupted = claimed;
        const { id, attempt } = claimed.turn;
        await device.host.start(id, { attempt, droppedItemIds: [] });
        const { result } = await device.host.finish(id, {
          attempt,
          status: "needs_attention",
          attentionReason: "unfinished_tool",
          outcome: null,
          error: "Fixture: host interrupted before delivery",
          interruption: null,
          consumedItemIds: [],
          stillQueuedItemIds: [],
          usage: null,
        });
        if (result.status !== "needs_attention")
          throw new Error(`Unexpected status: ${result.status}`);
        return null;
      }
      if (entry.type === "recover") {
        if (!interrupted) throw new Error("No interrupted turn");
        const { turn, session } = interrupted;
        const { result } = await seeded.owner.agentWork[entry.action](turn.id);
        record.recovery = result.turn.status;
        if (entry.action === "dismissTurn") return null;
        if (entry.action === "startFresh") {
          await host.execute({ type: "close", organizationId, sessionId: session.id });
          natives.set(session.id, {
            epoch: (natives.get(session.id)?.epoch ?? 0) + 1,
            epochTurns: 0,
            prefix: await prefix(),
            memoryCursor: null,
          });
        }
        const retry = (await device.host.sync()).find(
          (item) => item.turn.id === turn.id && item.turn.attempt > turn.attempt,
        );
        if (!retry) throw new Error("No recovery lease");
        leased.push(retry);
        return retry;
      }
      if (entry.type === "day") {
        await snapshot(`day ${day}`);
        const next = new Date(now());
        next.setDate(next.getDate() + (entry.advance ?? 1));
        moveTo(next);
        day++;
        await store.memories.purgeExpired(now());
        if (scenario.amnesia) {
          const entries = await store.memories.list(organizationId, agent.id, undefined, now());
          await store.memories.apply(
            organizationId,
            agent.id,
            entries.map((entry) => ({ op: "remove" as const, id: entry.id })),
            { turnId: null, conversationId: null, threadId: null },
            now(),
          );
        }
        // Every conversation continues in a fresh native session, without a handoff.
        for (const [sessionId, native] of natives) {
          await host.execute({ type: "close", organizationId, sessionId }).catch(() => {});
          natives.set(sessionId, {
            epoch: native.epoch + 1,
            epochTurns: 0,
            prefix: await prefix(),
            memoryCursor: null,
          });
        }
        return null;
      }
      if (entry.type === "reflect") {
        const through = await store.events.cursor(organizationId, agent.id);
        const { result } = await device.host.submitReflect({ userAgentId: agent.id, through });
        return result.created ? result : null;
      }
      if (entry.type === "weekly-review") {
        const fired = await fireReviews(db);
        return fired.result ? fired : null;
      }
      if (entry.type === "message") {
        const sent = await seeded.owner.messaging.sendMessage(dm.id, entry.text, handoffDmThreadId);
        for (const text of entry.also ?? [])
          await seeded.owner.messaging.sendMessage(dm.id, text, handoffDmThreadId);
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
        if (entry.threadDecision) await routeReplies();
        await entry.change(seeded, scenarioAgent);
        if (entry.threadDecision)
          await routeReplies(entry.threadDecision === "agent" ? scenarioAgent.actorId : undefined);
        // A change that matches no subscription starts no turn.
        // An optional event also probes direct owner input and asynchronously admitted follows.
        return (
          (await due("subscription_event")) ?? (entry.optional || entry.threadDecision ? {} : null)
        );
      }
      if (entry.type === "handoff") {
        if (!lastSession) throw new Error("No previous session is available for handoff.");
        const submitted = await device.host.submitEpoch({
          sessionId: lastSession.id,
          fromEpoch: natives.get(lastSession.id)?.epoch ?? 0,
          body: handoffInstruction,
        });
        if (!submitted.result.created)
          throw new Error("The scenario handoff marker was not created.");
        handoffDmThreadId = handoffDmRoot(lastSession, dm.id);
        // An idle epoch marker starts no turn. Run later changes before admitting its demand.
        pendingHandoffs.set(lastSession.id, { step: entry.id ?? entry.type, stepIndex });
        return null;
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
      if (entry.type !== "answer") {
        const pending = record.turns
          .flatMap((item) => item.calls)
          .find((call) => call.proposalId && call.approved === undefined);
        if (!pending && entry.type === "approve" && entry.optional) return null;
        if (!pending?.proposalId) throw new Error("Expected an owner proposal");
        if (entry.type === "approve") {
          const decision = await approve(pending);
          return decision.outcome.status === "executed" ? decision : null;
        }
        pending.approved = false;
        await seeded.owner.agentWork.declineProposal(pending.proposalId);
        return null;
      }
      const conversations = [...new Set([dm.id, ...places.map((place) => place.conversationId)])];
      const requests = (
        await Promise.all(
          conversations.map((id) => seeded.owner.agentWork.listConversationRequests(id)),
        )
      ).flat();
      const answeringAgent = entry.peer ? peers[entry.peer]?.id : agent.id;
      if (!answeringAgent) throw new Error(`Unknown question recipient ${entry.peer}`);
      const open = requests.find(
        (request) =>
          request.status === "pending" &&
          request.userAgentId === answeringAgent &&
          request.kind === "question",
      );
      if (!open) return null;
      return seeded.owner.agentWork.respondToRequest(open.id, {
        type: "questions",
        answers: { answer: [entry.text] },
      });
    };

    const approvals = scenario.approveTools ?? workflowApprovals(scenario.id);
    for (const [stepIndex, entry] of scenario.steps.entries()) {
      let acted;
      try {
        acted = await step(entry, stepIndex);
      } catch (error) {
        // A step that cannot run ends the run; what the agent did so far is still graded.
        record.error = `step ${entry.id ?? entry.type} failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`;
        break;
      }
      if (acted === null) continue;
      // The server starts a weekly review only for an agent whose subscriptions had events.
      const optional = entry.type === "weekly-review" || (entry.type === "event" && entry.optional);
      let hostTurn = await claim(optional ? 6 : 40);
      // Other work can wait in the queue when a review is due, such as a follow-up the agent set
      // for itself. Run it first: the review's item stays pending until its own turn runs.
      for (let others = 0; entry.type === "reflect" && others < 3; others++) {
        if (!hostTurn || hostTurn.session.kind === "memory") break;
        const other = await runTurn(hostTurn);
        other.step = `${entry.id ?? entry.type}:other`;
        record.turns.push(other);
        hostTurn = await claim();
      }
      if (!hostTurn && optional) continue;
      if (!hostTurn) {
        record.error = `No turn was claimed for step ${entry.type}.`;
        break;
      }
      const around: Around =
        entry.type === "message" || entry.type === "mention" || entry.type === "event" ? entry : {};
      const turnRecord = await runTurn(hostTurn, around);
      turnRecord.step = entry.id ?? entry.type;
      turnRecord.stepIndex = stepIndex;
      record.turns.push(turnRecord);
      if (turnRecord.attention) {
        if (turnRecord.fixtureInterrupted) continue;
        if (scenarioAgent.stalled && turnRecord.error === "Turn deadline exceeded") break;
        const reason = turnRecord.error ?? turnRecord.attention;
        record.error = `Needs attention at ${turnRecord.step} (day ${turnRecord.day}): ${reason}`;
        break;
      }
      let current = turnRecord;
      for (let round = 0; round < scenario.budget && approvals; round++) {
        const pending = current.calls.filter(
          (call) => call.proposalId && approvals.some((name) => name === call.tool),
        );
        if (!pending.length) break;
        const ids = new Set(pending.map((call) => call.proposalId));
        if (ids.size !== pending.length)
          throw new Error("Agent resubmitted the same pending proposal");
        for (const call of pending) {
          const decision = await approve(call);
          if (decision.outcome.status !== "executed") {
            const reason =
              decision.outcome.status === "failed"
                ? decision.outcome.error
                : decision.outcome.status;
            throw new Error(`Approval failed: ${call.tool}: ${reason}`);
          }
        }
        const next = await claim(40, ids);
        if (!next) throw new Error("No continuation after approval");
        current = await runTurn(next);
        current.step = `${entry.id ?? entry.type}:approved`;
        current.stepIndex = stepIndex;
        record.turns.push(current);
        if (current.attention || current.status !== "completed")
          throw new Error(current.error ?? current.attention ?? current.status);
      }
      // Turns leased together with this one run now, as on a host, not in place of a later step's.
      for (let other = leased.shift(); other; other = leased.shift()) {
        const demand = await claimAfterHandoffs(
          other,
          pendingHandoffs,
          record,
          runTurn,
          (sessionId) => claim(40, undefined, sessionId),
        );
        if (!demand) throw new Error("No turn was claimed after handoff.");
        const otherRecord = await runTurn(demand);
        otherRecord.step = `${entry.id ?? entry.type}:other`;
        record.turns.push(otherRecord);
      }
      // A failed memory review loses one review, not the run.
      if (entry.type === "reflect") continue;
      if (turnRecord.status !== "completed") {
        record.error = turnRecord.error ?? turnRecord.status;
        break;
      }
      if (!around.during) continue;
      // Input that could not join the live turn waits, and starts the session's next turn.
      const held = await claim(6);
      if (!held) continue;
      const followUp = await runTurn(held);
      followUp.step = `${entry.id ?? entry.type}:follow-up`;
      followUp.stepIndex = stepIndex;
      record.turns.push(followUp);
      if (followUp.status !== "completed") {
        record.error = followUp.error ?? followUp.status;
        break;
      }
    }
    if (!record.error) assertHandoffsConsumed(pendingHandoffs);
    record.memory = await store.memories.list(organizationId, agent.id, undefined, now());
    if (snapshots.length) await snapshot("end");
    record.endedAt = new Date(now()).toISOString();

    await collectReplyEvidence(record, (body) => readable(seeded, body));
  } catch (error) {
    record.error = diagnostic(error);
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

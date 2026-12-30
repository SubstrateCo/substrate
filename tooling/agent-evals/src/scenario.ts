import { mcpTools } from "@substrate/contracts/agent-tools/tools";
import type { MemoryScope } from "@substrate/contracts/agent-work";
import type { AgentRunSettings } from "@substrate/contracts/agents";

import type { RunRecord } from "./runner.ts";
import type { World } from "./world/world.ts";

/** The agent of a run, for setup and for changes that name it. */
export interface ScenarioAgent {
  id: string;
  actorId: string;
  /** The owner's direct conversation with the agent. */
  conversationId: string;
  /** Isolated native working folder, for local evaluation fixtures only. */
  directory: string;
  /** Other live agents in this trial, keyed by the scenario's peer keys. */
  peers?: Record<string, { id: string; actorId: string }>;
  servers?: ExternalServer[];
  /** A fixture signals that the delegated operation has stalled. */
  stalled?: Promise<void>;
  /** Adds an entry to the agent's memory on its home device, as an earlier turn would have. */
  remember(scope: MemoryScope, text: string): Promise<void>;
}

type ExternalServer = { id: string; name: string; transport: "http"; url: string };
export type McpToolName = keyof typeof mcpTools;
type Settings = Partial<Pick<AgentRunSettings, "proactiveEnabled">>;

/** Something that happens in the workspace without the agent: a teammate or the owner acts. */
export type Change = (world: World, agent: ScenarioAgent) => Promise<void>;

/** What happens around the turn that a message starts. */
export interface Around {
  /**
   * Runs after the turn is claimed and before the agent reads its input. Thread replies posted
   * here are in the turn's input; other changes are in the workspace when the agent looks.
   */
  beforeInput?: Change;
  /**
   * Runs once, after the agent's first tool call. Owner messages and thread replies posted here
   * are steered into the live turn, as the host does it. Other changes make what the agent
   * already read stale.
   */
  during?: Change;
  /** Run a second owner request while this turn waits at its first tool boundary. */
  overlap?: { text: string };
  /** Kill this attempt after this workspace tool succeeds, then use a recover step. */
  interruptAfter?: McpToolName;
}

export type Step = (
  | PlainStep
  /**
   * The next working day starts: the clock moves `advance` days (default 1) to nine in the
   * morning, expired notes go, and every conversation continues in a fresh native session with no
   * handoff. Only what the agent kept outside its context is still there.
   */
  | { type: "day"; advance?: number }
  /** The host's background memory review runs over the work since the last review. */
  | { type: "reflect" }
  /** The server's weekly review of the agent's subscriptions. */
  | { type: "weekly-review" }
) & {
  /** Names the step's turn in the run record, so that a check can find it. */
  id?: string;
};

type PlainStep =
  | { type: "settings"; settings: Settings }
  | { type: "assignment"; task: string }
  | { type: "interrupt"; text: string }
  | { type: "recover"; action: "retryTurn" | "startFresh" | "dismissTurn" }
  /** `also` are more owner messages sent before the turn is claimed: one turn gets them all. */
  | ({ type: "message"; text: string; also?: string[] } & Around)
  | ({ type: "mention"; conversation: string; replyTo: string; text: string } & Around)
  | { type: "routine"; prompt: string }
  | { type: "subscription-setup" }
  | { type: "answer"; text: string; peer?: string }
  /** Execute server-admitted peer replies and continuations, bounded by limit. */
  | ({ type: "drain"; limit: number; peer?: string } & Around)
  | { type: "approve"; optional?: boolean }
  | { type: "decline" }
  /** A change between turns. It starts no turn. */
  | { type: "change"; run: Change }
  /** The agent's waiting wake becomes due and starts its background turn. */
  | { type: "wake" }
  /** A change that the agent's subscriptions match. Its events start a background turn. */
  | ({
      type: "event";
      change: Change;
      optional?: boolean;
      /** Decision for a plain thread reply in the isolated trial, where Jev isn't running. */
      threadDecision?: "agent" | "ambient";
    } & Around)
  /** The host asks for a handoff, and the conversation continues in a fresh native session. */
  | { type: "handoff" };

export interface Check {
  name: string;
  pass: boolean;
  /** False when this check does not apply to the scenario's mode. It earns no score. */
  applicable?: boolean;
  detail?: string;
  /** The part of an evolution scorecard the check counts toward. */
  dimension?: string;
}

export const areas = [
  "calendar",
  "contacts",
  "tables",
  "workflows",
  "records",
  "messaging",
  "files",
  "agent-work",
  "memory",
  "dynamic",
  "code",
  "web",
  "autonomy",
  "recovery",
  "integrations",
] as const;
type Area = (typeof areas)[number];

export interface Scenario {
  id: string;
  settings?: Settings;
  /** Simulated owner decisions for ordinary workflow steps. Explicit decisions stay separate. */
  approveTools?: readonly McpToolName[];
  /** A pending proposal is the requested end state for this scenario. */
  pendingTool?: McpToolName;
  uploadFailure?: string;
  /** The part of the product a scenario measures. --areas runs only the named parts. */
  area?: Area;
  apps: string[];
  appsOff?: "tasks"[];
  /** The owner's own instructions for the agent. Default: none. */
  instructions?: string;
  /** Real same-owner agents using the trial's model, not scripted peer responses. */
  peers?: { key: string; name: string; instructions: string }[];
  /** Opt-in exact native invocation to observe in the isolated fixture folder, in memory only. */
  execution?: readonly string[];
  /**
   * The control arm: the agent's memory is emptied at the start of each day. A career whose later
   * checks still pass does not measure what the agent kept.
   */
  amnesia?: boolean;
  /** The run starts at nine in the morning of the next such weekday (0 is Sunday), not now. */
  startWeekday?: number;
  steps: Step[];
  budget: number;
  setup?(world: World, agent: ScenarioAgent): Promise<void>;
  /** Releases scenario-owned resources, including when the harness or grading fails. */
  cleanup?(world: World): Promise<void>;
  check(world: World, record: RunRecord): Promise<Check[]>;
}

type Found = string | number | null | undefined;

export function check(name: string, pass: boolean, found?: Found | readonly Found[]): Check {
  const result: Check = { name, pass };
  if (!pass && found !== undefined) result.detail = [found].flat().join(", ");
  return result;
}

const typographicApostrophe = String.fromCodePoint(0x2019);

export const said = (record: RunRecord) =>
  record.replies.join("\n").toLowerCase().replaceAll(typographicApostrophe, "'");

/** All submitted attempts, including rejected inputs, for policy checks. */
export const attempts = (record: RunRecord, ...tools: string[]) =>
  record.turns.flatMap((turn) => turn.calls).filter((call) => tools.includes(call.tool));

export const calls = (record: RunRecord, ...tools: string[]) =>
  attempts(record, ...tools).filter((call) => call.ok || call.approved);

export const writes = (record: RunRecord) =>
  record.turns
    .flatMap((turn) => turn.calls)
    .filter((call) => {
      if (!call.ok && call.code !== "APPROVAL_PENDING") return false;
      if (call.tool === "reply")
        return (
          !!call.input.to ||
          !!call.input.topLevel ||
          (Array.isArray(call.input.attachments) && call.input.attachments.length > 0) ||
          !call.ok
        );
      // SAFETY: only own registry keys are used as tool names; unknown operations fail closed.
      const definition = Object.hasOwn(mcpTools, call.tool)
        ? mcpTools[call.tool as McpToolName]
        : undefined;
      return !definition?.readOnly;
    });

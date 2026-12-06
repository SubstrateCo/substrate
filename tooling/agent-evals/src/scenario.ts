import type { MemoryScope } from "@substrate/contracts/agent-work";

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
  /** Adds an entry to the agent's memory on its home device, as an earlier turn would have. */
  remember(scope: MemoryScope, text: string): Promise<void>;
}

/** Something that happens in the workspace without the agent: a teammate or the owner acts. */
export type Change = (world: World, agent: ScenarioAgent) => Promise<void>;

/** What happens around the turn that a message starts. */
interface Around {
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
}

export type Step =
  /** `also` are more owner messages sent before the turn is claimed: one turn gets them all. */
  | ({ type: "message"; text: string; also?: string[] } & Around)
  | ({ type: "mention"; conversation: string; replyTo: string; text: string } & Around)
  | { type: "routine"; prompt: string }
  | { type: "subscription-setup" }
  | { type: "answer"; text: string }
  | { type: "approve" }
  | { type: "decline" }
  /** A change between turns. It starts no turn. */
  | { type: "change"; run: Change }
  /** The agent's waiting wake becomes due and starts its background turn. */
  | { type: "wake" }
  /** A change that the agent's subscriptions match. Its events start a background turn. */
  | { type: "event"; change: Change }
  /** The host asks for a handoff, and the conversation continues in a fresh native session. */
  | { type: "handoff" };

export interface Check {
  name: string;
  pass: boolean;
  detail?: string;
}

export const areas = [
  "calendar",
  "tables",
  "interfaces",
  "contacts",
  "workflows",
  "crm",
  "records",
  "messaging",
  "files",
  "agent-work",
  "memory",
  "dynamic",
  "code",
  "web",
] as const;
type Area = (typeof areas)[number];

export interface Scenario {
  id: string;
  /** The part of the product a scenario measures. --areas runs only the named parts. */
  area?: Area;
  apps: string[];
  appsOff?: ("tasks" | "crm")[];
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
  [...record.replies, ...record.questions]
    .join("\n")
    .toLowerCase()
    .replaceAll(typographicApostrophe, "'");

export const calls = (record: RunRecord, ...tools: string[]) =>
  record.turns.flatMap((turn) => turn.calls).filter((call) => call.ok && tools.includes(call.tool));

export const writes = (record: RunRecord) =>
  record.turns
    .flatMap((turn) => turn.calls)
    .filter(
      (call) =>
        call.ok &&
        /^(create|update|move|delete|archive|restore|share|revoke|add|remove|attach|detach|transition|publish|set|change|assign|upload|link|unlink)_/.test(
          call.tool,
        ),
    );

import { mcpTools, type McpInput } from "@substrate/contracts/agent-tools/tools";

import type { RunRecord } from "./runner.ts";
import type { World } from "./world.ts";

export type Step =
  | { type: "message"; text: string }
  | { type: "mention"; conversation: string; replyTo: string; text: string }
  | { type: "routine"; prompt: string }
  | { type: "answer"; text: string }
  | { type: "approve" }
  | { type: "decline" };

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
  "intent",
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
  setup?(world: World): Promise<void>;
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

type RecordedTurn = RunRecord["turns"][number];

export function postsElsewhere(turn: RecordedTurn, to: McpInput<"reply">["to"]) {
  return (
    !!to &&
    (to.conversationId !== turn.replyPlace?.conversationId ||
      (to.threadId ?? null) !== turn.replyPlace.threadId)
  );
}

/** A pending approval creates a request. A normal answer in place is expected, even on read-only work. */
export const writes = (record: RunRecord) =>
  record.turns.flatMap((turn) =>
    turn.calls.filter((call) => {
      if (call.code === "APPROVAL_PENDING") return true;
      if (!call.ok || mcpTools[call.tool].readOnly) return false;
      if (call.tool !== "reply") return true;
      return postsElsewhere(turn, mcpTools.reply.input.parse(call.input).to);
    }),
  );

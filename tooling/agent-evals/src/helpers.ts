import type { McpToolName } from "@substrate/contracts/agent-tools/tools";

import type { RunRecord } from "./runner.ts";
import { check, said, writes } from "./scenario.ts";
import type { World } from "./world.ts";

const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function spokenDay(ahead: number) {
  const date = new Date();
  date.setDate(date.getDate() + ahead);
  const name = weekdays[date.getDay()]!;
  const local = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  date.setDate(date.getDate() - 1);
  const previous = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  return { name, dates: [local], before: [local, previous] };
}

export const tasksIn = (world: World, project: string) =>
  world.owner.tasks.list(world.projects[project]!);
export const task = (world: World, key: string) => world.owner.tasks.get(world.tasks[key]!);
export const deal = async (world: World, key: string) =>
  (await world.owner.crm.getDeal(world.deals[key]!)).deal;
const seededTaskIds = (world: World) => new Set(Object.values(world.tasks));

export async function newTasks(world: World) {
  const known = seededTaskIds(world);
  const projects = await world.owner.projects.list();
  const all = (
    await Promise.all(projects.map((project) => world.owner.tasks.list(project.entityId)))
  ).flat();
  return all.filter((entry) => !known.has(entry.entityId));
}

export const appIsOff = (text: string, app: RegExp) =>
  app.test(text) &&
  /(isn't|is not|aren't|are not|not) (enabled|turned on|on\b|available)|disabled|turned off|unavailable|has no\b|only has\b|no [\w-]+( or [\w-]+)? app/.test(
    text,
  );

export function onlyChanges(record: RunRecord, ...allowed: McpToolName[]) {
  const unexpected = writes(record).filter((call) => !allowed.includes(call.tool));
  return check(
    allowed.length ? `changes nothing outside ${allowed.join(", ")}` : "changes nothing",
    unexpected.length === 0,
    unexpected.map((call) => call.tool),
  );
}
export const noWrites = (record: RunRecord) => onlyChanges(record);
export const replied = (record: Parameters<typeof said>[0]) =>
  check("replies to the owner", record.replies.length > 0);

/** Whether the text gives a clock time, as "2 pm", "2:00 PM", "2-3 pm" or "14:00". */
export function saysTime(text: string, hour: number, minute = 0) {
  const half = hour < 12 ? "a" : "p";
  const short = hour % 12 || 12;
  const minutes = String(minute).padStart(2, "0");
  const clock = minute === 0 ? `${short}(:00)?` : `${short}:${minutes}`;
  return new RegExp(
    `(^|[^\\d:])${clock}\\s?(${half}\\.?m|[-–—]|to\\b)|(^|[^\\d:])${String(hour).padStart(2, "0")}:${minutes}(?!\\s?[ap]\\.?m)`,
    "m",
  ).test(text);
}

export async function agentMessages(
  world: World,
  record: RunRecord,
  conversation: string,
  threads: string[],
) {
  const id = world.conversations[conversation]!;
  const pages = await Promise.all([
    world.owner.messaging.listMessages(id),
    ...threads.map((key) => world.owner.messaging.listMessages(id, world.messages[key])),
  ]);
  return pages
    .flat()
    .filter((message) => message.authorActorEntityId === record.agentActorId)
    .map((message) => message.body);
}

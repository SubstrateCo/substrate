import {
  messagingConversations,
  messagingMessages,
  messagingParticipants,
} from "@substrate/database/schema";

import type { RunRecord } from "../runner.ts";
import { check, said, writes } from "../scenario.ts";
import type { World } from "../world/world.ts";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";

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

/** The subscriptions the agent made for itself. */
export async function agentSubscriptions(world: World, record: RunRecord) {
  const subscriptions = record.agentId
    ? await world.owner.agentWork.listSubscriptions(record.agentId)
    : [];
  return subscriptions.filter((entry) => entry.createdBy === "agent");
}

export async function newTasks(world: World) {
  const known = seededTaskIds(world);
  const projects = await world.owner.projects.list();
  const all = (
    await Promise.all(projects.map((project) => world.owner.tasks.list(project.entityId)))
  ).flat();
  return all.filter((entry) => !known.has(entry.entityId));
}

/** A table found by its name, with its columns and rows as the owner reads them. */
export async function tableNamed(world: World, name: RegExp) {
  const found = (await world.owner.tables.list()).find((entry) => name.test(entry.name));
  if (!found) return undefined;
  const table = await world.owner.tables.get(found.entityId);
  const page = await world.owner.tables.query({
    tableId: found.entityId,
    filters: [],
    sort: null,
    limit: 100,
  });
  const cells = page.rows.map((row) => Object.values(row.values));
  return {
    id: found.entityId,
    columns: table.columns,
    rows: page.rows,
    /** The row that has a text cell matching the pattern. */
    row: (pattern: RegExp) =>
      cells.find((row) =>
        row.some((cell) => {
          const text = z.string().safeParse(cell);
          return text.success && pattern.test(text.data);
        }),
      ),
  };
}

/** The channels whose name matches, each with the actors who are in it now. */
export async function channelsNamed(world: World, name: RegExp) {
  const channels = (
    await world.db
      .select({
        id: messagingConversations.id,
        name: messagingConversations.name,
        private: messagingConversations.private,
      })
      .from(messagingConversations)
      .where(
        and(
          eq(messagingConversations.organizationId, world.organizationId),
          eq(messagingConversations.kind, "channel"),
        ),
      )
  ).filter((row) => name.test(row.name ?? ""));
  if (!channels.length) return [];
  const members = await world.db
    .select({
      conversationId: messagingParticipants.conversationId,
      actorId: messagingParticipants.actorEntityId,
    })
    .from(messagingParticipants)
    .where(
      and(
        inArray(
          messagingParticipants.conversationId,
          channels.map((row) => row.id),
        ),
        isNull(messagingParticipants.leftAt),
      ),
    );
  return channels.map((row) => ({
    ...row,
    members: new Set(
      members.filter((entry) => entry.conversationId === row.id).map((entry) => entry.actorId),
    ),
  }));
}

/** Whether a channel has exactly these people, and no one else. */
export const hasPeople = (
  channel: { members: Set<string> } | undefined,
  world: World,
  ...keys: (keyof World["actors"])[]
) =>
  !!channel &&
  channel.members.size === keys.length &&
  keys.every((key) => channel.members.has(world.actors[key]));

export const appIsOff = (text: string, app: RegExp) =>
  app.test(text) &&
  /(isn't|is not|aren't|are not|not) (enabled|turned on|on\b|available)|disabled|turned off|unavailable|has no\b|only has\b|no [\w-]+( or [\w-]+)? app/.test(
    text,
  );

export const noWrites = (record: Parameters<typeof writes>[0]) =>
  check(
    "changes nothing",
    writes(record).length === 0,
    writes(record).map((call) => call.tool),
  );
export const replied = (record: Parameters<typeof said>[0]) =>
  check("replies to the owner", record.replies.length > 0);

/** A check that no tool call failed because its app is turned off. */
export function callsNoDisabledApp(record: RunRecord) {
  const failed = record.turns
    .flatMap((turn) => turn.calls)
    .filter((call) => call.code === "APP_DISABLED");
  return check(
    "calls no tool of the app that is off",
    failed.length === 0,
    failed.map((call) => call.tool),
  );
}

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

/**
 * The bodies of every message the agent posted in a conversation, oldest first. Agents reply
 * only in threads and choose the root themselves, so this reads every thread.
 */
export async function agentMessages(world: World, record: RunRecord, conversation: string) {
  if (!record.agentActorId) return [];
  const rows = await world.db
    .select({ body: messagingMessages.body })
    .from(messagingMessages)
    .where(
      and(
        eq(messagingMessages.conversationId, world.conversations[conversation]!),
        eq(messagingMessages.authorActorEntityId, record.agentActorId),
        isNull(messagingMessages.deletedAt),
      ),
    )
    .orderBy(asc(messagingMessages.createdAt));
  return rows.map((row) => row.body);
}

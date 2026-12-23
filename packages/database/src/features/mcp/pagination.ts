import type { ActorScope } from "../../core/repository-context";
import { ValidationError } from "../../errors";
import { iso } from "./formatting";
import { sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { createHash } from "node:crypto";
import { z } from "zod";

const maximumOffset = 1_000_000;

const invalidCursor = () =>
  new ValidationError("Invalid cursor or changed filters. Repeat the first call without a cursor.");

function cursorCodec(scope: ActorScope, tool: string, input: { cursor?: string }) {
  const { cursor, ...filters } = input;
  const fingerprint = createHash("sha256")
    .update(JSON.stringify([scope, tool, filters]))
    .digest("hex");
  const invalid = invalidCursor;
  return {
    position(pattern: RegExp): string | undefined {
      if (!cursor) return undefined;
      let value;
      try {
        value = JSON.parse(Buffer.from(cursor, "base64url").toString());
      } catch {
        throw invalid();
      }
      if (!Array.isArray(value) || value[0] !== fingerprint || !pattern.test(String(value[1])))
        throw invalid();
      return String(value[1]);
    },
    encode: (position: string) =>
      Buffer.from(JSON.stringify([fingerprint, position])).toString("base64url"),
  };
}

/**
 * A cursor around a domain's own JSON position, such as an activity cursor or the last entity
 * ID. Like every MCP cursor, it is bound to the tool and its other inputs.
 */
export function jsonCursor<T, I extends { cursor?: string }>(
  scope: ActorScope,
  tool: string,
  input: I,
  schema: z.ZodType<T>,
) {
  const codec = cursorCodec(scope, tool, input);
  const text = codec.position(/^[[{"][\s\S]{0,1000}$/);
  const value = text === undefined ? undefined : parsePosition(text, schema);
  return {
    value,
    next: (position: T | null | undefined) =>
      position === null || position === undefined ? null : codec.encode(JSON.stringify(position)),
  };
}

const uuid = z.uuid();

/** A cursor for lists that page by the last entity ID, in ID order. */
export function afterEntityCursor<I extends { cursor?: string }>(
  ctx: { scope: ActorScope },
  tool: string,
  input: I,
) {
  return jsonCursor(ctx.scope, tool, input, uuid);
}

/** The largest page a repository list returns (`pageSize`). */
const largestPage = 100;

/**
 * One page of a list that pages by the last entity ID, and the ID to continue after when more
 * rows follow. The read asks for one row more than the page; only a page of the largest size
 * asks for the next row in a second read.
 */
export async function pageAfterEntity<T>(
  limit: number,
  read: (limit: number) => Promise<T[]>,
  more: (lastEntityId: string) => Promise<boolean>,
  entityId: (row: T) => string,
) {
  if (limit < largestPage) {
    const rows = await read(limit + 1);
    const items = rows.slice(0, limit);
    const last = items.at(-1);
    return { items, next: rows.length > limit && last ? entityId(last) : null };
  }
  const items = await read(limit);
  const last = items.at(-1);
  const next = items.length === limit && last ? entityId(last) : null;
  return { items, next: next && (await more(next)) ? next : null };
}

function parsePosition<T>(text: string, schema: z.ZodType<T>): T {
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw invalidCursor();
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw invalidCursor();
  return parsed.data;
}

export function newestFirstPagination(
  scope: ActorScope,
  tool: string,
  input: { cursor?: string; limit: number },
) {
  const codec = cursorCodec(scope, tool, input);
  const position = codec.position(/^\d{1,15}_[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  const [ms, id] = position?.split("_") ?? [];
  return {
    before: position ? { at: new Date(Number(ms)).toISOString(), id: id! } : undefined,
    take: input.limit + 1,
    page<T>(rows: T[], position: (row: T) => { id: string; ms: number }) {
      const items = rows.slice(0, input.limit);
      const last = rows.length > input.limit ? items.at(-1) : undefined;
      if (last === undefined) return { items, nextCursor: null };
      const { ms, id } = position(last);
      return { items, nextCursor: codec.encode(`${ms}_${id}`) };
    },
  };
}

/** Pages rows ordered by (time, id) ascending. The cursor is the last row's position. */
export function earliestFirstPagination(
  scope: ActorScope,
  tool: string,
  input: { cursor?: string; limit: number },
) {
  const p = newestFirstPagination(scope, tool, input);
  return { after: p.before, take: p.take, page: p.page.bind(p) };
}

type NewestFirst = ReturnType<typeof newestFirstPagination>;

export const newest = (time: SQLWrapper) => sql<Date | string>`date_trunc('milliseconds', ${time})`;

export function olderThan(p: NewestFirst, time: SQL, id: SQLWrapper) {
  return p.before
    ? sql`(${time}, ${id}) < (${p.before.at}::timestamptz, ${p.before.id}::uuid)`
    : undefined;
}

export const position = (row: { id: string; at: Date | string }) => ({
  id: row.id,
  ms: Date.parse(iso(row.at)),
});

export function pagination(
  scope: ActorScope,
  tool: string,
  input: { cursor?: string; limit: number },
) {
  const codec = cursorCodec(scope, tool, input);
  const offset = Number(codec.position(/^\d{1,7}$/) ?? 0);
  if (offset > maximumOffset) throw new ValidationError("Invalid cursor or changed filters.");
  const next = (hasMore: boolean) => (hasMore ? codec.encode(String(offset + input.limit)) : null);
  return {
    offset,
    take: input.limit + 1,
    page<T>(rows: T[], hasMore = rows.length > input.limit) {
      return { items: rows.slice(0, input.limit), nextCursor: next(hasMore) };
    },
  };
}

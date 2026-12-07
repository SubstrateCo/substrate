import { utcTimestamp } from "../timestamps.ts";
import { organizationId } from "../workspace";
import { z } from "zod";

const position = z.object({ at: utcTimestamp, id: z.uuid() });

export function notificationPosition(value: string) {
  return position.parse(JSON.parse(value));
}

const cursor = z
  .string()
  .max(200)
  .refine((value) => {
    try {
      notificationPosition(value);
      return true;
    } catch {
      return false;
    }
  });
const groupKey = z
  .string()
  .regex(/^(thread|entity):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
const page = z.object({
  organizationId,
  after: cursor.optional(),
  limit: z.coerce.number().int().min(1).max(20).default(20),
});
/** One page of a notification list: up to `limit` items after the cursor. */
export type NotificationPage = Pick<z.output<typeof page>, "after" | "limit">;

const kinds = z
  .string()
  .max(60)
  .regex(/^(mention|reply|assignment|message|update)(,(mention|reply|assignment|message|update))*$/)
  .optional();
export const notificationGroupsInput = page.extend({
  filter: z.enum(["all", "unread", "read"]).default("all"),
  kinds,
});
export type NotificationFilter = z.output<typeof notificationGroupsInput>["filter"];
export type NotificationGroupFilters = Pick<
  z.output<typeof notificationGroupsInput>,
  "filter" | "kinds"
>;
export const notificationGroupEventsInput = page.extend({ groupKey, kinds });
export const notificationGroupReadInput = z.object({
  organizationId,
  groupKey,
  through: cursor,
  read: z.boolean().default(true),
});

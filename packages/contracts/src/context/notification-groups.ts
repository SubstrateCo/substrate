import { utcTimestamp } from "../timestamps.ts";
import { organizationId } from "../workspace.ts";
import { z } from "zod";

const position = z.object({ at: utcTimestamp, id: z.uuid() });

export function notificationPosition(value: string) {
  return position.parse(JSON.parse(value));
}

export const notificationCursor = z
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
  .regex(
    /^(?:(thread|entity):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|reaction:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:.{1,32})$/iu,
  );
const page = z.object({
  organizationId,
  after: notificationCursor.optional(),
  limit: z.coerce.number().int().min(1).max(20).default(20),
});

const kinds = z
  .string()
  .max(160)
  .regex(
    /^(mention|reply|assignment|message|reaction|update|access_granted|access_changed|access_removed|access_requested|access_denied)(,(mention|reply|assignment|message|reaction|update|access_granted|access_changed|access_removed|access_requested|access_denied))*$/,
  )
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
  through: notificationCursor,
  read: z.boolean().default(true),
});

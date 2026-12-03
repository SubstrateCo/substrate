import type { Actor } from "./fixtures";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { z } from "zod";

const fixture = z.object({
  eventId: z.uuid(),
  privateEventId: z.uuid(),
  contactEntityId: z.uuid(),
});

/** Connects "Customer meetings" with recorded meetings, plus empty extra calendars. */
export async function seedCalendar(
  actor: Actor,
  extraCalendarNames: string[] = [],
  withLinks = false,
) {
  const { stdout } = await promisify(execFile)(
    "bun",
    [
      fileURLToPath(new URL("../../../server/scripts/seed-calendar-e2e.ts", import.meta.url)),
      actor.email,
      actor.organizationId,
      ...extraCalendarNames,
    ],
    {
      env: { ...process.env, NODE_ENV: "test", E2E_CALENDAR_LINKS: withLinks ? "1" : "0" },
      timeout: 30_000,
    },
  );
  return fixture.parse(JSON.parse(stdout));
}

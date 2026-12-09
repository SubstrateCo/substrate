import { billingAccess, billingNoteMaxLength } from "@substrate/contracts/billing";
import type { Committed } from "@substrate/database";
import {
  createDatabase,
  finishOutbox,
  findOrganization,
  markComplimentary,
  readOrganizationBilling,
  unmarkComplimentary,
} from "@substrate/database/trusted";

import { createRedisTransport } from "../src/v1/realtime/fanout/publisher";
import { parseArgs } from "node:util";

const usage = `Usage:
  bun run billing show <organization id or slug>
  bun run billing comp <organization id or slug> [--until YYYY-MM-DD] [--note "why"]
  bun run billing uncomp <organization id or slug>

comp: the organization is complimentary, until the given day (UTC) or without end.
uncomp: it stops being complimentary and starts a fresh 14-day trial. Running servers then
create its Stripe customer and trial subscription (they wake on the change's hint).`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { until: { type: "string" }, note: { type: "string" } },
});
const [command, reference] = positionals;
if (!command || !reference || !["show", "comp", "uncomp"].includes(command)) {
  console.error(usage);
  process.exit(1);
}
const until = values.until ? new Date(`${values.until}T00:00:00.000Z`) : null;
if (until && (!/^\d{4}-\d{2}-\d{2}$/.test(values.until!) || !Number.isFinite(until.getTime())))
  throw new Error("--until must be a day as YYYY-MM-DD.");
const note = values.note?.trim() || null;
if (note && note.length > billingNoteMaxLength)
  throw new Error(`--note must have at most ${billingNoteMaxLength} characters.`);

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL is required.");
const { db, close } = createDatabase({ connectionString, maxConnections: 1 });
const realtime = createRedisTransport();

/**
 * Tells running servers now, so they forget the cached workspaces and clients refresh. If that
 * fails, the servers' outbox relay delivers the stored hint within 5 minutes.
 */
async function publish(committed: Committed<unknown>) {
  if (!committed.outbox) return;
  try {
    await realtime.send(JSON.stringify(committed.outbox.changes));
  } catch {
    console.warn("Realtime publish failed; running servers apply the change within 5 minutes.");
    return;
  }
  await finishOutbox(db, [committed.outbox.id]).catch(() => {});
}

try {
  const organization = await findOrganization(db, reference);
  if (!organization) throw new Error(`No organization has the ID or slug "${reference}".`);
  if (command === "comp")
    await publish(await markComplimentary(db, organization.id, { until, note }));
  if (command === "uncomp") await publish(await unmarkComplimentary(db, organization.id));
  const billing = await readOrganizationBilling(db, organization.id);
  if (!billing) {
    console.log(JSON.stringify({ organization, state: "no billing row (open)" }, null, 2));
    console.log("The workspace's next billing read creates its row, with the trial from creation.");
  } else {
    const access = billingAccess(billing, new Date());
    const shown = {
      organization,
      state: access.state,
      trialEndsAt: access.trialEndsAt,
      complimentaryUntil: access.complimentaryUntil,
      complimentaryNote: billing.complimentaryNote,
      lockedAt: access.lockedAt,
      deletionDueAt: access.deletionDueAt,
      subscriptionStatus: billing.subscriptionStatus,
      currentPeriodEnd: billing.currentPeriodEnd,
      everPaid: billing.everPaid,
    };
    console.log(JSON.stringify(shown, null, 2));
  }
} finally {
  realtime.close();
  await close();
}

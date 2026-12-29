import { freshDatabase } from "../../testing/database/database";
import { claimConnectionMail, finishConnectionMail } from "./mail";
import { connectionRepository } from "./repository";
import { connectionInvitations } from "./schema";
import { assert, choice, host, test } from "@anomaly/tear/mbt";

type Action = "claim" | "expireLease" | "success" | "failure" | "stale" | "revoke";

async function open() {
  const { db, orgA } = await freshDatabase();
  const repository = connectionRepository(db, { userId: "alice", organizationId: orgA });
  const { id } = await repository.invite("outside@example.com");
  return {
    db,
    repository,
    id,
    attempt: 0,
    due: true,
    active: false,
    delivered: false,
    revoked: false,
  };
}

type Fixture = Awaited<ReturnType<typeof open>>;
const mail = host({
  open,
  observe: ({ attempt, active, delivered, revoked }: Fixture) => ({
    attempt,
    active,
    delivered,
    revoked,
  }),
  async act(s: Fixture, action: Action) {
    const { db, id } = s;
    if (action === "claim") {
      const eligible = s.due && !s.delivered && !s.revoked && s.attempt < 5;
      const claims = await Promise.all([claimConnectionMail(db), claimConnectionMail(db)]);
      const leased = claims.filter((row) => row !== null);
      if (leased.length !== Number(eligible)) return false;
      if (eligible) {
        s.due = false;
        s.active = true;
        s.attempt++;
        if (leased[0]?.attempt !== s.attempt || leased[0].id !== id) return false;
      }
    } else if (action === "expireLease") {
      await db.update(connectionInvitations).set({ nextDeliveryAt: new Date(0) });
      s.due = true;
    } else if (action === "revoke") {
      await s.repository.revoke(id);
      s.revoked = true;
    } else {
      const attempt = action === "stale" ? s.attempt - 1 : s.attempt;
      const retry = await finishConnectionMail(db, id, attempt, action !== "failure");
      const accepted = action !== "stale" && !s.revoked && !s.delivered;
      if (accepted) {
        s.active = false;
        s.due = false;
        s.delivered = action === "success";
      }
      if ((retry !== null) !== (accepted && action === "failure" && attempt < 5)) return false;
    }
    const [row] = await db.select().from(connectionInvitations);
    return (
      row?.deliveryAttempts === s.attempt &&
      !!row.deliveredAt === s.delivered &&
      (row.status === "revoked") === s.revoked
    );
  },
});

export default test<Action, undefined, { mail: typeof mail }>({
  id: "connection-mail-leases",
  hosts: { mail },
  maxSteps: 12,
  choices({ snapshots: { mail } }) {
    const actions = [choice<Action>("claim", 3)];
    if (mail.attempt > 0) actions.push(choice<Action>("expireLease", 2));
    if (mail.active || mail.delivered)
      actions.push(choice<Action>("success"), choice<Action>("failure"));
    if (mail.attempt > 1) actions.push(choice<Action>("stale"));
    if (!mail.revoked && mail.attempt > 0) actions.push(choice<Action>("revoke"));
    return actions;
  },
  act(w, action) {
    w.hosts.mail.send(action);
  },
  reply(_w, _sent, result) {
    assert(result === true, "Only one claimant wins and only eligible attempts settle");
  },
});

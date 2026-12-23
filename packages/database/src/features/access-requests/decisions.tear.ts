import { entityGrants } from "../../core/permissions/schema";
import { ConflictError, ValidationError } from "../../errors";
import { freshDatabase } from "../../testing/database/database";
import { entityActivity } from "../activity/schema";
import { notifications } from "../notifications/schema";
import { accessRequests } from "./schema";
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import { and, eq, inArray } from "drizzle-orm";

const levels = ["view", "comment", "edit", "owner"] as const;
type Level = (typeof levels)[number];
type Decision = "approve" | "deny";
type Status = "pending" | "approved" | "denied";
type Action =
  | { op: "request"; level: Level }
  | { op: "grant"; level: Level | null }
  | { op: "decide"; decision: Decision };
type Reply =
  | { status: "pending" | "already_granted"; sameRequest: boolean }
  | { status: "approved" | "denied" | "changed" | "conflict" | "invalid" };
type Alert = {
  recipient: "owner" | "requester";
  kind: string;
  event: "request" | "decision" | "sharing";
  read: boolean;
};
type Change = { before: { level: Level | null }; after: { level: Level | null } };
type State = {
  step: number;
  requested: Level | null;
  grant: Level | null;
  status: Status | null;
  alerts: Alert[];
  changes: Change[];
};

function sufficient(grant: Level | null, requested: Level) {
  return grant !== null && levels.indexOf(grant) >= levels.indexOf(requested);
}

async function open() {
  const f = await freshDatabase();
  await f.verifyEmails();
  const alice = await f.forSession("alice");
  const bob = await f.forSession("bob");
  const { result: project } = await alice.projects.create({ name: "Access state machine" });
  return { f, alice, bob, entityId: project.entityId };
}

type App = Awaited<ReturnType<typeof open>> & { id?: string };

async function observe({ f, alice, entityId, id }: App) {
  const [requests, grants, alerts, activity, pending] = await Promise.all([
    f.db.select().from(accessRequests).where(eq(accessRequests.resourceEntityId, entityId)),
    f.db
      .select({ level: entityGrants.level })
      .from(entityGrants)
      .where(and(eq(entityGrants.entityId, entityId), eq(entityGrants.actorEntityId, f.bob))),
    f.db.select().from(notifications).where(eq(notifications.entityId, entityId)),
    f.db
      .select({ changes: entityActivity.changes })
      .from(entityActivity)
      .where(
        and(
          eq(entityActivity.entityId, entityId),
          inArray(entityActivity.action, ["shared", "unshared"]),
        ),
      )
      .orderBy(entityActivity.createdAt, entityActivity.id),
    alice.accessRequests.list(),
  ]);
  return {
    requests: requests.map((row) => ({
      sameRequest: row.id === id,
      level: row.level,
      status: row.status,
      reason: row.reason,
      requester: row.requesterActorEntityId === f.bob,
      decidedByOwner: row.decidedByActorEntityId === f.alice,
      decided: row.decidedAt !== null,
    })),
    grants: grants.map((row) => row.level),
    alerts: alerts.map((row): Alert => {
      assert(
        row.recipientActorEntityId === f.alice || row.recipientActorEntityId === f.bob,
        "notifications-reach-only-request-participants",
      );
      let event: Alert["event"] = "sharing";
      if (row.eventKey === id) event = "request";
      if (row.eventKey === `${id}:decision`) event = "decision";
      return {
        recipient: row.recipientActorEntityId === f.alice ? "owner" : "requester",
        kind: row.kind,
        event,
        read: row.readAt !== null,
      };
    }),
    changes: activity.map((row) => row.changes),
    pending: pending.map((row) => ({ sameRequest: row.id === id, level: row.level })),
  };
}

const decisions = host<App, Action, Reply, Awaited<ReturnType<typeof observe>>>({
  open,
  observe,
  async act(app, action) {
    const { alice, bob, f, entityId } = app;
    try {
      if (action.op === "request") {
        const { result } = await bob.accessRequests.request({
          recordId: entityId,
          level: action.level,
          reason: "Prepare this project.",
        });
        if (result.accessRequestId) app.id ??= result.accessRequestId;
        return { status: result.status, sameRequest: result.accessRequestId === app.id };
      }
      if (action.op === "grant") {
        const target = { entityId, actorEntityId: f.bob };
        if (action.level === null) await alice.permissions.revoke(target);
        else await alice.permissions.grant({ ...target, level: action.level });
        return { status: "changed" };
      }
      assert(app.id !== undefined, "request-exists-before-decision");
      return (await alice.accessRequests.decide(app.id, action.decision)).result;
    } catch (error) {
      if (error instanceof ConflictError) return { status: "conflict" };
      if (error instanceof ValidationError) return { status: "invalid" };
      throw error;
    }
  },
});

function changeGrant(state: State, level: Level | null) {
  if (state.grant === level) return;
  state.changes.push({ before: { level: state.grant }, after: { level } });
  let kind = "access_changed";
  if (level === null) kind = "access_removed";
  else if (state.grant === null) kind = "access_granted";
  state.alerts.push({
    recipient: "requester",
    kind,
    event: "sharing",
    read: false,
  });
  state.grant = level;
}

function sortedAlerts(alerts: readonly Alert[]) {
  return alerts.map((alert) => JSON.stringify(alert)).sort();
}

// Each trial must reach a decision and two replays. The generated levels and intermediate
// requests explore both pending-level conflicts and access granted before the owner decides.
export default test<Action, State, { decisions: typeof decisions }>({
  id: "access-request-decisions",
  hosts: { decisions },
  maxSteps: 8,
  state: () => ({
    step: 0,
    requested: null,
    grant: null,
    status: null,
    alerts: [],
    changes: [],
  }),
  choices({ state }) {
    switch (state.step) {
      case 0:
      case 1:
      case 3:
        return levels.map((level) => choice<Action>({ op: "request", level }));
      case 2:
        return levels.map((level) => choice<Action>({ op: "grant", level }));
      case 4:
        return [null, ...levels].map((level) => choice<Action>({ op: "grant", level }));
      default:
        return [
          choice<Action>({ op: "decide", decision: "approve" }),
          choice<Action>({ op: "decide", decision: "deny" }),
        ];
    }
  },
  act(w, action) {
    w.hosts.decisions.send(action);
  },
  reply({ state }, { action }, result) {
    if (action.op === "request") {
      if (sufficient(state.grant, action.level)) {
        expect(result, "sufficient-access-precedes-pending-conflict").toEqual({
          status: "already_granted",
          sameRequest: false,
        });
      } else if (state.requested !== null && state.requested !== action.level) {
        expect(result, "pending-level-is-immutable").toEqual({ status: "invalid" });
      } else if (state.requested !== null) {
        expect(result, "retry-reuses-pending-request").toEqual({
          status: "pending",
          sameRequest: true,
        });
      } else {
        expect(result, "request-created").toEqual({ status: "pending", sameRequest: true });
        state.requested = action.level;
        state.status = "pending";
        state.alerts.push({
          recipient: "owner",
          kind: "access_requested",
          event: "request",
          read: false,
        });
      }
    } else if (action.op === "grant") {
      expect(result, "owner-can-change-waiting-grant").toEqual({ status: "changed" });
      changeGrant(state, action.level);
    } else if (state.status !== "pending") {
      expect(result, "decision-is-single-use").toEqual({ status: "conflict" });
    } else {
      const approved = action.decision === "approve";
      state.status = approved ? "approved" : "denied";
      expect(result, "first-decision-wins").toEqual({ status: state.status });
      assert(state.requested !== null, "requested-level-known");
      if (approved && !sufficient(state.grant, state.requested)) {
        changeGrant(state, state.requested);
      } else {
        state.alerts.push({
          recipient: "requester",
          kind: approved ? "access_granted" : "access_denied",
          event: "decision",
          read: false,
        });
      }
      state.alerts[0]!.read = true;
    }
    state.step++;
  },
  check({ state, snapshots: { decisions: snapshot } }) {
    expect(snapshot.requests, "one-immutable-request-and-decision-metadata").toEqual(
      state.requested === null || state.status === null
        ? []
        : [
            {
              sameRequest: true,
              level: state.requested,
              status: state.status,
              reason: "Prepare this project.",
              requester: true,
              decidedByOwner: state.status !== "pending",
              decided: state.status !== "pending",
            },
          ],
    );
    expect(
      snapshot.grants,
      "approval-preserves-stronger-access-denial-preserves-current-access",
    ).toEqual(state.grant === null ? [] : [state.grant]);
    expect(snapshot.pending, "only-pending-requests-need-owner-attention").toEqual(
      state.status === "pending" && state.requested
        ? [{ sameRequest: true, level: state.requested }]
        : [],
    );
    expect(
      sortedAlerts(snapshot.alerts),
      "exactly-once-request-sharing-and-decision-alerts",
    ).toEqual(sortedAlerts(state.alerts));
    expect(snapshot.changes, "only-real-grant-changes-produce-sharing-activity").toEqual([
      ...state.changes,
    ]);
  },
});

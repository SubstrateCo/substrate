import { containerAccessGrants } from "../../core/permissions/repository";
import { RepositoryContext, type PermissionLevel } from "../../core/repository-context";
import { AccessDeniedError, ValidationError } from "../../errors";
import { actors, entityGrants } from "../../schema";
import { freshDatabase } from "../../testing/database/database";
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import { eq } from "drizzle-orm";

const people = ["alice", "bob", "outsider"] as const;
const members = ["alice", "bob"] as const;
const levels = ["view", "comment", "edit", "owner"] as const;
type Person = (typeof people)[number];
type Level = PermissionLevel | null;
type Action =
  | {
      op: "share";
      caller: Person;
      target: Person;
      record: "root" | "child";
      level: Level;
    }
  | { op: "bob-active"; active: boolean };
type Outcome = "ok" | "denied" | "inherited" | "last-owner";
type State = { grants: Record<Person, Level>; bobActive: boolean };

async function open() {
  const f = await freshDatabase();
  const repos = {
    alice: f.forActor(f.alice),
    bob: f.forActor(f.bob),
    outsider: f.forActor(f.outsider, f.orgB),
  };
  const root = await repos.alice.projects.create({ name: "Shared container" });
  const child = await repos.alice.tasks.create({
    projectEntityId: root.entityId,
    title: "Inherited child",
  });
  return { f, repos, root: root.entityId, child: child.entityId };
}

type App = Awaited<ReturnType<typeof open>>;

async function access(app: App, person: Person) {
  const { f } = app;
  const ctx = RepositoryContext.forRead(f.db, {
    organizationId: person === "outsider" ? f.orgB : f.orgA,
    actorEntityId: f[person],
  });
  let level: Level = null;
  try {
    level = (await ctx.requireAccess(app.child, "view")).level;
  } catch (error) {
    if (!(error instanceof AccessDeniedError)) throw error;
  }
  let visible = false;
  try {
    const task = await app.repos[person].tasks.get(app.child);
    assert(task.entityId === app.child, "read-returns-inherited-child");
    visible = true;
  } catch (error) {
    if (!(error instanceof AccessDeniedError)) throw error;
  }
  return { level, visible };
}

async function observe(app: App) {
  const { f, root, child } = app;
  const [grants, childGrants, visibility] = await Promise.all([
    containerAccessGrants(f.db, f.orgA, root),
    f.db
      .select({ actorEntityId: entityGrants.actorEntityId })
      .from(entityGrants)
      .where(eq(entityGrants.entityId, child)),
    Promise.all(people.map((person) => access(app, person))),
  ]);
  // Normalize generated IDs and database row order, not the facts being tested.
  const facts = grants.map((grant) => {
    const person = people.find((person) => f[person] === grant.actorEntityId);
    assert(person !== undefined, "grants-only-reference-fixture-actors");
    return { person, level: grant.level, isLastActiveOwner: grant.isLastActiveOwner };
  });
  facts.sort((a, b) => a.person.localeCompare(b.person));
  return { facts, childGrants: childGrants.length, visibility };
}

const sharing = host<App, Action, Outcome, Awaited<ReturnType<typeof observe>>>({
  open,
  observe,
  async act(app, action) {
    if (action.op === "bob-active") {
      // A trusted fixture change exercises retained grants for inactive owners.
      await app.f.db
        .update(actors)
        .set({ disabledAt: action.active ? null : new Date("2026-01-01T00:00:00Z") })
        .where(eq(actors.entityId, app.f.bob));
      return "ok";
    }
    const input = {
      entityId: app[action.record],
      actorEntityId: app.f[action.target],
    };
    try {
      const permissions = app.repos[action.caller].permissions;
      if (action.level === null) await permissions.revoke(input);
      else await permissions.grant({ ...input, level: action.level });
      return "ok";
    } catch (error) {
      if (error instanceof AccessDeniedError) return "denied";
      if (error instanceof ValidationError) {
        if (error.message === "This record inherits its access. Share its parent instead.")
          return "inherited";
        if (error.message === "Cannot remove or downgrade the last owner.") return "last-owner";
      }
      throw error;
    }
  },
});

function active(state: State, person: Person) {
  return person !== "outsider" && (person !== "bob" || state.bobActive);
}

function owners(state: State) {
  return members.filter((person) => active(state, person) && state.grants[person] === "owner");
}

function outcome(state: State, action: Action): Outcome {
  if (action.op === "bob-active") return "ok";
  if (!active(state, action.caller) || state.grants[action.caller] !== "owner") return "denied";
  if (action.record === "child") return "inherited";
  if (action.level !== null && !active(state, action.target)) return "denied";
  if (
    state.grants[action.target] === "owner" &&
    action.level !== "owner" &&
    !owners(state).some((person) => person !== action.target)
  )
    return "last-owner";
  return "ok";
}

export default test<Action, State, { sharing: typeof sharing }>({
  id: "sharing-inherited-grants",
  hosts: { sharing },
  // Sequential histories let every rejected write and ownership transfer be checked immediately.
  maxSteps: 12,
  state: () => ({ grants: { alice: "owner", bob: null, outsider: null }, bobActive: true }),
  choices({ state }) {
    const actions: Action[] = [];
    for (const caller of people) {
      if (!active(state, caller) || state.grants[caller] !== "owner") {
        actions.push(
          { op: "share", caller, target: caller, record: "root", level: "owner" },
          { op: "share", caller, target: owners(state)[0]!, record: "root", level: null },
        );
        continue;
      }
      for (const target of members) {
        // Includes grants, changes, no-ops, revocations, self-demotion and self-revocation.
        for (const level of [...levels, null])
          actions.push({ op: "share", caller, target, record: "root", level });
      }
    }
    for (const caller of owners(state)) {
      actions.push(
        { op: "share", caller, target: "bob", record: "child", level: "owner" },
        { op: "share", caller, target: caller, record: "child", level: null },
        { op: "share", caller, target: "outsider", record: "root", level: "view" },
      );
    }
    // Never disable the only active owner; later grant operations must preserve that invariant.
    if (!state.bobActive || state.grants.alice === "owner")
      actions.push({ op: "bob-active", active: !state.bobActive });
    return actions.map((action) => choice<Action>(action));
  },
  act(w, action) {
    w.hosts.sharing.send(action);
  },
  reply({ state }, sent, result) {
    const action = sent.action;
    const expected = outcome(state, action);
    expect(result, "sharing-command-matches-independent-model").toEqual(expected);
    if (expected !== "ok") return;
    if (action.op === "bob-active") state.bobActive = action.active;
    else state.grants[action.target] = action.level;
  },
  check({ state, snapshots: { sharing } }) {
    const activeOwners = owners(state);
    assert(activeOwners.length > 0, "container-retains-active-owner");
    expect(sharing.facts, "grants-and-last-active-owner-facts").toEqual(
      people.flatMap((person) => {
        const level = state.grants[person];
        return level === null
          ? []
          : [
              {
                person,
                level,
                isLastActiveOwner:
                  level === "owner" && !activeOwners.some((owner) => owner !== person),
              },
            ];
      }),
    );
    expect(sharing.childGrants, "child-never-acquires-direct-grants").toEqual(0);
    expect(sharing.visibility, "child-inherits-current-container-access").toEqual(
      people.map((person) => {
        const level = active(state, person) ? state.grants[person] : null;
        return { level, visible: level !== null };
      }),
    );
  },
});

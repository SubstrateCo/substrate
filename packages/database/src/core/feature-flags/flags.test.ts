import type { FlagChange } from "@substrate/contracts/feature-flags";

import { ConflictError, ValidationError } from "../../errors";
import { setupDatabase } from "../../testing/database/database";
import { recordQueries } from "../../testing/queries";
import { rejection } from "../../testing/rejection";
import { member } from "../organizations/schema";
import { readFlags, flagDetail, listFlags } from "./reads";
import { changeFlag } from "./write";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const key = "tasks.timeline";
const operator = { id: "alice", email: "alice@example.com" };
const create = {
  action: "create",
  name: "Timeline",
  description: "",
  defaultEnabled: false,
} as const;
const write = (change: FlagChange) =>
  changeFlag(f.db, key, { expectedUserId: operator.id, reason: "Pilot", change }, operator);
const override = (userId: string | null, enabled: boolean | null) =>
  write({ action: "override", organizationId: f.orgA, userId, enabled });
const read = (userId = "alice", organizationId = f.orgA) =>
  readFlags(f.db, { organizationId, userId });

test("one query resolves member > organization > default, including explicit false and inheritance", async () => {
  await write(create);
  await f.db.insert(member).values({ id: "second", userId: "alice", organizationId: f.orgB });
  await override(null, true);
  const saved = await override("alice", false);
  expect(saved.hints).toEqual([
    { audience: ["actor", f.orgA, f.alice], domain: "organization", scope: "feature-flags" },
  ]);
  const { db, queries } = recordQueries();
  expect(await readFlags(db, { organizationId: f.orgA, userId: "alice" })).toEqual({
    [key]: false,
  });
  expect(queries).toHaveLength(1);
  expect(await read("bob")).toEqual({ [key]: true });
  expect(await read("alice", f.orgB)).toEqual({ [key]: false });
  await override("alice", null);
  expect(await read()).toEqual({ [key]: true });
  await override(null, null);
  expect(await read()).toEqual({ [key]: false });
  expect((await flagDetail(f.db, key)).history).toContainEqual(
    expect.objectContaining({
      targetUserId: "alice",
      before: { enabled: false },
      after: null,
      operatorEmail: operator.email,
    }),
  );
});

test("bad membership and duplicate keys roll back without audit writes; leaving clears an override", async () => {
  await write(create);
  expect(await rejection(write(create))).toBeInstanceOf(ConflictError);
  expect(await rejection(override("outsider", true))).toBeInstanceOf(ValidationError);
  expect((await flagDetail(f.db, key)).history).toHaveLength(1);
  await override("bob", true);
  expect(await read("bob")).toEqual({ [key]: true });
  await f.db.delete(member).where(eq(member.userId, "bob"));
  expect((await flagDetail(f.db, key)).users).toEqual([]);
});

test("stale edits cannot change the saved rollout while a flag is archived", async () => {
  await write(create);
  await write({ action: "archive" });
  const edit = write({ ...create, action: "update", defaultEnabled: true });
  expect(await rejection(edit)).toBeInstanceOf(ConflictError);
  expect(await rejection(override(null, true))).toBeInstanceOf(ConflictError);
  expect((await flagDetail(f.db, key)).history).toHaveLength(2);
  await write({ action: "restore" });
  expect(await read()).toEqual({ [key]: false });
});

test("archive overrides all assignments, restore preserves them, delete clears them", async () => {
  await write(create);
  await override(null, true);
  await override("bob", false);
  expect(await rejection(write({ action: "delete" }))).toBeInstanceOf(ConflictError);
  await write({ action: "archive" });
  expect(await read()).toEqual({});
  await write({ action: "restore" });
  expect(await read()).toEqual({ [key]: true });
  await write({ action: "archive" });
  await write({ action: "delete" });
  expect(await listFlags(f.db)).toEqual([]);
  expect(await flagDetail(f.db, key)).toMatchObject({
    organizations: [],
    users: [],
    history: expect.arrayContaining([expect.objectContaining({ action: "delete" })]),
  });
});

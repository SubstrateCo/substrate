import { STORAGE_BYTES_PER_MEMBER } from "@substrate/contracts/files/input";

import { ConflictError, StorageQuotaExceededError } from "../../errors";
import { freshDatabase } from "../../testing/database/database";
import { createStorageRepository } from "./repository";
import { organizationStorage, storedFiles } from "./schema";
import { choice, expect, host, test } from "@anomaly/tear/mbt";

const sizes = [4, 5, 3];
const remaining = 7;
const baseline = 2 * STORAGE_BYTES_PER_MEMBER - remaining;
type Action = { op: "complete" | "delete"; index: number } | { op: "prune" };
type State = ("pending" | "stored" | "deleted")[];

async function open() {
  const { db, orgA } = await freshDatabase();
  const scope = { userId: "alice", organizationId: orgA };
  const repo = createStorageRepository(db);
  const tickets = [];
  for (const size of sizes)
    tickets.push(
      await repo.createUpload(
        scope,
        { purpose: "file", filename: "note.txt", contentType: "text/plain", size },
        crypto.randomUUID(),
        new Date(Date.now() + 60_000),
      ),
    );
  // Other uploads filled most of the workspace after admission.
  await db.insert(organizationStorage).values({ organizationId: orgA, usedBytes: baseline });
  return { db, repo, tickets, scope };
}

type Snapshot = { bytes: number; files: number[] };
const storage = host<Awaited<ReturnType<typeof open>>, Action, string, Snapshot>({
  open,
  async act({ repo, tickets, scope }, action) {
    if (action.op === "prune") {
      await repo.pruneUnusedFiles(new Date(Date.now() + 1000));
      return "ok";
    }
    const { id, size, contentType } = tickets[action.index]!;
    try {
      if (action.op === "delete") await repo.deleteFile(scope, id);
      else
        await repo.complete(scope, id, {
          size,
          contentType,
          objectKey: `objects/${id}`,
          sha256: "a".repeat(64),
        });
      return "ok";
    } catch (error) {
      if (error instanceof ConflictError) return "deleted";
      if (error instanceof StorageQuotaExceededError) return "full";
      throw error;
    }
  },
  async observe({ db, repo, scope, tickets }) {
    const rows = await db.select({ id: storedFiles.id }).from(storedFiles);
    return {
      bytes: (await repo.usage(scope)).usedBytes - baseline,
      files: rows
        .map(({ id }) => tickets.findIndex((ticket) => ticket.id === id))
        .sort((a, b) => a - b),
    };
  },
});

const bytes = (state: Readonly<State>) =>
  state.reduce((sum, status, i) => sum + (status === "stored" ? sizes[i]! : 0), 0);

export default test<Action, State, { storage: typeof storage }>({
  id: "storage-quota-retries",
  hosts: { storage },
  maxSteps: 12,
  state: () => sizes.map(() => "pending" as const),
  choices({ state }) {
    const options = state.map((_, index) => choice<Action>({ op: "complete", index }));
    for (const [index, status] of state.entries())
      if (status === "stored") options.push(choice<Action>({ op: "delete", index }));
    if (state.includes("stored")) options.push(choice<Action>({ op: "prune" }));
    return options;
  },
  act(w, action) {
    w.hosts.storage.send(action);
  },
  reply({ state }, { action }, result) {
    if (action.op === "prune") {
      for (const [i, status] of state.entries()) if (status === "stored") state[i] = "deleted";
    } else {
      const i = action.index;
      if (state[i] === "deleted") return expect(result, "no-resurrection").toEqual("deleted");
      if (state[i] === "pending" && bytes(state) + sizes[i]! > remaining)
        return expect(result, "quota").toEqual("full");
      state[i] = action.op === "delete" ? "deleted" : "stored";
    }
    expect(result, "accepted").toEqual("ok");
  },
  check({ state, snapshots }) {
    expect(snapshots.storage, "charged-once").toEqual({
      bytes: bytes(state),
      files: state.flatMap((status, i) => (status === "stored" ? [i] : [])),
    });
  },
});

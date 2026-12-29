import { createFolder } from "@substrate/contracts/files/library";

import { AccessDeniedError, ConflictError } from "../../../errors";
import { entities } from "../../../schema";
import { ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { dmToolsFixture } from "../../../testing/agent-work/mcp";
import { freshDatabase } from "../../../testing/database/database";
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import { eq } from "drizzle-orm";

async function open() {
  const f = await freshDatabase();
  const fixture = await dmToolsFixture(f);
  const library = f.forActor(f.alice).library;
  const { entityId } = await library.createFolder(
    createFolder.parse({ requestId: crypto.randomUUID(), name: "Parent" }),
  );
  const proposal = await fixture.pending("delete_records", {
    requestId: crypto.randomUUID(),
    recordType: "file_folder",
    recordIds: [entityId],
  });
  const work = await ownerAgentWork(f.db, fixture.owner);
  return { db: f.db, library, entityId, work, proposal };
}

type Action = { op: "approve" | "add" };
type State = { deleted: boolean; children: number };
const folders = host<Awaited<ReturnType<typeof open>>, Action, string, State>({
  open,
  async act({ library, entityId, work, proposal }, { op }) {
    try {
      if (op === "approve") return (await work.approveProposal(proposal)).result.outcome.status;
      const requestId = crypto.randomUUID();
      await library.createFolder(
        createFolder.parse({ requestId, name: requestId, parentFolderId: entityId }),
      );
      return "created";
    } catch (error) {
      if (error instanceof ConflictError || error instanceof AccessDeniedError) return "refused";
      throw error;
    }
  },
  async observe({ db, entityId }) {
    const rows = await db
      .select({ id: entities.entityId, deleted: entities.deletedAt })
      .from(entities)
      .where(eq(entities.accessEntityId, entityId));
    return {
      deleted: rows.find((row) => row.id === entityId)!.deleted !== null,
      children: rows.filter((row) => row.id !== entityId && !row.deleted).length,
    };
  },
});

export default test<Action, State, { folders: typeof folders }>({
  id: "folder-delete-approval",
  hosts: { folders },
  concurrency: 2,
  maxSteps: 5,
  state: () => ({ deleted: false, children: 0 }),
  choices: () => [choice<Action>({ op: "approve" }), choice<Action>({ op: "add" })],
  act(w, action) {
    w.hosts.folders.send(action);
  },
  reply({ state }, sent, result) {
    if (result === "created") state.children++;
    if (result === "executed") {
      assert(!state.deleted, "delete-once");
      state.deleted = true;
    }
  },
  check({ snapshots, state }) {
    assert(!state.deleted || state.children === 0, "no-orphaned-children");
    expect(snapshots.folders, "preserve-committed-folders").toEqual(state);
  },
});

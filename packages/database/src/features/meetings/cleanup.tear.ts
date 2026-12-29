import { freshDatabase } from "../../testing/database/database";
import {
  claimRetiredMeetingCleanup,
  createMeetingRepository,
  finishMeetingCleanup,
} from "./repository";
import { meetingConnections } from "./schema";
import { choice, expect, host, test } from "@anomaly/tear/mbt";
import { eq } from "drizzle-orm";

async function open() {
  const f = await freshDatabase();
  const { id } = await f
    .messaging("alice")
    .createConversation({ kind: "channel", name: "Cleanup" });
  const meetings = createMeetingRepository(f.db, { userId: "alice", organizationId: f.orgA });
  const joined = await meetings.join(id);
  const [connection] = await f.db
    .insert(meetingConnections)
    .values({
      organizationId: f.orgA,
      endpointId: joined.participantId,
      direction: "send",
      retiredAt: new Date(),
      providerSessionId: "retired",
    })
    .returning();
  return { db: f.db, id: connection!.id, claims: 0 };
}

type Action = { op: "claim" | "finish" };
type Snapshot = { claims: number; gone: boolean };
const cleanup = host<Awaited<ReturnType<typeof open>>, Action, null, Snapshot>({
  open,
  async act(app, action) {
    if (action.op === "finish") await finishMeetingCleanup(app.db, app.id, [], true);
    else if ((await claimRetiredMeetingCleanup(app.db, [app.id])).has(app.id)) app.claims++;
    return null;
  },
  async observe({ db, id, claims }) {
    const [row] = await db.select().from(meetingConnections).where(eq(meetingConnections.id, id));
    return { claims, gone: row!.providerSessionId === null };
  },
});

export default test<Action, { finished: boolean }, { cleanup: typeof cleanup }>({
  id: "meeting-retired-cleanup",
  hosts: { cleanup },
  concurrency: 2,
  maxSteps: 5,
  state: () => ({ finished: false }),
  choices({ snapshots }) {
    const actions = [choice<Action>({ op: "claim" })];
    if (snapshots.cleanup.claims && !snapshots.cleanup.gone)
      actions.push(choice<Action>({ op: "finish" }));
    return actions;
  },
  act(w, action) {
    w.hosts.cleanup.send(action);
  },
  reply(w, sent) {
    if (sent.action.op === "finish") w.state.finished = true;
  },
  check({ snapshots, state, step }) {
    if (step)
      expect(snapshots.cleanup, "one-owner-even-after-completion").toEqual({
        claims: 1,
        gone: state.finished,
      });
  },
});

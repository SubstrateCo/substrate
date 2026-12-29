import { freshDatabase } from "../../testing/database/database";
import { createMeetingRepository, sweepMeetingState } from "./repository";
import { meetingCalls, meetingEndpoints } from "./schema";
import { choice, expect, host, test } from "@anomaly/tear/mbt";

async function open() {
  const f = await freshDatabase();
  const { id } = await f.messaging("alice").createConversation({
    kind: "channel",
    name: "Sweep",
    private: true,
    emails: ["bob@example.com"],
  });
  const meetings = createMeetingRepository(f.db, { userId: "alice", organizationId: f.orgA });
  const joined = await meetings.join(id);
  const [call] = await f.db.select().from(meetingCalls);
  return {
    db: f.db,
    version: call!.version,
    heartbeat: () =>
      meetings.heartbeat({
        organizationId: f.orgA,
        conversationId: id,
        callId: joined.snapshot.call!.id,
        participantId: joined.participantId,
        receiveAudio: false,
        receiveVideo: false,
        receiveScreen: false,
        sources: { microphone: false, camera: false, screen: false },
        demands: [],
      }),
  };
}

type Action = { op: "sweep" | "heartbeat" };
const room = host<Awaited<ReturnType<typeof open>>, Action, null, number>({
  open,
  async act({ db, heartbeat }, action) {
    if (action.op === "heartbeat") await heartbeat();
    else await Array.fromAsync(sweepMeetingState(db));
    return null;
  },
  async observe({ db, version }) {
    const [call] = await db.select().from(meetingCalls);
    const [endpoint] = await db.select().from(meetingEndpoints);
    return call!.endedAt || endpoint!.endedAt ? -1 : call!.version - version;
  },
});

export default test<Action, { beats: number }, { room: typeof room }>({
  id: "meeting-live-sweep",
  hosts: { room },
  concurrency: 2,
  maxSteps: 5,
  state: () => ({ beats: 0 }),
  choices: () => [choice<Action>({ op: "sweep" }), choice<Action>({ op: "heartbeat" })],
  act(w, action) {
    w.hosts.room.send(action);
  },
  reply(w, sent) {
    if (sent.action.op === "heartbeat") w.state.beats++;
  },
  check({ snapshots, state }) {
    expect(snapshots.room, "only-heartbeats-advance-live-call").toEqual(state.beats);
  },
});

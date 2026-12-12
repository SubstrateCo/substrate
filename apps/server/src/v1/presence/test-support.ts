import type { PresenceState } from "@substrate/contracts/presence";
import type { RealtimeEvent } from "@substrate/contracts/realtime";
import { resolveReceiver } from "@substrate/database/realtime";

import { createMessagingService } from "../../../../../packages/database/src/features/messaging/service";
import { createSharingService } from "../../../../../packages/database/src/features/messaging/sharing/service";
import type { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { connectOrganizations } from "../../../../../packages/database/src/testing/messaging";
import { createPresenceRealtime } from "./realtime";
import type { PresenceStore } from "./store/store";
import type { PresenceInterests } from "./subscription";

type Fixture = ReturnType<typeof setupDatabase>;

export async function presenceFixture(f: Fixture, interests?: PresenceInterests) {
  await f.verifyEmails();
  const alice = { userId: "alice", organizationId: f.orgA };
  const outsider = { userId: "outsider", organizationId: f.orgB };
  const host = createMessagingService(f.db, alice);
  const sharing = createSharingService(f.db, alice);
  const channel = await host.createConversation({
    kind: "channel",
    name: "Presence",
    private: false,
  });
  await connectOrganizations(f.db, f.orgA, f.orgB);
  await sharing.shareWithOrganization(channel.id, f.orgB);
  await host.addMembers(channel.id, ["outside@example.com"]);
  let state: PresenceState = "active";
  let mutations = 0;
  const store: PresenceStore = {
    desktopActive: async () => false,
    topic: "test",
    async mutate() {
      mutations++;
      return state;
    },
    sweep: async () => {},
    close() {},
  };
  const manager = createPresenceRealtime(f.db, store, interests);
  const events: RealtimeEvent[] = [];
  let failures = 0;
  const identity = await resolveReceiver(f.db, alice);
  if (!identity) throw new Error("Missing receiver");
  await manager.open(
    "alice",
    identity,
    (event) => events.push(event),
    () => {
      failures++;
    },
  );
  return {
    alice,
    outsider,
    manager,
    events,
    sharing,
    channel,
    store,
    setState(value: typeof state) {
      state = value;
    },
    get failures() {
      return failures;
    },
    get mutations() {
      return mutations;
    },
  };
}

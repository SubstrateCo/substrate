import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError } from "../../../errors";
import { setupDatabase } from "../../../testing/database/database";
import { raceCommit } from "../../../testing/locks";
import { rejection } from "../../../testing/rejection";
import { moveMessages } from "../messages/editing/message-moves";
import { expect, test } from "bun:test";

const f = setupDatabase();

test.each(["transfer", "promotion"])(
  "a pending %s invalidates an explicit read at the old location",
  async (operation) => {
    const alice = f.messaging("alice");
    const bob = f.messaging("bob");
    const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
    const channel = await alice.createConversation({ kind: "channel", name: "Launch" });
    await bob.joinConversation(channel.id);
    const root = await alice.sendMessage(channel.id, "Plan");
    const message =
      operation === "transfer" ? root : await alice.sendMessage(channel.id, "Reply", root.id);
    const destination = operation === "transfer" ? dm.id : channel.id;

    const read = raceCommit(
      (tx) =>
        moveMessages(
          new RepositoryContext(tx, { organizationId: f.orgA, actorEntityId: f.alice }),
          { userId: "alice", organizationId: f.orgA },
          { messageIds: [message.id], to: "top_level", conversationId: destination },
        ),
      () => bob.markRead(channel.id, message.id),
    );
    expect(await rejection(read)).toBeInstanceOf(AccessDeniedError);
    expect(await bob.unreadMessageIds()).toContain(message.id);
    await bob.markRead(destination, message.id);
    expect(await bob.unreadMessageIds()).not.toContain(message.id);
  },
);

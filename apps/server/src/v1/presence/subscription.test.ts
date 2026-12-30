import { environment } from "../../environment";
import type { PresencePublication } from "./store/store";
import { createPresenceSubscription } from "./subscription";
import { RedisClient } from "bun";
import { expect, test } from "bun:test";

test("presence fanout subscribes only to interested users, reference counts local watches and keeps preference channels separate", async () => {
  const topic = `${environment.realtimeChannel}:presence-subscription-test:${crypto.randomUUID()}`;
  const first: PresencePublication[] = [];
  const second: PresencePublication[] = [];
  const receivedState = Promise.withResolvers<PresencePublication>();
  const receivedPreferences = Promise.withResolvers<PresencePublication>();
  const a = createPresenceSubscription(
    topic,
    async (event) => {
      first.push(event);
      receivedState.resolve(event);
    },
    () => {},
  );
  const b = createPresenceSubscription(
    topic,
    async (event) => {
      second.push(event);
      receivedPreferences.resolve(event);
    },
    () => {},
  );
  const publisher = new RedisClient(environment.valkeyURL);
  await publisher.connect();
  const state = `${topic}:state:target`;
  const preferences = `${topic}:preferences:target`;
  async function subscribers(channel: string) {
    const result = await publisher.send("PUBSUB", ["NUMSUB", channel]);
    if (!Array.isArray(result)) throw new Error("Missing subscription counts");
    return Number(result[1]);
  }
  try {
    await Promise.all([a.start(), b.start()]);
    expect(await subscribers(state)).toBe(0);
    await Promise.all([
      a.retain("target", "state"),
      a.release("target", "state"),
      a.retain("target", "state"),
      a.retain("target", "state"),
    ]);
    await b.retain("other", "state");
    await b.retain("target", "preferences");
    expect(await subscribers(state)).toBe(1);
    expect(await subscribers(preferences)).toBe(1);
    expect(
      await publisher.publish(
        state,
        JSON.stringify({
          type: "state",
          userId: "target",
          state: "active",
        }),
      ),
    ).toBe(1);
    expect(await receivedState.promise).toEqual({
      type: "state",
      userId: "target",
      state: "active",
    });
    expect(second).toEqual([]);
    await publisher.publish(
      preferences,
      JSON.stringify({
        type: "preferences",
        userId: "target",
        organizationId: null,
      }),
    );
    expect(await receivedPreferences.promise).toEqual({
      type: "preferences",
      userId: "target",
      organizationId: null,
    });
    expect(first).toEqual([{ type: "state", userId: "target", state: "active" }]);
    await a.release("target", "state");
    expect(await subscribers(state)).toBe(1);
    await Promise.all([
      a.release("target", "state"),
      a.retain("target", "state"),
      a.release("target", "state"),
    ]);
    expect(await subscribers(state)).toBe(0);
    await b.release("target", "preferences");
    expect(await subscribers(preferences)).toBe(0);
    expect(await subscribers(`${topic}:state:other`)).toBe(1);
    await b.release("other", "state");
    expect(await subscribers(`${topic}:state:other`)).toBe(0);
  } finally {
    await a.stop();
    await b.stop();
    publisher.close();
  }
});

test.each(["malformed", "rejected"] as const)(
  "a %s publication attempt reconnects and restores every retained interest",
  async (failure) => {
    const topic = `${environment.realtimeChannel}:presence-reconnect-test:${crypto.randomUUID()}`;
    const reconnected = Promise.withResolvers<void>();
    const disconnected = Promise.withResolvers<void>();
    const state = Promise.withResolvers<PresencePublication>();
    const preferences = Promise.withResolvers<PresencePublication>();
    let ready = 0;
    let rejectNext = failure === "rejected";
    const subscription = createPresenceSubscription(
      topic,
      async (publication) => {
        if (rejectNext) {
          rejectNext = false;
          throw new Error("Receiver unavailable");
        }
        if (publication.type === "state") state.resolve(publication);
        else preferences.resolve(publication);
      },
      (available) => {
        if (available) {
          if (++ready === 2) reconnected.resolve();
        } else if (ready) disconnected.resolve();
      },
    );
    const publisher = new RedisClient(environment.valkeyURL);
    await publisher.connect();
    try {
      await subscription.start();
      await subscription.retain("target", "state");
      await subscription.retain("target", "preferences");
      await subscription.retain("temporary", "state");
      const current = { type: "state", userId: "target", state: "away" } as const;
      await publisher.publish(
        `${topic}:state:target`,
        failure === "malformed" ? "not JSON" : JSON.stringify(current),
      );
      await disconnected.promise;
      await subscription.release("temporary", "state");
      await expect(subscription.retain("target", "state")).rejects.toThrow(
        "Presence subscription unavailable",
      );
      await subscription.release("target", "state");
      await reconnected.promise;
      expect(
        await publisher.publish(
          `${topic}:state:temporary`,
          JSON.stringify({ ...current, userId: "temporary" }),
        ),
      ).toBe(0);
      expect(await publisher.publish(`${topic}:state:target`, JSON.stringify(current))).toBe(1);
      const changed = { type: "preferences", userId: "target", organizationId: null } as const;
      expect(await publisher.publish(`${topic}:preferences:target`, JSON.stringify(changed))).toBe(
        1,
      );
      expect(await state.promise).toEqual(current);
      expect(await preferences.promise).toEqual(changed);
    } finally {
      await subscription.stop();
      publisher.close();
    }
  },
);

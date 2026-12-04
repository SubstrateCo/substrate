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
    await a.retain("target", "state");
    await a.retain("target", "state");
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
    // NUMSUB is a product-level check: an uninterested server never receives the payload.
    await a.release("target", "state");
    expect(await subscribers(state)).toBe(1);
    await a.release("target", "state");
    expect(await subscribers(state)).toBe(0);
    await b.release("target", "preferences");
    expect(await subscribers(preferences)).toBe(0);
    expect(await subscribers(`${topic}:state:other`)).toBe(1);
    await b.release("other", "state");
    expect(await subscribers(`${topic}:state:other`)).toBe(0);
  } finally {
    a.stop();
    b.stop();
    publisher.close();
  }
});

import {
  SPEAKING_ENTER_THRESHOLD,
  SPEAKING_EXIT_THRESHOLD,
  SPEAKING_HANGOVER_MS,
  SPEAKING_SAMPLE_INTERVAL_MS,
  SpeakingActivityTracker,
  createSpeakingStore,
} from "./speaking";
import type { SpeakingAudioReading } from "./types";
import { afterEach, describe, expect, jest, test } from "bun:test";

afterEach(() => {
  jest.useRealTimers();
});

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
}

describe("SpeakingActivityTracker", () => {
  test("ignores steady background noise below enter threshold even if above exit threshold", () => {
    const tracker = new SpeakingActivityTracker();
    for (let t = 0; t <= 3_000; t += SPEAKING_SAMPLE_INTERVAL_MS) {
      expect(tracker.sample(0.025, t)).toBe(false);
    }
  });

  test("turns on promptly, holds through brief pauses via hysteresis, and clears after hangover", () => {
    const tracker = new SpeakingActivityTracker();
    expect(tracker.sample(SPEAKING_ENTER_THRESHOLD, 0)).toBe(true);

    // Mid-sentence dip above exitThreshold stays lit without starting hangover.
    expect(tracker.sample(SPEAKING_EXIT_THRESHOLD, 300)).toBe(true);
    expect(tracker.sample(SPEAKING_EXIT_THRESHOLD, 1_500)).toBe(true);

    // Pause shorter than hangoverMs keeps ring steady.
    expect(tracker.sample(0, 1_650)).toBe(true);
    expect(tracker.sample(0, 1_650 + SPEAKING_HANGOVER_MS - 150)).toBe(true);
    expect(tracker.sample(SPEAKING_EXIT_THRESHOLD, 1_650 + SPEAKING_HANGOVER_MS - 50)).toBe(true);

    // Silence lasting hangoverMs clears promptly instead of lingering for seconds.
    expect(tracker.sample(0, 2_500)).toBe(true);
    expect(tracker.sample(0, 2_500 + SPEAKING_HANGOVER_MS - 150)).toBe(true);
    expect(tracker.sample(0, 2_500 + SPEAKING_HANGOVER_MS)).toBe(false);
  });
});

describe("createSpeakingStore", () => {
  test("notifies only the participant whose speaking state changed and clears promptly after hangover", async () => {
    jest.useFakeTimers();
    let aliceEnergy = 0;
    let bobEnergy = 0;
    let duration = 0;
    let aliceRms = 0;
    let bobRms = 0;
    let polls = 0;

    const store = createSpeakingStore({
      sampleSpeakingSources: async (): Promise<SpeakingAudioReading[]> => {
        polls += 1;
        const dt = SPEAKING_SAMPLE_INTERVAL_MS / 1_000;
        duration += dt;
        aliceEnergy += aliceRms * aliceRms * dt;
        bobEnergy += bobRms * bobRms * dt;
        return [
          { direction: "send", trackId: "local-mic", energy: aliceEnergy, duration },
          {
            direction: "receive",
            participantId: "bob",
            trackId: "bob-mic",
            energy: bobEnergy,
            duration,
          },
        ];
      },
    });

    let aliceNotifies = 0;
    let bobNotifies = 0;
    store.subscribeParticipant("alice", () => {
      aliceNotifies += 1;
    });
    store.subscribeParticipant("bob", () => {
      bobNotifies += 1;
    });

    store.sync({
      active: true,
      localParticipantId: "alice",
      unmutedParticipantIds: ["alice", "bob"],
    });
    await flush();

    // Baseline establishes false for both participants once.
    expect(store.get("alice")).toBe(false);
    expect(store.get("bob")).toBe(false);
    expect(aliceNotifies).toBe(1);
    expect(bobNotifies).toBe(1);

    // 1.5 s (10 ticks) of silence triggers 0 notifications.
    for (let i = 0; i < 10; i++) {
      jest.advanceTimersByTime(SPEAKING_SAMPLE_INTERVAL_MS);
      await flush();
    }
    expect(aliceNotifies).toBe(1);
    expect(bobNotifies).toBe(1);

    // Alice speaks: ONLY Alice is notified; Bob receives 0 notifications.
    aliceRms = 0.12;
    jest.advanceTimersByTime(SPEAKING_SAMPLE_INTERVAL_MS);
    await flush();
    expect(store.get("alice")).toBe(true);
    expect(store.get("bob")).toBe(false);
    expect(aliceNotifies).toBe(2);
    expect(bobNotifies).toBe(1);

    // Continuous speech (10 ticks) emits 0 extra notifications.
    for (let i = 0; i < 10; i++) {
      jest.advanceTimersByTime(SPEAKING_SAMPLE_INTERVAL_MS);
      await flush();
    }
    expect(aliceNotifies).toBe(2);
    expect(bobNotifies).toBe(1);

    // Alice stops speaking: holds during hangover, clears cleanly once hangoverMs elapses.
    aliceRms = 0;
    const hangoverTicks = Math.ceil(SPEAKING_HANGOVER_MS / SPEAKING_SAMPLE_INTERVAL_MS);
    for (let i = 0; i < hangoverTicks; i++) {
      jest.advanceTimersByTime(SPEAKING_SAMPLE_INTERVAL_MS);
      await flush();
    }
    expect(store.get("alice")).toBe(true);
    jest.advanceTimersByTime(SPEAKING_SAMPLE_INTERVAL_MS);
    await flush();
    expect(store.get("alice")).toBe(false);
    expect(aliceNotifies).toBe(3);
    expect(bobNotifies).toBe(1);

    // Pausing when hidden stops polling completely (0 polls while inactive).
    const pollsBeforeHide = polls;
    store.sync({
      active: false,
      localParticipantId: "alice",
      unmutedParticipantIds: ["alice", "bob"],
    });
    jest.advanceTimersByTime(10_000);
    await flush();
    expect(polls).toBe(pollsBeforeHide);
    expect(store.get("alice")).toBeUndefined();
    expect(store.get("bob")).toBeUndefined();

    store.dispose();
  });

  test("clears speaking immediately on mute and discards late in-flight stats after deactivation", async () => {
    jest.useFakeTimers();
    const pending = Promise.withResolvers<SpeakingAudioReading[]>();
    let call = 0;
    const store = createSpeakingStore({
      sampleSpeakingSources: () => {
        call += 1;
        if (call === 1)
          return Promise.resolve([
            { direction: "send", trackId: "mic", energy: 0, duration: 0.15 },
          ]);
        if (call === 2)
          return Promise.resolve([
            { direction: "send", trackId: "mic", energy: 0.01, duration: 0.3 },
          ]);
        return pending.promise;
      },
    });

    store.sync({ active: true, localParticipantId: "alice", unmutedParticipantIds: ["alice"] });
    await flush();
    jest.advanceTimersByTime(SPEAKING_SAMPLE_INTERVAL_MS);
    await flush();
    expect(store.get("alice")).toBe(true);

    // Start an in-flight read, then mute Alice before it resolves.
    jest.advanceTimersByTime(SPEAKING_SAMPLE_INTERVAL_MS);
    store.sync({ active: true, localParticipantId: "alice", unmutedParticipantIds: [] });
    expect(store.get("alice")).toBeUndefined();

    // Resolving the stale read cannot revive Alice's speaking state.
    pending.resolve([{ direction: "send", trackId: "mic", energy: 0.05, duration: 0.45 }]);
    await flush();
    expect(store.get("alice")).toBeUndefined();

    store.dispose();
  });

  test("resets cleanly on counter rollback and missing audio counters", async () => {
    jest.useFakeTimers();
    const responses: SpeakingAudioReading[][] = [
      [{ direction: "receive", participantId: "bob", trackId: "bob-mic", energy: 1, duration: 10 }],
      [
        {
          direction: "receive",
          participantId: "bob",
          trackId: "bob-mic",
          energy: 1.01,
          duration: 10.15,
        },
      ],
      // Counter reset (e.g. decoder restart) must not compute negative energy or stay stuck.
      [
        {
          direction: "receive",
          participantId: "bob",
          trackId: "bob-mic",
          energy: 0.001,
          duration: 0.15,
        },
      ],
      // Missing counters mark voice activity unavailable rather than stuck true.
      [{ direction: "receive", participantId: "bob", trackId: "bob-mic" }],
    ];
    let index = 0;
    const store = createSpeakingStore({
      sampleSpeakingSources: async () => responses[index++] ?? [],
    });

    store.sync({ active: true, localParticipantId: "me", unmutedParticipantIds: ["bob"] });
    await flush();
    expect(store.get("bob")).toBe(false);

    jest.advanceTimersByTime(SPEAKING_SAMPLE_INTERVAL_MS);
    await flush();
    expect(store.get("bob")).toBe(true);

    jest.advanceTimersByTime(SPEAKING_SAMPLE_INTERVAL_MS);
    await flush();
    expect(store.get("bob")).toBe(false);

    jest.advanceTimersByTime(SPEAKING_SAMPLE_INTERVAL_MS);
    await flush();
    expect(store.get("bob")).toBeUndefined();

    store.dispose();
  });
});

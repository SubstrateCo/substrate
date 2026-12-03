import { createSoundLifecycle, type MeetingAudioStatus, type SoundPattern } from "./lifecycle";
import { expect, test } from "bun:test";

function setup() {
  let now = 0;
  let status: MeetingAudioStatus = "ready";
  let finishActivation: (() => void) | undefined;
  const sounds: SoundPattern[] = [];
  let stops = 0;
  const tasks = new Set<{ at: number; callback: () => void }>();
  const controller = createSoundLifecycle(
    {
      setOutputDevice: () => Promise.resolve("default"),
      getOutputStatus: () => "default",
      activate: () =>
        new Promise<MeetingAudioStatus>((resolve) => {
          finishActivation = () => {
            status = "ready";
            resolve(status);
          };
        }),
      getStatus: () => status,
      subscribe: () => () => {},
      play: (pattern) => {
        if (status === "ready") sounds.push(pattern);
      },
      setRingVolume: () => {},
      stop: () => {
        stops++;
      },
      dispose: () => {
        status = "disposed";
      },
    },
    {
      now: () => now,
      schedule(callback, delay) {
        const task = { at: now + delay, callback };
        tasks.add(task);
        return () => {
          tasks.delete(task);
        };
      },
    },
  );
  return {
    controller,
    sounds,
    stops: () => stops,
    pending: () => tasks.size,
    block: () => {
      status = "blocked";
    },
    finishActivation: () => finishActivation?.(),
    advance: (milliseconds: number) => {
      const target = now + milliseconds;
      while (tasks.size > 0) {
        const next = [...tasks].sort((a, b) => a.at - b.at).at(0);
        if (!next || next.at > target) break;
        now = next.at;
        tasks.delete(next);
        next.callback();
      }
      now = target;
    },
  };
}

const incoming = { id: "invite-1", direction: "incoming" as const, expiresAt: 10_000 };

test("repeated snapshots do not replay rings; resolving an invite prevents stale replay", () => {
  const { controller, sounds, advance, pending } = setup();
  controller.setRing(incoming);
  advance(500);
  controller.setRing({ ...incoming });
  expect(sounds).toEqual(["incoming"]);
  advance(2_700);
  expect(sounds).toEqual(["incoming", "incoming"]);
  controller.setRing(null);
  controller.setRing(incoming);
  advance(10_000);
  expect(sounds).toHaveLength(2);
  expect(pending()).toBe(0);
});

test("shortened expiry stops active voices without waiting for the next ring cycle", () => {
  const { controller, sounds, advance, stops, pending } = setup();
  controller.setRing(incoming);
  controller.setRing({ ...incoming, expiresAt: 100 });
  const before = stops();
  advance(100);
  expect(stops()).toBe(before + 1);
  expect(pending()).toBe(0);
  advance(10_000);
  expect(sounds).toEqual(["incoming"]);
});

test("expired and invalid invitations stay silent", () => {
  const { controller, sounds, pending } = setup();
  controller.setRing({ ...incoming, expiresAt: 0 });
  controller.setRing({ ...incoming, id: "invalid", expiresAt: Number.NaN });
  expect(sounds).toEqual([]);
  expect(pending()).toBe(0);
});

test("only an active ring resumes after activation; blocked events are never queued", async () => {
  const { controller, sounds, block, finishActivation } = setup();
  block();
  controller.playEvent("joined-1", "participant-joined");
  controller.setRing(incoming);
  const activation = controller.activate();
  finishActivation();
  await activation;
  controller.playEvent("joined-1", "participant-joined");
  expect(sounds).toEqual(["incoming"]);
});

test("stop during pending activation cannot restart the ring", async () => {
  const { controller, sounds, block, finishActivation, advance, pending } = setup();
  block();
  controller.setRing(incoming);
  const activation = controller.activate();
  controller.stopAll();
  finishActivation();
  await activation;
  advance(10_000);
  expect(sounds).toEqual([]);
  expect(pending()).toBe(0);
});

test("call end cancels ringing and event IDs deduplicate participant changes", () => {
  const { controller, sounds, advance, pending } = setup();
  controller.setRing({ ...incoming, direction: "outgoing" });
  controller.playEvent("join-1", "participant-joined");
  controller.playEvent("join-1", "participant-joined");
  controller.playEvent("left-1", "participant-left");
  controller.playEvent("end-1", "call-ended");
  controller.playEvent("end-1", "call-ended");
  advance(10_000);
  expect(sounds).toEqual(["outgoing", "participant-joined", "participant-left", "call-ended"]);
  expect(pending()).toBe(0);
});

test("dispose clears all scheduled work and prevents further audio", () => {
  const { controller, sounds, pending, advance } = setup();
  controller.setRing(incoming);
  controller.dispose();
  controller.setRing({ ...incoming, id: "new" });
  controller.playEvent("left-1", "participant-left");
  advance(10_000);
  expect(pending()).toBe(0);
  expect(sounds).toEqual(["incoming"]);
  expect(controller.getStatus()).toBe("disposed");
});

test("testing a ring plays one sample without creating a repeating incoming call", async () => {
  const { controller, sounds, finishActivation, advance, pending } = setup();
  const sample = controller.testRing();
  finishActivation();
  await sample;
  advance(10_000);
  expect(sounds).toEqual(["incoming"]);
  expect(pending()).toBe(0);
});

test("a test sample cannot interrupt a real ring that arrives during audio activation", async () => {
  const { controller, sounds, finishActivation, pending } = setup();
  const sample = controller.testRing();
  controller.setRing(incoming);
  finishActivation();
  await sample;
  expect(sounds).toEqual(["incoming"]);
  expect(pending()).toBe(2);
  controller.dispose();
});

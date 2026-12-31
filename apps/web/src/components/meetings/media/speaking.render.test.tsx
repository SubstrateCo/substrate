import "@/components/test-support";
import { MeetingSessionProvider } from "../session/meeting-session-context";
import { session } from "../session/test-support";
import type { SpeakingAudioReading } from "./types";
import { appProviders, renderCounter } from "@/components/test-support";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, jest, test } from "bun:test";

const {
  MeetingSpeakingProvider,
  SPEAKING_HANGOVER_MS,
  SPEAKING_SAMPLE_INTERVAL_MS,
  useMeetingSpeakingStore,
  useParticipantSpeaking,
} = await import("./speaking");
const { MeetingStage } = await import("../room/meeting-stage");
const wrapper = await appProviders();

function stage(participants: typeof session.participants) {
  return (
    <MeetingSessionProvider value={{ ...session, participants }}>
      <MeetingStage />
    </MeetingSessionProvider>
  );
}

afterEach(() => {
  cleanup();
  jest.useRealTimers();
});

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function advanceTicks(count: number) {
  for (let i = 0; i < count; i++) {
    act(() => {
      jest.advanceTimersByTime(SPEAKING_SAMPLE_INTERVAL_MS);
    });
    await flush();
  }
}

test("speaking toggles re-render only the speaking participant, never the session root or silent peers", async () => {
  jest.useFakeTimers();
  let aliceEnergy = 0;
  let aliceRms = 0;
  let duration = 0;
  const controller = {
    sampleSpeakingSources: async (): Promise<SpeakingAudioReading[]> => {
      const dt = SPEAKING_SAMPLE_INTERVAL_MS / 1_000;
      duration += dt;
      aliceEnergy += aliceRms * aliceRms * dt;
      return [
        { direction: "send", trackId: "alice-mic", energy: aliceEnergy, duration },
        { direction: "receive", participantId: "bob", trackId: "bob-mic", energy: 0, duration },
      ];
    },
  };

  const renders = renderCounter();
  const participants = [
    { id: "alice", name: "Alice", local: true, host: true, microphoneEnabled: true },
    { id: "bob", name: "Bob", local: false, host: false, microphoneEnabled: true },
  ];

  function PeerProbe({ id }: { id: string }) {
    renders.hit(id);
    const speaking = useParticipantSpeaking(id, true);
    return <span data-probe={id}>{String(speaking)}</span>;
  }

  function SessionHarness() {
    renders.hit("session");
    const store = useMeetingSpeakingStore(controller, {
      active: true,
      localParticipantId: "alice",
      unmutedParticipantIds: ["alice", "bob"],
    });
    return (
      <MeetingSpeakingProvider value={store}>
        <PeerProbe id="alice" />
        <PeerProbe id="bob" />
        {stage(participants)}
      </MeetingSpeakingProvider>
    );
  }

  const view = render(<SessionHarness />, { wrapper });
  await flush();
  renders.reset();

  aliceRms = 0.12;
  await advanceTicks(1);

  expect(view.getByRole("group", { name: "Alice" }).className).toContain("ring-primary");
  expect(view.getByRole("group", { name: "Bob" }).className).not.toContain("ring-primary");
  expect(renders.counts()).toEqual({ alice: 1 });

  await advanceTicks(20);
  expect(renders.counts()).toEqual({ alice: 1 });

  // Alice stops talking: stays lit during hangover, clears cleanly once hangoverMs elapses.
  aliceRms = 0;
  const hangoverTicks = Math.ceil(SPEAKING_HANGOVER_MS / SPEAKING_SAMPLE_INTERVAL_MS);
  await advanceTicks(hangoverTicks);
  expect(view.getByRole("group", { name: "Alice" }).className).toContain("ring-primary");

  await advanceTicks(1);
  expect(view.getByRole("group", { name: "Alice" }).className).not.toContain("ring-primary");
  expect(renders.counts()).toEqual({ alice: 2 });
});

test("overflowing stages promote an off-stage participant when they start speaking", async () => {
  jest.useFakeTimers();
  let offStageEnergy = 0;
  let offStageRms = 0;
  let duration = 0;
  const participants = Array.from({ length: 11 }, (_, i) => ({
    id: `p-${i}`,
    name: `Person ${i}`,
    local: i === 0,
    host: i === 0,
    microphoneEnabled: true,
  }));

  const controller = {
    sampleSpeakingSources: async (): Promise<SpeakingAudioReading[]> => {
      const dt = SPEAKING_SAMPLE_INTERVAL_MS / 1_000;
      duration += dt;
      offStageEnergy += offStageRms * offStageRms * dt;
      return [
        {
          direction: "receive",
          participantId: "p-10",
          trackId: "p-10-mic",
          energy: offStageEnergy,
          duration,
        },
      ];
    },
  };

  function OverflowHarness() {
    const store = useMeetingSpeakingStore(controller, {
      active: true,
      localParticipantId: "p-0",
      unmutedParticipantIds: participants.map((p) => p.id),
    });
    return <MeetingSpeakingProvider value={store}>{stage(participants)}</MeetingSpeakingProvider>;
  }

  const view = render(<OverflowHarness />, { wrapper });
  await flush();
  expect(view.queryByRole("group", { name: "Person 10" })).toBeNull();

  offStageRms = 0.12;
  await advanceTicks(1);
  expect(view.getByRole("group", { name: "Person 10" }).className).toContain("ring-primary");
});

test("MeetingStage highlights active speakers and never shows a speaking ring while muted", () => {
  const base = {
    id: "p-1",
    name: "Alex",
    local: false,
    host: false,
    microphoneEnabled: true,
    speaking: true,
  };
  const view = render(stage([base]), { wrapper });
  const tile = view.getByRole("group", { name: "Alex" });
  expect(tile.className).toContain("ring-primary");

  view.rerender(stage([{ ...base, microphoneEnabled: false }]));
  expect(view.getByRole("group", { name: "Alex" }).className).not.toContain("ring-primary");
});

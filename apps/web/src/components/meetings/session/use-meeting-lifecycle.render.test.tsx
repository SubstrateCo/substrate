import "@/components/test-support";
import type { MeetingJoinResult, MeetingSnapshot } from "@substrate/contracts/meetings";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { act, render, waitFor } from "@testing-library/react";
import { afterEach, expect, mock, setSystemTime, test, vi } from "bun:test";

const read = mock(async (): Promise<MeetingSnapshot> => joined.snapshot);
await mock.module("@/queries/meetings/options", () => ({
  meetingQueryOptions: () => ({
    queryKey: ["meeting"],
    queryFn: read,
    staleTime: Infinity,
    retry: false,
  }),
}));
const { useMeetingLifecycle } = await import("./use-meeting-lifecycle");
const joined: MeetingJoinResult = {
  participantId: "self",
  iceServers: [],
  snapshot: {
    availability: "available",
    conversationId: "conversation",
    call: {
      id: "call",
      revision: 5,
      hostActorId: "self",
      startedAt: "2026-12-17T00:00:00Z",
      participants: [
        {
          id: "self",
          actorId: "self",
          displayName: "Self",
          isHost: true,
          receiveAudio: true,
          receiveVideo: true,
          receiveScreen: true,
          publishKinds: [],
          sources: { microphone: true, camera: false, screen: false },
        },
      ],
      tracks: [],
    },
  },
};

afterEach(() => vi.useRealTimers());

function fixture(snapshot = joined.snapshot) {
  const client = new QueryClient();
  client.setQueryData(["meeting"], snapshot);
  const leave = mock(async () => {});
  const onLeave = mock();
  const onClose = mock();
  const onEnded = mock();
  const controller = {
    leave,
    heartbeat: async () => {},
    sampleAudioEnergy: async () => [],
  };
  let lifecycle: ReturnType<typeof useMeetingLifecycle>;
  function Session() {
    lifecycle = useMeetingLifecycle({
      organizationId: "org",
      conversationId: "conversation",
      live: true,
      joined,
      controller,
      onLeave,
      onClose,
      onEnded,
      sounds: { playEvent: () => false },
    });
    return <p>{lifecycle.ended ? lifecycle.endReason : "joined"}</p>;
  }
  const view = render(
    <QueryClientProvider client={client}>
      <Session />
    </QueryClientProvider>,
  );
  return { client, view, leave, onLeave, onClose, onEnded, current: () => lifecycle! };
}

test("window departure and the Leave control release membership only once", async () => {
  const session = fixture();
  try {
    await act(async () => {
      window.dispatchEvent(new Event("pagehide"));
    });
    await act(async () => session.current().leave());
    expect(session.onLeave.mock.calls).toEqual([[{ participantId: "self", callId: "call" }]]);
    expect(session.leave).toHaveBeenCalledTimes(1);
    expect(session.onClose).toHaveBeenCalledTimes(1);
  } finally {
    session.view.unmount();
    session.client.clear();
  }
});

test("a stale pre-join snapshot cannot end membership before the fresh read completes", async () => {
  const pending = Promise.withResolvers<MeetingSnapshot>();
  read.mockImplementationOnce(() => pending.promise);
  const session = fixture({ ...joined.snapshot, call: null });
  try {
    expect(session.current().ended).toBe(false);
    expect(session.onEnded).not.toHaveBeenCalled();
    await act(async () => {
      pending.resolve(joined.snapshot);
      await pending.promise;
    });
    await waitFor(() => expect(session.current().presence).toBe("present"));
    expect(session.current().ended).toBe(false);
    expect(session.leave).not.toHaveBeenCalled();
  } finally {
    session.view.unmount();
    session.client.clear();
  }
});

test("an expired previous call cannot time out the joined call during confirmation", async () => {
  const pending = Promise.withResolvers<MeetingSnapshot>();
  read.mockImplementationOnce(() => pending.promise);
  const session = fixture({
    ...joined.snapshot,
    call: {
      ...joined.snapshot.call!,
      id: "previous",
      endsAt: new Date(Date.now() - 1_000).toISOString(),
    },
  });
  try {
    expect(session.leave).not.toHaveBeenCalled();
    expect(session.current().call?.id).toBe("call");
    pending.resolve(joined.snapshot);
    await waitFor(() => expect(session.current().presence).toBe("present"));
    expect(session.current().ended).toBe(false);
  } finally {
    session.view.unmount();
    session.client.clear();
  }
});

test("a failed refresh in the same millisecond as a stale snapshot cannot confirm absence", async () => {
  setSystemTime(new Date());
  read.mockRejectedValueOnce(new Error("offline"));
  const session = fixture({ ...joined.snapshot, call: null });
  try {
    await waitFor(() => expect(session.current().snapshot.isError).toBe(true));
    expect(session.current().ended).toBe(false);
    expect(session.leave).not.toHaveBeenCalled();
  } finally {
    setSystemTime();
    session.view.unmount();
    session.client.clear();
  }
});

test("a timed meeting releases its own membership at the deadline and cancels its clock", async () => {
  vi.useFakeTimers();
  const endsAt = new Date(Date.now() + 1_000).toISOString();
  const session = fixture({
    ...joined.snapshot,
    call: joined.snapshot.call && { ...joined.snapshot.call, endsAt },
  });
  try {
    expect(session.onLeave).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTime(1_000));
    expect(session.current().endReason).toBe("timed-out");
    expect(session.onLeave.mock.calls).toEqual([[{ participantId: "self", callId: "call" }]]);
    await act(async () => vi.advanceTimersByTime(15_000));
    expect(session.onLeave).toHaveBeenCalledTimes(1);
  } finally {
    session.view.unmount();
    session.client.clear();
  }
});

import "@/components/test-support";
import { appProviders } from "@/components/test-support";
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";

const { MeetingParticipants } = await import("./meeting-panels");
const { MeetingPrejoin, MeetingEnded } = await import("./meeting-prejoin");
const { MeetingSessionProvider } = await import("./meeting-session-context");
const { MeetingRoomView } = await import("../room/meeting-room-view");
const wrapper = await appProviders();
afterEach(cleanup);

const controls = {
  microphoneEnabled: true,
  cameraEnabled: false,
  sharing: false,
  onMicrophone: () => {},
  onCamera: () => {},
  onShare: () => {},
  onDevices: () => {},
  onLeave: () => {},
};

const accessibility = {
  id: "meeting-session-call-1",
  "aria-label": "Meeting in Product",
  "aria-description": "Joined this meeting. Media connected.",
};

test("meeting accessibility attaches to the existing room section without a layout wrapper", () => {
  const session = {
    title: "Product",
    connection: "connected" as const,
    participants: [],
    controls,
    onRetry: () => {},
    accessibility,
  };
  const view = render(
    <MeetingSessionProvider value={session}>
      <MeetingRoomView chat={null} people={null} />
    </MeetingSessionProvider>,
    { wrapper },
  );
  const root = view.getByRole("region", { name: "Meeting in Product" });
  expect(root.tagName).toBe("SECTION");

  const reconnecting = {
    ...accessibility,
    "aria-description": "Joined this meeting. Reconnecting media.",
  };
  view.rerender(
    <MeetingSessionProvider
      value={{ ...session, connection: "reconnecting", accessibility: reconnecting }}
    >
      <MeetingRoomView chat={null} people={null} />
    </MeetingSessionProvider>,
  );
  expect(view.getByRole("region", { name: "Meeting in Product" })).toBe(root);
  expect(view.container.firstElementChild).toBe(root);
  expect(root.getAttribute("aria-description")).toBe(reconnecting["aria-description"]);
});

test("meeting accessibility attaches to the existing preview root without a layout wrapper", () => {
  const props = {
    preview: null,
    controls,
    pending: false,
    cameraStatus: "off" as const,
    joinDisabled: false,
    onJoin: () => {},
    onCancel: () => {},
    accessibility: {
      ...accessibility,
      "aria-description": "Preview. You have not joined this meeting.",
    },
  };
  const view = render(<MeetingPrejoin {...props} />, { wrapper });
  const root = view.container.querySelector("div")!;

  view.rerender(
    <MeetingPrejoin
      {...props}
      pending
      accessibility={{ ...accessibility, "aria-description": "Joining this meeting." }}
    />,
  );
  expect(view.getByRole("region", { name: "Meeting in Product" })).toBe(root);
  expect(view.container.firstElementChild).toBe(root);
  expect(root.getAttribute("aria-description")).toBe("Joining this meeting.");
});

test("meeting accessibility attaches to the existing ended notice without a layout wrapper", () => {
  const props = {
    removed: false,
    onClose: () => {},
    accessibility: { ...accessibility, "aria-description": "Your meeting session has ended." },
  };
  const view = render(<MeetingEnded {...props} />, { wrapper });
  const root = view.getByRole("status");

  view.rerender(
    <MeetingEnded
      {...props}
      timedOut
      accessibility={{
        ...accessibility,
        "aria-description": "The meeting time limit was reached.",
      }}
    />,
  );
  expect(view.getByRole("status", { name: "Meeting in Product" })).toBe(root);
  expect(view.container.firstElementChild).toBe(root);
  expect(root.getAttribute("aria-description")).toBe("The meeting time limit was reached.");
});

test("meeting accessibility keeps a participant's name and node stable across activity and mute changes", () => {
  const participant = {
    id: "endpoint-1",
    name: "Alex",
    local: false,
    host: false,
    microphoneEnabled: true,
    speaking: false,
  };
  const props = { canModerate: false, pending: false, onRemove: () => {} };
  const view = render(<MeetingParticipants {...props} participants={[participant]} />, {
    wrapper,
  });
  const row = view.getByRole("listitem", { name: "Alex" });
  expect(row.id).toBe("meeting-participant-list-endpoint-1");

  view.rerender(
    <MeetingParticipants {...props} participants={[{ ...participant, speaking: true }]} />,
  );
  expect(view.getByRole("listitem", { name: "Alex" })).toBe(row);
  expect(row.getAttribute("aria-description")).toBe(
    "Microphone on. Recent voice activity detected (estimated).",
  );

  view.rerender(
    <MeetingParticipants
      {...props}
      participants={[{ ...participant, microphoneEnabled: false, speaking: true }]}
    />,
  );
  expect(view.getByRole("listitem", { name: "Alex" })).toBe(row);
  expect(row.getAttribute("aria-description")).toBe("Microphone muted.");
});

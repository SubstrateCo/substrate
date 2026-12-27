import "@/components/test-support";
import type { DesktopMediaAPI, ScreenCaptureRequest } from "@substrate/contracts/desktop/media-ipc";

import { MeetingNativeShare } from "./meeting-native-share";
import { appProviders } from "@/components/test-support";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";

const wrapper = await appProviders();
interface PickerEvents {
  request?: (request: ScreenCaptureRequest) => void;
  ended?: (requestId: string) => void;
}
const original = Object.getOwnPropertyDescriptor(window, "substrateMedia");
afterEach(() => {
  cleanup();
  if (original) Object.defineProperty(window, "substrateMedia", original);
  else Reflect.deleteProperty(window, "substrateMedia");
});

test("switching sharing tabs clears the hidden source until a new source is selected", async () => {
  const events: PickerEvents = {};
  const selections: { requestId: string; sourceId: string | null }[] = [];
  const bridge: DesktopMediaAPI = {
    beginScreenCapture: async () => true,
    getScreenCaptureFailure: async () => null,
    selectScreenCapture: async (selection) => {
      selections.push(selection);
      return true;
    },
    onScreenCaptureRequest(callback) {
      events.request = callback;
      return () => {};
    },
    onScreenCaptureEnded: () => () => {},
  };
  Object.defineProperty(window, "substrateMedia", { configurable: true, value: bridge });
  const view = render(<MeetingNativeShare active />, { wrapper });
  const request: ScreenCaptureRequest = {
    requestId: "switch-tabs",
    sources: [
      { id: "screen:1", name: "Desktop", kind: "screen", thumbnail: "data:image/png;base64,AA==" },
      { id: "window:1", name: "Notes", kind: "window", thumbnail: "data:image/png;base64,AA==" },
    ],
    systemAudio: false,
  };
  act(() => events.request?.(request));
  const share = view.getByRole("button", { name: "Share" });
  expect(share.hasAttribute("disabled")).toBe(true);
  fireEvent.click(view.getByTitle("Desktop"));
  expect(share.hasAttribute("disabled")).toBe(false);
  expect(view.getByText("Sharing")).toBeTruthy();
  fireEvent.mouseDown(view.getByRole("tab", { name: /Windows/ }), { button: 0, ctrlKey: false });
  expect(share.hasAttribute("disabled")).toBe(true);
  expect(view.queryByText("Sharing")).toBeNull();
  fireEvent.click(share);
  expect(selections).toEqual([]);
  fireEvent.mouseDown(view.getByRole("tab", { name: /Screens/ }), { button: 0, ctrlKey: false });
  expect(share.hasAttribute("disabled")).toBe(true);
  fireEvent.mouseDown(view.getByRole("tab", { name: /Windows/ }), { button: 0, ctrlKey: false });
  fireEvent.click(view.getByTitle("Notes"));
  expect(share.hasAttribute("disabled")).toBe(false);
  fireEvent.click(share);
  expect(selections).toEqual([{ requestId: request.requestId, sourceId: "window:1" }]);
});

test("picker completion removes previews only for that request; ending a call cancels the pending picker", async () => {
  const events: PickerEvents = {};
  const selections: string[] = [];
  const bridge: DesktopMediaAPI = {
    beginScreenCapture: async () => true,
    getScreenCaptureFailure: async () => null,
    selectScreenCapture: async ({ requestId }) => {
      selections.push(requestId);
      return true;
    },
    onScreenCaptureRequest(callback) {
      events.request = callback;
      return () => {
        events.request = undefined;
      };
    },
    onScreenCaptureEnded(callback) {
      events.ended = callback;
      return () => {
        events.ended = undefined;
      };
    },
  };
  Object.defineProperty(window, "substrateMedia", { configurable: true, value: bridge });
  const view = render(<MeetingNativeShare active />, { wrapper });
  const request: ScreenCaptureRequest = {
    requestId: crypto.randomUUID(),
    sources: [
      { id: "screen:1", name: "Desktop", kind: "screen", thumbnail: "data:image/png;base64,AA==" },
    ],
    systemAudio: false,
  };
  act(() => events.request?.(request));
  expect(view.getByRole("dialog")).toBeTruthy();
  act(() => events.ended?.("old-request"));
  expect(view.getByRole("dialog")).toBeTruthy();
  act(() => events.ended?.(request.requestId));
  expect(view.queryByRole("dialog")).toBeNull();
  act(() => events.request?.(request));
  await act(async () => {
    view.rerender(<MeetingNativeShare active={false} />);
  });
  expect(view.queryByRole("dialog")).toBeNull();
  expect(selections).toEqual([request.requestId]);
});

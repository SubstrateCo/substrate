import "@/components/test-support";
import { useRef } from "react";

import { createDraftStore } from "./draft-store";
import { act, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, mock, test, vi } from "bun:test";

const { ComposerDrafts } = await import("./composer-draft-context");
const { useComposerSend } = await import("./use-composer-send");
const { Input } = await import("@/components/ui/input");
const { Button } = await import("@/components/ui/button");

afterEach(() => vi.useRealTimers());

function fixture(phone: boolean) {
  const drafts = createDraftStore();
  drafts.set("first", "Before final input");
  drafts.set("second", "Other conversation");
  const send = mock((_body: string, _done: () => void) => {});
  const sent = mock();
  function Composer({ draftKey }: { draftKey: string }) {
    const anchor = useRef<HTMLDivElement>(null);
    const { submit, composingRef } = useComposerSend({
      draftKey,
      phone,
      anchor,
      hasAttachments: false,
      canSend: true,
      pending: false,
      onSend: send,
      onSent: sent,
    });
    return (
      <div ref={anchor}>
        <Input aria-label="Draft" onBlur={() => drafts.set(draftKey, "Final dictation")} />
        <Button onClick={submit}>Send</Button>
        <Button
          onClick={() => {
            composingRef.current = true;
          }}
        >
          Start composition
        </Button>
      </div>
    );
  }
  const content = (draftKey: string) => (
    <ComposerDrafts value={drafts}>
      <Composer draftKey={draftKey} />
    </ComposerDrafts>
  );
  const view = render(content("first"));
  return { drafts, send, sent, view, content };
}

test("phone sending captures final blur input once and does not refocus the keyboard", async () => {
  vi.useFakeTimers();
  const { view, send, drafts, sent } = fixture(true);
  try {
    act(() => view.getByRole("textbox").focus());
    fireEvent.click(view.getByRole("button", { name: "Send" }));
    fireEvent.click(view.getByRole("button", { name: "Send" }));
    expect(send).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTime(0));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[0]).toBe("Final dictation");
    act(() => send.mock.calls[0]?.[1]());
    expect(drafts.get("first")).toBe("");
    expect(sent).not.toHaveBeenCalled();
  } finally {
    view.unmount();
  }
});

test("switching drafts cancels a deferred phone send instead of sending the old conversation", async () => {
  vi.useFakeTimers();
  const { view, content, send, drafts } = fixture(true);
  try {
    act(() => view.getByRole("textbox").focus());
    fireEvent.click(view.getByRole("button", { name: "Send" }));
    view.rerender(content("second"));
    await act(async () => vi.advanceTimersByTime(0));
    expect(send).not.toHaveBeenCalled();
    expect(drafts.get("first")).toBe("Final dictation");
    expect(drafts.get("second")).toBe("Other conversation");
  } finally {
    view.unmount();
  }
});

test("desktop sending waits for IME composition and preserves a newer draft after completion", () => {
  const { view, send, drafts, sent } = fixture(false);
  try {
    fireEvent.click(view.getByRole("button", { name: "Send" }));
    expect(send.mock.calls[0]?.[0]).toBe("Before final input");
    drafts.set("first", "Newer draft");
    act(() => send.mock.calls[0]?.[1]());
    expect(drafts.get("first")).toBe("Newer draft");
    expect(sent).not.toHaveBeenCalled();
    fireEvent.click(view.getByRole("button", { name: "Start composition" }));
    fireEvent.click(view.getByRole("button", { name: "Send" }));
    expect(send).toHaveBeenCalledTimes(1);
  } finally {
    view.unmount();
  }
});

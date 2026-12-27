import "@/components/test-support";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { TranscriptText } from "./transcript-text";
import { TooltipProvider } from "@/components/ui/tooltip";
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";

afterEach(cleanup);

test("expanding a long transcript keeps a bounded excerpt and opens the complete text only in a dialog", () => {
  const text =
    "The review is on Thursday. We will check recording and transcription together.\n\n".repeat(
      40,
    ) + "Final decision: ship the voice note update.";
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <TranscriptText text={text} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  const excerpt = view.container.querySelector("p")!;
  const normalized = text.replace(/\s+/gu, " ");
  expect(excerpt.textContent).toBe(normalized.slice(0, 360));
  expect(excerpt.textContent).not.toContain("Final decision");
  const toggle = view.getByRole("button", { name: "Show more" });
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(toggle);
  expect(excerpt.textContent).toBe(normalized.slice(0, 1200));
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(excerpt.textContent).not.toContain("Final decision");
  fireEvent.click(view.getByRole("button", { name: "Open full transcript" }));
  expect(
    within(view.getByRole("dialog")).getByText(/Final decision: ship the voice note update/)
      .textContent,
  ).toBe(text);
  const dialog = view.getByRole("dialog");
  const copy = within(dialog).getByRole("button", { name: "Copy transcript" });
  expect(copy.textContent).toBe("");
  expect(dialog.querySelector('[data-slot="dialog-header"]')?.contains(copy)).toBe(true);
  fireEvent.click(within(view.getByRole("dialog")).getByRole("button", { name: "Close" }));
  expect(view.queryByRole("dialog")).toBeNull();
  expect(excerpt.textContent).not.toContain("Final decision");
  fireEvent.click(view.getByRole("button", { name: "Show less" }));
  expect(excerpt.textContent).toBe(normalized.slice(0, 360));
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
});

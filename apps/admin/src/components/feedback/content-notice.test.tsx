import { ContentNotice } from "./content-notice";
import { Button } from "@/components/ui/button";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";

afterEach(cleanup);

test("an error pane retains its description and working retry action", () => {
  let retries = 0;
  const view = render(
    <ContentNotice
      title="Couldn't open this organization"
      description="Check your connection and try again."
      tone="error"
      action={<Button onClick={() => retries++}>Try again</Button>}
    />,
  );
  const pane = view.getByRole("alert");

  expect(pane.dataset.slot).toBe("empty");
  expect(pane.querySelector('[data-slot="empty-icon"]')?.getAttribute("data-variant")).toBe(
    "error",
  );
  expect(view.getByText("Check your connection and try again.")).toBeTruthy();
  fireEvent.click(view.getByRole("button", { name: "Try again" }));
  expect(retries).toBe(1);
});

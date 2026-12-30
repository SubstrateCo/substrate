import "@/components/test-support";
import { render } from "@testing-library/react";
import { expect, test } from "bun:test";

const { UsageAccount } = await import("./usage-account");

test("only the active account labels the current sign-in", () => {
  const view = render(
    <UsageAccount
      accounts={[
        { label: "Personal", active: false },
        { label: "Work", email: "owner@example.com", active: true },
      ]}
    />,
  );
  try {
    expect(view.getByText("owner@example.com")).toBeTruthy();
    expect(view.queryByText(/Signed in:|Personal/)).toBeNull();
    view.rerender(<UsageAccount accounts={[{ label: "Personal" }, { label: "Work" }]} />);
    expect(view.queryByText(/owner@example.com|Personal|Work/)).toBeNull();
  } finally {
    view.unmount();
  }
});

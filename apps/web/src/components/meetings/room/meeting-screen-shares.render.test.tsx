import "@/components/test-support";
import { appProviders } from "@/components/test-support";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

const { MeetingScreenShares } = await import("./meeting-screen-shares");
const wrapper = await appProviders();
afterEach(cleanup);

const shares = [
  { id: "self", name: "Alex", local: true, content: <video muted data-testid="local-screen" /> },
  { id: "other", name: "Sam", local: false, content: <video muted data-testid="remote-screen" /> },
];

test("a second share requests reception before its media arrives without stealing focus", () => {
  const changed = mock();
  const view = render(
    <MeetingScreenShares shares={[shares[0]!]} onVisibleSharesChange={changed} />,
    { wrapper },
  );
  const pending = [shares[0]!, { ...shares[1]!, content: null }];
  view.rerender(<MeetingScreenShares shares={pending} onVisibleSharesChange={changed} />);
  expect(changed).toHaveBeenLastCalledWith(["self", "other"]);
  expect(view.getByRole("status").textContent).toContain("Connecting to shared screen");
  fireEvent.click(view.getByRole("button", { name: "Focus Alex's screen" }));
  view.rerender(<MeetingScreenShares shares={shares} onVisibleSharesChange={changed} />);
  expect(changed).toHaveBeenLastCalledWith(["self"]);
  expect(view.queryByTestId("remote-screen")).toBeNull();
  expect(view.getByRole("button", { name: "View Sam's screen" })).toBeTruthy();
});

test("switching focus between local and remote shares can restore all screen subscriptions", () => {
  const changed = mock();
  const view = render(<MeetingScreenShares shares={shares} onVisibleSharesChange={changed} />, {
    wrapper,
  });
  const group = view.getByRole("group", { name: "Shared screens" });
  expect(group.contains(view.getByTestId("local-screen"))).toBe(true);
  expect(view.getByTestId("remote-screen")).toBeTruthy();
  expect(changed).toHaveBeenLastCalledWith(["self", "other"]);

  fireEvent.click(view.getByRole("button", { name: "Focus Sam's screen" }));
  expect(view.queryByTestId("local-screen")).toBeNull();
  expect(view.getByTestId("remote-screen")).toBeTruthy();
  expect(changed).toHaveBeenLastCalledWith(["other"]);

  fireEvent.click(view.getByRole("button", { name: "View your screen" }));
  expect(view.getByTestId("local-screen")).toBeTruthy();
  expect(view.queryByTestId("remote-screen")).toBeNull();
  expect(changed).toHaveBeenLastCalledWith(["self"]);

  fireEvent.click(view.getByRole("button", { name: "Show all shares" }));
  expect(view.getByTestId("remote-screen")).toBeTruthy();
  expect(changed).toHaveBeenLastCalledWith(["self", "other"]);
});

test("a stopped focused share falls back to the remaining share and clears stale focus", () => {
  const changed = mock();
  const view = render(<MeetingScreenShares shares={shares} onVisibleSharesChange={changed} />, {
    wrapper,
  });
  fireEvent.click(view.getByRole("button", { name: "Focus Sam's screen" }));
  view.rerender(<MeetingScreenShares shares={[shares[0]!]} onVisibleSharesChange={changed} />);
  expect(view.getByTestId("local-screen")).toBeTruthy();
  expect(changed).toHaveBeenLastCalledWith(["self"]);
  view.rerender(<MeetingScreenShares shares={shares} onVisibleSharesChange={changed} />);
  expect(view.getByTestId("local-screen")).toBeTruthy();
  expect(view.getByTestId("remote-screen")).toBeTruthy();
  expect(changed).toHaveBeenLastCalledWith(["self", "other"]);
  view.unmount();
  expect(changed).toHaveBeenLastCalledWith(undefined);
});

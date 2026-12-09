import "@/components/test-support";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";

const { HeaderActivity } = await import("./header-activity");
const agents = [{ id: "chief", name: "chief", avatar: null, mood: null, status: "Working" }];
afterEach(cleanup);

test("a touch leaving the activity button does not close its agent list", async () => {
  const view = render(<HeaderActivity agents={agents} />);
  const trigger = view.getByRole("button", { name: "1 agent active" });
  fireEvent.click(trigger);
  fireEvent.pointerLeave(trigger, { pointerType: "touch" });
  await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
  expect(view.queryByRole("dialog", { name: "Agents in this conversation" })).not.toBeNull();
});

test("moving from the activity button into its agent list cancels hover dismissal", async () => {
  const view = render(<HeaderActivity agents={agents} />);
  const trigger = view.getByRole("button", { name: "1 agent active" });
  fireEvent.pointerEnter(trigger, { pointerType: "mouse" });
  const list = view.getByRole("dialog", { name: "Agents in this conversation" });
  fireEvent.pointerLeave(trigger, { pointerType: "mouse" });
  fireEvent.pointerEnter(list, { pointerType: "mouse" });
  await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
  expect(view.queryByRole("dialog", { name: "Agents in this conversation" })).not.toBeNull();
});

test("clicking a hover-open activity pill pins its list instead of toggling it shut", async () => {
  const view = render(<HeaderActivity agents={agents} />);
  const trigger = view.getByRole("button", { name: "1 agent active" });
  fireEvent.pointerEnter(trigger, { pointerType: "mouse" });
  fireEvent.click(trigger);
  fireEvent.pointerLeave(trigger, { pointerType: "mouse" });
  await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
  expect(view.queryByRole("dialog", { name: "Agents in this conversation" })).not.toBeNull();
});

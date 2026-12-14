import "@/components/test-support";
import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";

const { HeaderActivity } = await import("./header-activity");
const agents = [{ id: "chief", name: "chief", avatar: null, mood: null, status: "Working" }];
afterEach(cleanup);

test("working agents stay under their owner even when owners share a name", async () => {
  const view = render(
    <HeaderActivity
      agents={[
        { ...agents[0]!, owner: { userId: "owner-1", name: "Alex" }, status: "Reading files" },
        {
          ...agents[0]!,
          id: "second",
          owner: { userId: "owner-1", name: "Alex" },
          status: "Running code",
        },
        {
          ...agents[0]!,
          id: "third",
          name: "Other agent",
          owner: { userId: "owner-2", name: "Alex" },
          status: "Waiting",
        },
        { ...agents[0]!, id: "unknown", name: "Unknown owner", status: "Working elsewhere" },
      ]}
    />,
  );
  await act(async () => {
    fireEvent.click(view.getByRole("button", { name: "4 working" }));
  });
  const groups = view.getAllByRole("list", { name: "Agents of Alex" });
  expect(groups).toHaveLength(2);
  expect(within(groups[0]!).getByText("Reading files")).not.toBeNull();
  expect(within(groups[0]!).getByText("Running code")).not.toBeNull();
  expect(within(groups[0]!).queryByText("Waiting")).toBeNull();
  expect(within(groups[1]!).getByText("Other agent")).not.toBeNull();
  expect(view.getByText("Unknown owner")).not.toBeNull();
});

test("a touch leaving the activity button does not close its agent list", async () => {
  const view = render(<HeaderActivity agents={agents} />);
  const trigger = view.getByRole("button", { name: "1 working" });
  fireEvent.click(trigger);
  fireEvent.pointerLeave(trigger, { pointerType: "touch" });
  await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
  expect(view.queryByRole("dialog", { name: "Agents working" })).not.toBeNull();
});

test("moving from the activity button into its agent list cancels hover dismissal", async () => {
  const view = render(<HeaderActivity agents={agents} />);
  const trigger = view.getByRole("button", { name: "1 working" });
  fireEvent.pointerEnter(trigger, { pointerType: "mouse" });
  const list = view.getByRole("dialog", { name: "Agents working" });
  fireEvent.pointerLeave(trigger, { pointerType: "mouse" });
  fireEvent.pointerEnter(list, { pointerType: "mouse" });
  await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
  expect(view.queryByRole("dialog", { name: "Agents working" })).not.toBeNull();
});

test("clicking a hover-open activity pill pins its list instead of toggling it shut", async () => {
  const view = render(<HeaderActivity agents={agents} />);
  const trigger = view.getByRole("button", { name: "1 working" });
  fireEvent.pointerEnter(trigger, { pointerType: "mouse" });
  fireEvent.click(trigger);
  fireEvent.pointerLeave(trigger, { pointerType: "mouse" });
  await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
  expect(view.queryByRole("dialog", { name: "Agents working" })).not.toBeNull();
});

test("multiple jobs keep one entry per identity without hiding work or merging agents with the same name", async () => {
  const agent = agents[0]!;
  const view = render(
    <HeaderActivity
      agents={[
        { ...agent, status: <span>Reading files</span> },
        { ...agent, status: <span>Waiting for approval</span> },
        { ...agent, id: "another-chief", status: <span>Queued</span> },
      ]}
    />,
  );
  await act(async () => {
    fireEvent.click(view.getByRole("button", { name: "2 working" }));
  });
  expect(view.getAllByRole("listitem")).toHaveLength(2);
  expect(view.getByText("Reading files")).not.toBeNull();
  expect(view.getByText("Waiting for approval")).not.toBeNull();
  expect(view.getByText("Queued")).not.toBeNull();
});

test("the avatar overflow summary keeps every working agent in the popover", async () => {
  const entries = Array.from({ length: 6 }, (_, index) => ({
    ...agents[0]!,
    id: `agent-${index}`,
    name: `Agent ${index + 1}`,
  }));
  const view = render(<HeaderActivity agents={entries} />);
  const trigger = view.getByRole("button", { name: "6 working" });
  expect(trigger.textContent).toContain("+3");
  await act(async () => {
    fireEvent.click(trigger);
  });
  expect(view.getAllByRole("listitem")).toHaveLength(6);
  expect(view.getByText("Agent 6")).not.toBeNull();
});

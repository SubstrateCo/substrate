import "@/components/test-support";
import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";

const { HeaderActivity } = await import("./header-activity");
const { WorkspaceAgentActivity } = await import("../workspace-agent-activity");
const { Button } = await import("@/components/ui/button");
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

test("parallel presence shows one status and one link per destination without merging agent identities", async () => {
  const agent = { ...agents[0]!, status: <span>Working</span> };
  const channel = {
    id: "bugs:main",
    label: "#bugs",
    location: <a href="/bugs">bugs</a>,
  };
  const thread = {
    id: "bugs:thread",
    label: "#bugs › Thread",
    location: <a href="/bugs/thread">bugs › Thread</a>,
  };
  const view = render(
    <HeaderActivity
      agents={[
        { ...agent, runs: [channel] },
        { ...agent, runs: [thread] },
        { ...agent, runs: [thread] },
        { ...agent, id: "another-chief", status: "Queued", queued: true },
      ]}
    />,
  );
  await act(async () => {
    fireEvent.click(view.getByRole("button", { name: "1 working, 1 queued" }));
  });
  expect(view.getAllByText("chief", { exact: true })).toHaveLength(2);
  expect(view.getAllByText("Working", { exact: true })).toHaveLength(1);
  expect(view.getAllByRole("link", { name: "bugs" })).toHaveLength(1);
  expect(view.getAllByRole("link", { name: "bugs › Thread" })).toHaveLength(1);
  expect(view.getAllByText("Queued", { exact: true })).toHaveLength(1);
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

test("owned and shared agents retain their owner groups and only owned runs have controls", async () => {
  const own = {
    ...agents[0]!,
    owner: { userId: "me", name: "Me" },
    row: (
      <WorkspaceAgentActivity
        name="chief"
        avatar={null}
        status="Working"
        runs={[
          {
            id: "private",
            label: "A conversation you can't open",
            location: <span>A conversation you can&apos;t open</span>,
            actions: <Button>Stop run</Button>,
          },
        ]}
      />
    ),
  };
  const shared = {
    ...agents[0]!,
    id: "shared",
    name: "Teammate agent",
    owner: { userId: "someone", name: "Someone else" },
    runs: [{ id: "bugs", label: "#bugs", location: <a href="/bugs">bugs</a> }],
  };
  const view = render(<HeaderActivity agents={[own, shared]} />);
  await act(async () => {
    fireEvent.click(view.getByRole("button", { name: "2 working" }));
  });
  const mine = within(view.getByRole("list", { name: "Agents of Me" }));
  const theirs = within(view.getByRole("list", { name: "Agents of Someone else" }));
  expect(mine.getByText("chief")).not.toBeNull();
  expect(mine.getByRole("button", { name: "Stop run" })).not.toBeNull();
  expect(mine.queryByRole("link")).toBeNull();
  expect(theirs.getByText("Teammate agent")).not.toBeNull();
  expect(theirs.getByRole("link", { name: "bugs" })).not.toBeNull();
  expect(theirs.queryByRole("button")).toBeNull();
  view.rerender(<HeaderActivity agents={[shared]} />);
  expect(view.queryByRole("list", { name: "Agents of Me" })).toBeNull();
  expect(view.getByRole("link", { name: "bugs" })).not.toBeNull();
});

test("queued work remains visible beside running work without replacing the live agent state", async () => {
  const agent = { ...agents[0]!, mood: "working" as const };
  const queued = {
    ...agent,
    mood: "waiting" as const,
    status: "Gathering updates",
    queued: true,
    queueLabel: "Gathering updates",
    runs: [
      {
        id: "queued",
        label: "#bugs",
        status: "Gathering updates",
        location: <a href="/bugs">bugs</a>,
      },
    ],
  };
  const view = render(<HeaderActivity agents={[queued, agent]} />);
  await act(async () => {
    fireEvent.click(view.getByRole("button", { name: "1 working" }));
  });
  expect(view.getAllByText("Working", { exact: true })).toHaveLength(1);
  expect(view.getAllByText("Gathering updates", { exact: true })).toHaveLength(1);
  expect(view.getByRole("link", { name: "bugs" })).not.toBeNull();
  view.rerender(<HeaderActivity agents={[queued]} />);
  expect(view.getAllByText("Gathering updates", { exact: true })).toHaveLength(1);
  expect(view.queryByText("Working", { exact: true })).toBeNull();
});

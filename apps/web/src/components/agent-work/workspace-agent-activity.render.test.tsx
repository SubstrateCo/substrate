import "@/components/test-support";
import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";

const { WorkspaceAgentActivity } = await import("./workspace-agent-activity");
const { Button } = await import("@/components/ui/button");
afterEach(cleanup);

test("reordering parallel work keeps each location with its own transcript and stop action", async () => {
  const selected: string[] = [];
  const runs = ["launch", "product"].map((id) => ({
    id,
    label: id,
    location: <a href={`/messages?conversationId=${id}`}>{id}</a>,
    activity: `Working in ${id}`,
    actions: (
      <div>
        <Button onClick={() => selected.push(`transcript:${id}`)}>Open transcript</Button>
        <Button onClick={() => selected.push(`stop:${id}`)}>Stop run</Button>
      </div>
    ),
  }));
  const props = { name: "Coder", avatar: null };
  const view = render(
    <ul>
      <WorkspaceAgentActivity {...props} runs={runs} />
    </ul>,
  );
  view.rerender(
    <ul>
      <WorkspaceAgentActivity {...props} runs={[runs[1]!, runs[0]!]} />
    </ul>,
  );
  const product = within(view.getByRole("listitem", { name: "product" }));
  expect(product.getByRole("link").getAttribute("href")).toBe("/messages?conversationId=product");
  await act(async () => {
    fireEvent.click(product.getByRole("button", { name: "Open transcript" }));
    fireEvent.click(product.getByRole("button", { name: "Stop run" }));
  });
  expect(selected).toEqual(["transcript:product", "stop:product"]);
  const launch = within(view.getByRole("listitem", { name: "launch" }));
  expect(launch.getByRole("link").getAttribute("href")).toBe("/messages?conversationId=launch");
  await act(async () => {
    fireEvent.click(launch.getByRole("button", { name: "Stop run" }));
  });
  expect(selected).toEqual(["transcript:product", "stop:product", "stop:launch"]);
});

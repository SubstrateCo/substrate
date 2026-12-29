import "@/components/test-support";
import { googleWorkspaceConnection } from "@substrate/contracts/mcp-connections/google";

import { afterEach, expect, mock, test } from "bun:test";

const { cleanup, fireEvent, render } = await import("@testing-library/react");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const { ManagedConnectionRow } = await import("./connection-row");

afterEach(cleanup);

function openActions(tier: "personal" | "workspace", canManage: boolean, connected: boolean) {
  const onAction = mock();
  const connection = {
    ...googleWorkspaceConnection({
      tier,
      clientId: "client",
      secret: "secret",
      services: ["gmail"],
    }),
    id: "google",
    agentIds: [],
    canManage,
    connected,
  };
  const view = render(
    <TooltipProvider>
      <ManagedConnectionRow
        connection={connection}
        busy={false}
        openSetup={mock()}
        onAction={onAction}
      />
    </TooltipProvider>,
  );
  fireEvent.keyDown(view.getByRole("button", { name: `Actions for ${connection.name}` }), {
    key: "Enter",
  });
  return { view, onAction };
}

test("a personal Google connection can be deleted before sign-in without hovering", async () => {
  const { view, onAction } = openActions("personal", true, false);
  fireEvent.click(await view.findByRole("menuitem", { name: "Delete connection" }));
  expect(onAction).toHaveBeenCalledWith("remove");
});

test("a workspace member can disconnect their Google account without delete access", async () => {
  const { view, onAction } = openActions("workspace", false, true);
  const disconnect = await view.findByRole("menuitem", { name: "Disconnect my account" });
  expect(view.queryByRole("menuitem", { name: "Delete connection" })).toBeNull();
  fireEvent.click(disconnect);
  expect(onAction).toHaveBeenCalledWith("disconnect");
});

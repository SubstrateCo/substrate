import "@/components/test-support";
import { appProviders } from "@/components/test-support";
import { expect, mock, test } from "bun:test";

const { fireEvent, render, waitFor } = await import("@testing-library/react");
const mutate = mock();
await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org", userId: "user" }),
}));
await mock.module("@/queries/objects/availability", () => ({
  useFieldAvailability: () => ({
    status: "ready",
    supports: (id: string, operation: string) =>
      id === "summary" || (operation === "read" && ["kind", "occurredAt"].includes(id)),
  }),
}));
await mock.module("@/queries/context/interactions", () => ({
  useInteractionMutation: () => ({ mutate, isPending: false }),
}));
const { InteractionChangeDialog } = await import("./interaction-dialogs");
const Providers = await appProviders();

for (const origin of ["manual", "calendar_event", "message_publication"]) {
  test(`${origin} summary edit preserves native times and omits the retired end time`, async () => {
    mutate.mockClear();
    const view = render(
      <Providers>
        <InteractionChangeDialog
          change={{
            action: "edit",
            entityId: "record",
            origin,
            summary: "Original",
            kind: "call",
            occurredAt: "2025-04-01T10:30:40Z",
            endedAt: "2025-04-01T11:30:40Z",
          }}
          onClose={mock()}
        />
      </Providers>,
    );
    try {
      expect(Boolean(view.queryByLabelText("Occurred at"))).toBe(origin === "manual");
      expect(view.queryByLabelText("Ended at (optional)")).toBeNull();
      fireEvent.change(view.getByRole("textbox", { name: "Summary" }), {
        target: { value: "Updated" },
      });
      fireEvent.click(view.getByRole("button", { name: "Save" }));
      await waitFor(() =>
        expect(mutate.mock.calls[0]?.[0]).toEqual({
          action: "updateInteraction",
          organizationId: "org",
          entityId: "record",
          summary: "Updated",
        }),
      );
    } finally {
      view.unmount();
    }
  });
}

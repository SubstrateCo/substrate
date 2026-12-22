import "@/components/test-support";
import type { ReactNode } from "react";

import { render } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

const router = await import("@tanstack/react-router");
await mock.module("@tanstack/react-router", () => ({
  ...router,
  Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
}));
await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org", userId: "user" }),
}));
const { ActionProvider, Renderer, StateProvider, VisibilityProvider } =
  await import("@json-render/react");
const { interfaceRegistry } = await import("./registry");

test("a saved interface keeps an unavailable record's label and neighboring navigation", () => {
  const entityId = crypto.randomUUID();
  const ui = render(
    <StateProvider>
      <VisibilityProvider>
        <ActionProvider handlers={{}}>
          <Renderer
            registry={interfaceRegistry}
            spec={{
              root: "list",
              elements: {
                list: { type: "Stack", props: {}, children: ["past", "current"] },
                past: {
                  type: "RecordLink",
                  props: { entityType: "retired", entityId, label: "Original brief" },
                },
                current: {
                  type: "RecordLink",
                  props: { entityType: "project", entityId, label: "Project" },
                },
              },
            }}
          />
        </ActionProvider>
      </VisibilityProvider>
    </StateProvider>,
  );
  try {
    expect(ui.getByText("Original brief").closest("a, button")).toBeNull();
    expect(ui.getByRole("link", { name: "Project" }).getAttribute("href")).toBe("/tasks");
  } finally {
    ui.unmount();
  }
});

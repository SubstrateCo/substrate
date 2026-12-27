import type { ReactNode } from "react";

import { appProviders } from "@/components/test-support";
import { render, waitFor } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

let agentFilter = "deleted";
const hooks = await import("../work-hooks");
await mock.module("../work-hooks", () => ({
  ...hooks,
  useAgentsSearch: () => [{ agentFilter }, () => {}],
}));
await mock.module("@/queries/realtime/health", () => ({ useRealtimeLive: () => true }));
const layout = await import("@/components/layout/page-layout");
await mock.module("@/components/layout/page-layout", () => ({
  ...layout,
  SplitOverviewLayout: ({ children }: { children: ReactNode }) => children,
}));
const read = mock(async (_ids: string[]) => []);
await mock.module("@/queries/agent-work/server", () => ({
  routineOverviewOptions: (_user: string, _org: string, ids: string[]) => ({
    queryKey: ["routines", ids],
    queryFn: () => read(ids),
    initialPageParam: null,
    getNextPageParam: () => undefined,
    enabled: ids.length > 0,
  }),
  routinesOptions: (_user: string, _org: string, id: string) => ({
    queryKey: ["schedules", id],
    queryFn: async () => [],
  }),
  needsYouOptions: () => ({
    queryKey: ["needs-you"],
    queryFn: async () => ({ requests: [] }),
  }),
}));
const { RoutinesOverview } = await import("./routines-overview");

test.each(["deleted", "remaining"])(
  "routine selection recovers a deleted agent without disabling remaining agents (%s)",
  async (selection) => {
    agentFilter = selection;
    read.mockClear();
    const Providers = await appProviders({ scope: { userId: "user", organizationId: "org" } });
    const view = render(
      <Providers>
        <RoutinesOverview
          agents={[
            { id: "remaining", name: "Remaining", avatar: "" },
            { id: "other", name: "Other", avatar: "" },
          ]}
          catalog={{ status: "ready", data: {}, error: null }}
          onRetryCatalog={() => {}}
          onSelect={() => {}}
          onManage={() => {}}
        />
      </Providers>,
    );
    try {
      await waitFor(() =>
        expect(read.mock.calls).toEqual([
          [selection === "deleted" ? ["other", "remaining"] : ["remaining"]],
        ]),
      );
      await view.findByRole("heading", {
        name: selection === "deleted" ? "No routines yet" : "No matching routine runs",
      });
    } finally {
      view.unmount();
      Providers.client.clear();
    }
  },
);

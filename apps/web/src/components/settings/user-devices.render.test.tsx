import { skipToken } from "@tanstack/react-query";

import type { ReactNode } from "react";

import { appProviders } from "@/components/test-support";
import { expect, mock, test } from "bun:test";

const { render } = await import("@testing-library/react");
const router = await import("@tanstack/react-router");
await mock.module("@tanstack/react-router", () => ({
  ...router,
  Link: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
await mock.module("@/queries/agents/catalog", () => ({
  agentDevicesOptions: () => ({ queryKey: ["devices"], queryFn: skipToken }),
  agentCatalogQueryOptions: () => ({
    queryKey: ["catalog"],
    queryFn: skipToken,
    staleTime: Infinity,
  }),
}));
const { UserDevices } = await import("./user-devices");

for (const count of [2, 20]) {
  test(`agent assignments stay scoped and avoid repeated scans across ${count} desktops`, async () => {
    const Providers = await appProviders();
    let reads = 0;
    const agents = ["First", "Second", "Unassigned", "Other workspace"].map((name, index) => ({
      get id() {
        reads++;
        return name;
      },
      name,
      organizationId: index === 3 ? "other" : "org",
      kind: "harness",
    }));
    Providers.client.setQueryData(["catalog"], {
      agents,
      runSettings: ["First", "Second", "Other workspace"].map((agentId) => ({
        agentId,
        homeDevice: { id: "desktop-0" },
      })),
    });
    Providers.client.setQueryData(
      ["devices"],
      Array.from({ length: count }, (_, index) => ({
        id: `desktop-${index}`,
        name: `Desktop ${index}`,
        platform: "linux",
        lastSeenAt: "2026-12-01T00:00:00Z",
      })),
    );
    reads = 0;
    const view = render(
      <Providers>
        <UserDevices userId="user" organizationId="org" />
      </Providers>,
    );
    try {
      const names = view.getAllByText(
        /^(Desktop [01]|First|Second|Agents without a desktop|Unassigned|Other workspace)$/,
      );
      expect(names.map((el) => el.textContent)).toEqual([
        "Desktop 0",
        "First",
        "Second",
        "Desktop 1",
        "Agents without a desktop",
        "Unassigned",
      ]);
      expect(view.getAllByText("No agents in this workspace")).toHaveLength(count - 1);
      // One home lookup, one React key and one settings link per visible agent.
      expect(reads).toBeLessThanOrEqual(3 * 3);
    } finally {
      view.unmount();
      Providers.client.clear();
    }
  });
}

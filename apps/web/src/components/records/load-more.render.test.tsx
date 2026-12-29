import type { ActivityPage } from "@substrate/contracts/activity";

import { appProviders } from "@/components/test-support";
import { fireEvent, render } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

const fetchNextPage = mock(async () => {});
const page: ActivityPage = {
  items: [
    {
      id: "activity",
      entityId: "record",
      action: "created",
      label: "Created record",
      changedFields: [],
      createdAt: "2026-01-01T00:00:00Z",
      actor: { type: "human", displayName: "Alex", image: null },
    },
  ],
  nextCursor: { id: "activity", createdAt: "2026-01-01T00:00:00Z" },
};
const query = {
  data: { pages: [page], pageParams: [null] },
  error: null,
  isPending: false,
  isFetching: false,
  isFetchingNextPage: false,
  hasNextPage: true,
  fetchNextPage,
};
const reactQuery = { ...(await import("@tanstack/react-query")) };
await mock.module("@tanstack/react-query", () => ({
  ...reactQuery,
  useInfiniteQuery: () => query,
}));
await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org", userId: "user" }),
}));

const { RecordActivity } = await import("./activity/record-activity");
const { RelatedPanel } = await import("./related/related-panel");

for (const panel of ["activity", "related"] as const) {
  test.each(["refresh", "next page", "idle"])(`${panel} pagination during %s`, async (phase) => {
    fetchNextPage.mockClear();
    query.isFetching = phase !== "idle";
    query.isFetchingNextPage = phase === "next page";
    // Related pagination also remains available when filtering leaves no visible records.
    query.data.pages = panel === "activity" ? [page] : [{ ...page, items: [] }];
    const { Providers, client } = await appProviders();
    const content =
      panel === "activity" ? (
        <RecordActivity entityId="record" />
      ) : (
        <RelatedPanel entityId="record" show="links" />
      );
    const view = render(<Providers>{content}</Providers>);
    const button = view.getByRole("button", {
      name: panel === "activity" ? "Load more activity" : "Show more linked records",
    });
    try {
      expect(button.getAttribute("aria-busy")).toBe(String(phase === "next page"));
      expect(button).toHaveProperty("disabled", phase !== "idle");
      fireEvent.click(button);
      expect(fetchNextPage).toHaveBeenCalledTimes(phase === "idle" ? 1 : 0);
    } finally {
      view.unmount();
      client.clear();
    }
  });
}

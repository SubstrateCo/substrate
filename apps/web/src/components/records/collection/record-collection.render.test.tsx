import "@/components/test-support";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { RecordCollectionFilters } from "./record-collection-search";
import { TooltipProvider } from "@/components/ui/tooltip";
import { queryKeys } from "@/queries/keys";
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

const router = { ...(await import("@tanstack/react-router")) };
await mock.module("@tanstack/react-router", () => ({ ...router, useNavigate: () => mock() }));
await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org" }),
}));
const { RecordCollection } = await import("./record-collection");

afterEach(cleanup);

test("default and archived deal views observe only the displayed collection", () => {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, enabled: false } },
  });
  const list = queryKeys.crmList("org", "deals", "", false);
  const pipeline = [...list, "pipeline"];
  const archived = queryKeys.crmList("org", "deals", "", true);
  client.setQueryData(list, []);
  client.setQueryData(pipeline, { deals: [], truncated: false });
  client.setQueryData(archived, []);
  client.setQueryData(queryKeys.crmPipeline("org"), []);
  client.setQueryData([...queryKeys.crm("org"), "settings"], { defaultCurrency: "USD" });
  const observed = () =>
    client
      .getQueryCache()
      .findAll({
        predicate: (query) =>
          query.getObserversCount() > 0 &&
          (query.queryKey[2] === "contacts" || query.queryKey[3] === "deals"),
      })
      .map((query) => query.queryKey);
  const view = (filters: RecordCollectionFilters) => (
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <RecordCollection
          kind="deals"
          filters={filters}
          onFiltersChange={mock()}
          renderPipeline={() => null}
        />
      </TooltipProvider>
    </QueryClientProvider>
  );
  const screen = render(view({}));
  expect(observed()).toEqual([pipeline]);
  screen.rerender(view({ dealView: "list" }));
  expect(observed()).toEqual([list]);
  screen.rerender(view({ dealView: "pipeline", archived: true }));
  expect(observed()).toEqual([archived]);
});

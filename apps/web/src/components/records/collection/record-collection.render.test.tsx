import "@/components/test-support";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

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

test("switching deal views observes only the displayed record list", () => {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, enabled: false } },
  });
  const list = queryKeys.crmList("org", "deals", "", false);
  const pipeline = [...list, "pipeline"];
  client.setQueryData(list, []);
  client.setQueryData(pipeline, { deals: [], truncated: false });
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
  const view = (dealView: "list" | "pipeline") => (
    <QueryClientProvider client={client}>
      <RecordCollection
        kind="deals"
        filters={{ dealView }}
        onFiltersChange={mock()}
        renderPipeline={() => null}
      />
    </QueryClientProvider>
  );
  const screen = render(view("pipeline"));
  expect(observed()).toEqual([pipeline]);
  screen.rerender(view("list"));
  expect(observed()).toEqual([list]);
});

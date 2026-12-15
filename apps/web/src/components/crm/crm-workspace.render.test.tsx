import "@/components/test-support";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { ReactNode } from "react";

import { render, within } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

const stages = Array.from({ length: 6 }, (_, i) => ({ id: String(i), name: `Stage ${i}` }));
let reads = 0;
const deals = Array.from({ length: 100 }, (_, i) => ({
  entityId: `deal-${i}`,
  title: `Deal ${i}`,
  amount: null,
  currency: "USD",
  get stageId() {
    reads++;
    return String(i % 5);
  },
}));
const pipeline = { stages, board: { deals, truncated: false } };
await mock.module("@/components/records/collection/record-collection", () => ({
  RecordCollection: ({
    renderPipeline,
  }: {
    renderPipeline: (props: typeof pipeline) => ReactNode;
  }) => renderPipeline(pipeline),
}));
await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org" }),
}));
await mock.module("./deals/deal-detail", () => ({ CrmRecordSheet: () => null }));
await mock.module("./settings/crm-settings", () => ({ CrmSettings: () => null }));
await mock.module("@/components/layout/sheet/use-panel-return", () => ({
  usePanelReturn: () => () => {},
}));
const layout = ({ children }: { children: ReactNode }) => children;
await mock.module("@/components/layout/page-layout", () => ({
  PageLayout: layout,
  PageContent: layout,
  SectionSidebar: () => null,
}));
const router = { ...(await import("@tanstack/react-router")) };
await mock.module("@tanstack/react-router", () => ({
  ...router,
  useNavigate: () => () => {},
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
}));
const { CrmWorkspace } = await import("./crm-workspace");

test("the deals pipeline classifies 100 deals once and keeps stage and card order", () => {
  const client = new QueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <CrmWorkspace filters={{}} />
    </QueryClientProvider>,
  );
  try {
    for (let i = 0; i < 5; i++) {
      const list = view.getByRole("list", { name: `Stage ${i} deals` });
      expect(
        within(list)
          .getAllByText(/^Deal /)
          .map((link) => link.textContent),
      ).toEqual(Array.from({ length: 20 }, (_, j) => `Deal ${i + j * 5}`));
    }
    expect(view.getByText("No deals in this stage")).toBeTruthy();
    expect(reads).toBeLessThanOrEqual(deals.length);
  } finally {
    view.unmount();
    client.clear();
  }
});

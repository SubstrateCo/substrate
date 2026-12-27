import "@/components/test-support";
import type { ReactNode } from "react";

import { appProviders } from "@/components/test-support";
import { request } from "@/lib/agent-work/test-support";
import { expect, mock, test } from "bun:test";

const { fireEvent, render } = await import("@testing-library/react");
const { QueryClient } = await import("@tanstack/react-query");
await mock.module("../../work-hooks", () => ({
  useAgentsSearch: () => [{}, () => {}],
  optionField: () => ({}),
}));
await mock.module("@/queries/realtime/health", () => ({ useRealtimeLive: () => true }));
await mock.module("@/components/layout/page-layout", () => ({
  WorkConsoleLayout: ({ header, list }: { header: ReactNode; list: ReactNode }) => (
    <>
      {header}
      {list}
    </>
  ),
  PageBody: ({ children }: { children: ReactNode }) => children,
}));
await mock.module("@/components/layout/page-layout/page-mobile-back-button", () => ({
  PageMobileBackButton: () => null,
}));
const api = { ...(await import("@/api/context/links")) };
let fail = true;
const targetId = (index: number) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
const lookup = mock(async ({ data }: { data: { ids: string[] } }) => {
  if (data.ids.length > 50) throw new Error("Too many targets");
  if (fail && data.ids.includes(targetId(50))) throw new Error("Batch unavailable");
  return data.ids.map((id) => ({
    id,
    type: "task" as const,
    title: `Title target-${Number(id.slice(-12))}`,
    location: null,
    conversationId: null,
  }));
});
await mock.module("@/api/context/links", () => ({ ...api, getRecordLabels: lookup }));
const { NeedsYou } = await import("./needs-you");
const { agentStatusOptions, needsYouOptions } = await import("@/queries/agent-work/server");
const { conversationsQueryOptions } = await import("@/queries/messaging/options");

test("Needs you keeps 51 decisions available when a label batch fails and retries the missing names", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const requests = Array.from({ length: 51 }, (_, index) =>
    request({
      id: `request-${index}`,
      kind: "proposal",
      payload: { type: "proposal", summary: "Delete task" },
      proposal: {
        action: {
          tool: "delete_records",
          input: { recordType: "task", recordIds: [targetId(index)] },
        },
        actionHash: "hash",
        outcome: null,
        deletedRecordIds: [],
      },
    }),
  );
  client.setQueryData(needsYouOptions("user", "org", true).queryKey, {
    requests,
    turns: [],
    items: [],
    refreshInMs: null,
  });
  client.setQueryData(agentStatusOptions("user", "org", true).queryKey, []);
  client.setQueryData(conversationsQueryOptions("org").queryKey, []);
  const Providers = await appProviders({
    client,
    scope: { organizationId: "org", userId: "user" },
  });
  const onSelect = mock();
  const view = render(
    <Providers>
      <NeedsYou onSelect={onSelect} onBack={() => {}} agentAvatars={[]} />
    </Providers>,
  );
  try {
    expect(await view.findByRole("button", { name: "Retry record names" })).toBeTruthy();
    expect(view.getAllByRole("button", { name: "Delete task" })).toHaveLength(51);
    fireEvent.click(view.getAllByRole("button", { name: "Delete task" })[50]!);
    expect(onSelect).toHaveBeenCalledTimes(1);
    fail = false;
    fireEvent.click(view.getByRole("button", { name: "Retry record names" }));
    expect(await view.findByRole("button", { name: "Delete task: Title target-50" })).toBeTruthy();
    expect(view.getAllByRole("button", { name: /^Delete task: Title target-/ })).toHaveLength(51);
    expect(view.queryByRole("button", { name: "Retry record names" })).toBeNull();
  } finally {
    view.unmount();
    client.clear();
  }
});

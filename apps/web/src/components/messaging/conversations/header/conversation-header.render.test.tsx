import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { appProviders } from "@/components/test-support";
import { queryKeys } from "@/queries/keys";
import { render } from "@testing-library/react";
import { expect, test } from "bun:test";

const { MembersButton } = await import("./conversation-header");
const Providers = await appProviders();

test("a closed members panel shows the channel count without a roster", () => {
  const client = new QueryClient();
  const view = render(
    <Providers>
      <QueryClientProvider client={client}>
        <MembersButton
          channel={{ organizationId: "org", conversationId: "c1", count: 101 }}
          members={[]}
          organizations={[]}
        />
      </QueryClientProvider>
    </Providers>,
  );
  expect(view.getByRole("button", { name: "Members, 101 members" })).toBeDefined();
  expect(client.getQueryState(queryKeys.conversationMembers("org", "c1"))).toBeUndefined();
  view.unmount();
});

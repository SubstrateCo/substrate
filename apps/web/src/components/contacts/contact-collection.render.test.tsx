import "@/components/test-support";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { ContactKind } from "./records/record-kinds";
import { TooltipProvider } from "@/components/ui/tooltip";
import { queryKeys } from "@/queries/keys";
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

const router = { ...(await import("@tanstack/react-router")) };
await mock.module("@tanstack/react-router", () => ({
  ...router,
  Link: ({ children }: { children: React.ReactNode }) => <a href="/contacts">{children}</a>,
  useNavigate: () => mock(),
}));
await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org" }),
}));
const { ContactCollection } = await import("./contact-collection");

afterEach(cleanup);

test("switching between contacts and companies stops observing the previous list", () => {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, enabled: false } },
  });
  const contacts = [...queryKeys.contacts("org"), "list", "", false, ""];
  const companies = [...queryKeys.contacts("org"), "companies", "", false, ""];
  client.setQueryData(contacts, []);
  client.setQueryData(companies, []);
  const view = (kind: ContactKind) => (
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <ContactCollection kind={kind} filters={{}} onFiltersChange={mock()} />
      </TooltipProvider>
    </QueryClientProvider>
  );
  const screen = render(view("contacts"));
  expect(client.getQueryCache().find({ queryKey: contacts })?.getObserversCount()).toBe(1);
  expect(client.getQueryCache().find({ queryKey: companies })?.getObserversCount()).toBe(0);
  screen.rerender(view("companies"));
  expect(client.getQueryCache().find({ queryKey: companies })?.getObserversCount()).toBe(1);
  expect(client.getQueryCache().find({ queryKey: contacts })?.getObserversCount()).toBe(0);
});

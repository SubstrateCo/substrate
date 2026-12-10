import "@/components/test-support";
import type { ReactNode } from "react";

import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

let organizationId = "org";
let crm = true;
let title: string | null = "Source record";
const requests: { kind: string; organizationId: string }[] = [];

await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId, userId: "viewer" }),
}));
await mock.module("@/components/workspace/apps/organization-apps-context", () => ({
  useOrganizationApps: () => ({ enabled: () => crm }),
}));
const router = { ...(await import("@tanstack/react-router")) };
await mock.module("@tanstack/react-router", () => ({
  ...router,
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
}));
const links = { ...(await import("@/api/context/links")) };
await mock.module("@/api/context/links", () => ({
  ...links,
  getRecordLabels: async ({ data }: { data: { organizationId: string; ids: string[] } }) => {
    requests.push({ kind: "label", organizationId: data.organizationId });
    return title === null ? [] : [{ id: data.ids[0], title, type: "contact", location: null }];
  },
}));
const contacts = { ...(await import("@/api/contacts/requests")) };
await mock.module("@/api/contacts/requests", () => ({
  ...contacts,
  getContact: async ({ data }: { data: { organizationId: string } }) => {
    requests.push({ kind: "contact-detail", organizationId: data.organizationId });
    return { profile: { displayName: title } };
  },
  getCompany: async ({ data }: { data: { organizationId: string } }) => {
    requests.push({ kind: "company-detail", organizationId: data.organizationId });
    return { company: { name: title } };
  },
}));
const deals = { ...(await import("@/api/crm/requests")) };
await mock.module("@/api/crm/requests", () => ({
  ...deals,
  getDeal: async ({ data }: { data: { organizationId: string } }) => {
    requests.push({ kind: "deal-detail", organizationId: data.organizationId });
    return { deal: { title } };
  },
}));
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { recordLabelsOptions } = await import("@/queries/context/links");
const { ConversationSource } = await import("./conversation-source");

afterEach(() => {
  cleanup();
  requests.length = 0;
  organizationId = "org";
  crm = true;
  title = "Source record";
});

for (const type of ["contact", "company", "deal"] as const) {
  test(`source label for a ${type} reads one authorized label and no full detail`, async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    try {
      const view = render(
        <QueryClientProvider client={client}>
          <ConversationSource source={{ type, entityId: "record" }} />
        </QueryClientProvider>,
      );
      await waitFor(() => expect(view.getByText("Source record")).toBeTruthy());
      expect(requests).toEqual([{ kind: "label", organizationId: "org" }]);
    } finally {
      client.clear();
    }
  });
}

test("source label keeps contacts enabled without CRM and skips a disabled deal", async () => {
  crm = false;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  try {
    const view = render(
      <QueryClientProvider client={client}>
        <ConversationSource source={{ type: "deal", entityId: "deal" }} />
        <ConversationSource source={{ type: "contact", entityId: "contact" }} />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(view.getByText("Source record")).toBeTruthy());
    expect(requests).toEqual([{ kind: "label", organizationId: "org" }]);
  } finally {
    client.clear();
  }
});

test("source label refreshes renames and revocation without leaking another workspace's title", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Source = () => (
    <QueryClientProvider client={client}>
      <ConversationSource source={{ type: "contact", entityId: "record" }} />
    </QueryClientProvider>
  );
  try {
    const view = render(<Source />);
    await waitFor(() => expect(view.getByText("Source record")).toBeTruthy());
    title = "Renamed source";
    act(() => {
      void client.invalidateQueries({ queryKey: recordLabelsOptions("org", ["record"]).queryKey });
    });
    await waitFor(() => expect(view.getByText("Renamed source")).toBeTruthy());
    title = null;
    act(() => {
      void client.invalidateQueries({ queryKey: recordLabelsOptions("org", ["record"]).queryKey });
    });
    await waitFor(() => expect(requests.length).toBe(3));
    await waitFor(() => expect(view.container.textContent).toBe(""));
    title = "Other workspace";
    organizationId = "other-org";
    act(() =>
      view.rerender(
        <QueryClientProvider client={client}>
          <ConversationSource source={{ type: "contact", entityId: "record" }} />
        </QueryClientProvider>,
      ),
    );
    expect(view.queryByText("Renamed source")).toBeNull();
    await waitFor(() => expect(view.getByText("Other workspace")).toBeTruthy());
    expect(requests).toEqual([
      { kind: "label", organizationId: "org" },
      { kind: "label", organizationId: "org" },
      { kind: "label", organizationId: "org" },
      { kind: "label", organizationId: "other-org" },
    ]);
  } finally {
    client.clear();
  }
});

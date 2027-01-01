import "@/components/test-support";
import type { ConversationCallSummary } from "@substrate/contracts/meetings";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { useEffect, type ReactNode } from "react";

import type { Conversation } from "@/lib/messaging/conversations";
import type { Connections } from "@/queries/connections";
import { queryKeys } from "@/queries/keys";
import { act, render, waitFor } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

type PendingRequest = {
  path: string;
  signal: AbortSignal | null | undefined;
  resolve: (data: Conversation[] | ConversationCallSummary[] | Connections) => void;
};
type RestoreSearch = { conversationId?: string };
let requests: PendingRequest[] = [];
const apiModule = { ...(await import("@/api/client")) };
const testApi = apiModule.createApi(
  Object.assign(
    async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      const url = input instanceof Request ? input.url : input.toString();
      const path = new URL(url, "http://localhost").pathname;
      if (path.endsWith("/unread")) return Response.json({ success: true, data: [] });
      const pending = Promise.withResolvers<Response>();
      requests.push({
        path,
        signal: init?.signal,
        resolve: (data) => pending.resolve(Response.json({ success: true, data })),
      });
      return pending.promise;
    },
    { preconnect: () => {} },
  ),
  { wrap: (fetch) => fetch },
);
await mock.module("@/api/client", () => ({ ...apiModule, api: testApi.api.v1 }));

let mobile = false;
await mock.module("@/hooks/media/use-media-query", () => ({
  useMinWidth: () => !mobile,
}));
let restored: { id: string; replace?: boolean } | undefined;
const router = { ...(await import("@tanstack/react-router")) };
await mock.module("@tanstack/react-router", () => ({
  ...router,
  useNavigate: () => () => {},
  Navigate: ({
    search,
    replace,
  }: {
    search: (previous: RestoreSearch) => { conversationId: string };
    replace?: boolean;
  }) => {
    useEffect(() => {
      restored = { id: search({}).conversationId, replace };
    }, [search, replace]);
    return null;
  },
}));
await mock.module("@/components/layout/sheet/use-panel-return", () => ({
  usePanelReturn: () => () => {},
}));
await mock.module("@/components/search/workspace-search-request", () => ({
  useWorkspaceSearch: () => ({ openSearch: () => {} }),
}));
await mock.module("./use-direct-message-targets", () => ({
  useDirectMessageTargets: () => ({ people: [], agents: [], loading: false }),
}));
await mock.module("./use-sidebar-organizer", () => ({
  useSidebarOrganizer: () => ({ organizer: { sections: [] }, dialogs: null }),
}));
await mock.module("../conversations/conversation-pane", () => ({
  ConversationPane: ({ conversation }: { conversation: Conversation }) => (
    <p>Conversation {conversation.id}</p>
  ),
}));
const layout = { ...(await import("@/components/layout/page-layout")) };
await mock.module("@/components/layout/page-layout", () => ({
  ...layout,
  PageLayout: ({ children }: { children: ReactNode }) => <main>{children}</main>,
  PageContent: ({ children }: { children: ReactNode }) => <section>{children}</section>,
}));
const { SidebarCalls } = await import("@/components/meetings/conversation/sidebar-calls");
await mock.module("../conversations/sidebar/conversation-sidebar", () => ({
  // Keep the sidebar's real request owners; omit row actions and drag-and-drop UI.
  ConversationSidebar: ({ invitations }: { invitations: ReactNode }) => (
    <SidebarCalls>
      <aside aria-label="Conversations">{invitations}</aside>
    </SidebarCalls>
  ),
}));
const { WorkspaceScopeContext } = await import("@/components/workspace/workspace-scope-context");
const { MessagingWorkspace } = await import("./messaging-workspace");

function fixture() {
  requests = [];
  restored = undefined;
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  });
  function App({ conversationId }: { conversationId?: string }) {
    return (
      <QueryClientProvider client={client}>
        <WorkspaceScopeContext value={{ organizationId: "org", userId: "user" }}>
          <MessagingWorkspace conversationId={conversationId} />
        </WorkspaceScopeContext>
      </QueryClientProvider>
    );
  }
  const view = render(<App />);
  const matching = (path: string) => requests.filter((request) => request.path.endsWith(path));
  return {
    client,
    view,
    matching,
    select: (conversationId: string) => view.rerender(<App conversationId={conversationId} />),
    close: () => {
      view.unmount();
      for (const request of requests) request.resolve([]);
      client.clear();
    },
  };
}

// SAFETY: Selection reads these fields only; the conversation pane and row UI are stubbed.
const conversation = {
  id: "first",
  name: "General",
  kind: "channel",
  joined: true,
  sidebarHidden: false,
  subject: null,
} as Conversation;

test("restoring the first conversation keeps pending sidebar requests mounted and reads each once", async () => {
  mobile = false;
  const f = fixture();
  try {
    await waitFor(() => {
      expect(f.matching("/connections")).toHaveLength(1);
      expect(f.matching("/meetings/summaries")).toHaveLength(1);
    });
    const pendingSidebar = [f.matching("/connections")[0]!, f.matching("/meetings/summaries")[0]!];
    await act(async () => f.matching("/messaging/conversations")[0]!.resolve([conversation]));
    await waitFor(() => expect(restored).toEqual({ id: "first", replace: true }));
    const sidebarDuringRestore = !!f.view.queryByRole("complementary", { name: "Conversations" });
    await act(async () => f.select("first"));
    expect(f.view.getByText("Conversation first")).toBeTruthy();
    expect({
      sidebarDuringRestore,
      connections: f.matching("/connections").length,
      summaries: f.matching("/meetings/summaries").length,
      aborted: pendingSidebar.map((request) => request.signal?.aborted),
    }).toEqual({
      sidebarDuringRestore: true,
      connections: 1,
      summaries: 1,
      aborted: [false, false],
    });
    await act(async () => {
      pendingSidebar[0]!.resolve({ connections: [], invitations: [], admin: false });
      pendingSidebar[1]!.resolve([]);
    });
    await waitFor(() => {
      expect(f.client.getQueryData(queryKeys.connections("org"))).toEqual({
        connections: [],
        invitations: [],
        admin: false,
      });
      expect(f.client.getQueryData(queryKeys.conversationCalls("org"))).toEqual([]);
    });
  } finally {
    f.close();
  }
});

test("mobile keeps the conversation list without automatically selecting the first conversation", async () => {
  mobile = true;
  const f = fixture();
  try {
    await act(async () => f.matching("/messaging/conversations")[0]!.resolve([conversation]));
    await waitFor(() =>
      expect(f.client.getQueryData(queryKeys.conversationList("org"))).toEqual([conversation]),
    );
    expect(restored).toBeUndefined();
    expect(f.view.queryByText("Conversation first")).toBeNull();
    expect(f.view.getByRole("complementary", { name: "Conversations" })).toBeTruthy();
  } finally {
    f.close();
  }
});

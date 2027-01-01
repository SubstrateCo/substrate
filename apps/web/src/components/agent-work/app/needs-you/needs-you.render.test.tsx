import "@/components/test-support";
import type { AgentNeedsYou } from "@substrate/contracts/agent-work";

import type { ReactNode } from "react";

import { appProviders } from "@/components/test-support";
import { attentionTurn, request } from "@/lib/agent-work/test-support";
import type { Conversation } from "@/lib/messaging/conversations";
import { expect, mock, test } from "bun:test";

const { act, fireEvent, render } = await import("@testing-library/react");
const { QueryClient } = await import("@tanstack/react-query");
const router = { ...(await import("@tanstack/react-router")) };
await mock.module("@tanstack/react-router", () => ({
  ...router,
  Link: ({
    to,
    search,
    children,
  }: {
    to: string;
    search: Record<string, string | undefined>;
    children: ReactNode;
  }) => (
    <a
      href={`${to}?${new URLSearchParams(
        Object.entries(search).filter((entry): entry is [string, string] => entry[1] !== undefined),
      )}`}
    >
      {children}
    </a>
  ),
}));
await mock.module("../../work-hooks", () => ({
  useAgentsSearch: () => [{}, () => {}],
  optionField: () => ({}),
}));
await mock.module("@/queries/realtime/health", () => ({ useRealtimeLive: () => true }));
await mock.module("@/components/layout/page-layout", () => ({
  WorkConsoleLayout: ({
    header,
    list,
    detail,
  }: {
    header: ReactNode;
    list: ReactNode;
    detail: ReactNode;
  }) => (
    <>
      {header}
      {list}
      {detail}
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
const messaging = { ...(await import("@/api/messaging/requests")) };
let readDirectory = async (): Promise<Conversation[]> => [];
await mock.module("@/api/messaging/requests", () => ({
  ...messaging,
  listConversations: () => readDirectory(),
}));
await mock.module("../../attention/attention-entry-body", () => ({
  AttentionEntryBody: () => null,
}));
const { NeedsYou } = await import("./needs-you");
const { agentStatusOptions, needsYouOptions } = await import("@/queries/agent-work/server");
const { conversationsQueryOptions } = await import("@/queries/messaging/options");

async function renderNeedsYou(data: AgentNeedsYou, selectedId: string) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(needsYouOptions("user", "org", true).queryKey, data);
  client.setQueryData(agentStatusOptions("user", "org", true).queryKey, []);
  const Providers = await appProviders({
    client,
    scope: { organizationId: "org", userId: "user" },
  });
  const onSelect = mock();
  const view = render(
    <Providers>
      <NeedsYou selectedId={selectedId} onSelect={onSelect} onBack={() => {}} agentAvatars={[]} />
    </Providers>,
  );
  return { client, view, onSelect };
}

const empty: AgentNeedsYou = { requests: [], turns: [], items: [], refreshInMs: null };

test("Needs you keeps 51 decisions available when a label batch fails and retries the missing names", async () => {
  const listConversations = mock(async (): Promise<Conversation[]> => []);
  readDirectory = listConversations;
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
  const { client, view, onSelect } = await renderNeedsYou(
    { ...empty, requests },
    "request:request-0",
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
    expect(view.getByRole("link", { name: "Direct message" }).getAttribute("href")).toBe(
      "/messages?workspaceId=org&conversationId=conversation&messageId=reply",
    );
    expect(listConversations).toHaveBeenCalledTimes(0);
  } finally {
    view.unmount();
    client.clear();
  }
});

test("an empty Needs you inbox loads source links only when a later turn needs them", async () => {
  let directory: Conversation[] = [
    {
      id: "conversation",
      organizationId: "org",
      kind: "channel",
      name: "Launch",
      subjectEntityId: null,
      private: false,
      createdBy: "user",
      createdAt: "2026-11-08T10:00:00Z",
      subject: null,
      canPost: true,
      archived: false,
      canArchive: false,
      organizations: [],
      partner: false,
      members: [],
      memberCount: 2,
      joined: true,
      sidebarSectionId: null,
      sidebarSortKey: null,
      sidebarHidden: false,
      canShare: false,
      canManage: false,
      canDelete: false,
    },
  ];
  const listConversations = mock(async () => directory);
  readDirectory = listConversations;
  const { client, view } = await renderNeedsYou(empty, "turn:turn");
  const needsYouKey = needsYouOptions("user", "org", true).queryKey;
  try {
    expect(await view.findByText("Nothing needs you")).toBeTruthy();
    expect(listConversations).toHaveBeenCalledTimes(0);
    await act(async () => {
      client.setQueryData(needsYouKey, { ...empty, turns: [attentionTurn({ place: null })] });
    });
    expect(await view.findByText("A conversation you can’t open", { selector: "p" })).toBeTruthy();
    expect(listConversations).toHaveBeenCalledTimes(0);
    await act(async () => {
      client.setQueryData(needsYouKey, {
        ...empty,
        turns: [attentionTurn({ place: { conversationId: "conversation", threadId: "root" } })],
      });
    });
    const link = await view.findByRole("link", { name: "In Launch" });
    expect(link.getAttribute("href")).toBe(
      "/messages?workspaceId=org&conversationId=conversation&messageId=root",
    );
    expect(listConversations).toHaveBeenCalledTimes(1);
    directory = [{ ...directory[0]!, name: "Renamed" }];
    await act(async () => {
      await client.invalidateQueries({ queryKey: conversationsQueryOptions("org").queryKey });
    });
    expect(await view.findByRole("link", { name: "In Renamed" })).toBeTruthy();
    directory = [];
    await act(async () => {
      await client.invalidateQueries({ queryKey: conversationsQueryOptions("org").queryKey });
    });
    expect(await view.findByText("A conversation you can’t open", { selector: "p" })).toBeTruthy();
    expect(view.queryByRole("link", { name: "In Renamed" })).toBeNull();
    await act(async () => {
      client.setQueryData(needsYouKey, empty);
    });
    expect(await view.findByText("Nothing needs you")).toBeTruthy();
    await act(async () => {
      await client.invalidateQueries({ queryKey: conversationsQueryOptions("org").queryKey });
    });
    expect(listConversations).toHaveBeenCalledTimes(3);
  } finally {
    view.unmount();
    client.clear();
  }
});

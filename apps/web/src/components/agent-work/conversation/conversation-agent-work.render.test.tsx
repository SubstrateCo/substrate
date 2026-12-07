import type { AgentConversationWorkView } from "@substrate/contracts/agent-work";
import type { ExternalVisibleRequestView } from "@substrate/contracts/external-assistants";

import { queryOptions } from "@tanstack/react-query";

import type { ReactNode } from "react";

import { appProviders } from "@/components/test-support";
import { assistantPlace, assistantRequest, conversationId } from "@/lib/agent-work/test-support";
import type { Conversation } from "@/lib/messaging/conversations";
import { act, render } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

/** The owner's conversation work, as the server's conversation-work read returns it. */
let assistantRequests: ExternalVisibleRequestView[] = [];
const work = (): AgentConversationWorkView => ({
  conversationId,
  sessions: [],
  turns: [],
  items: [],
  requests: [],
  assistantRequests,
  presence: [],
});

await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org", userId: "owner" }),
}));
const server = { ...(await import("@/queries/agent-work/server")) };
await mock.module("@/queries/agent-work/server", () => ({
  ...server,
  conversationWorkOptions: () =>
    queryOptions({ queryKey: ["conversation-work"], queryFn: async () => work() }),
  conversationRequestsOptions: () =>
    queryOptions({
      queryKey: ["conversation-work"],
      queryFn: async () => work(),
      select: (view: AgentConversationWorkView) => view.requests,
    }),
  needsYouOptions: () =>
    queryOptions({
      queryKey: ["needs-you"],
      queryFn: async () => ({
        requests: [],
        assistantRequests,
        turns: [],
        items: [],
        refreshInMs: null,
      }),
    }),
}));
const catalog = { ...(await import("@/queries/agents/catalog")) };
await mock.module("@/queries/agents/catalog", () => ({
  ...catalog,
  agentCatalogQueryOptions: () =>
    queryOptions({ queryKey: ["agents"], queryFn: async () => ({ agents: [] }) }),
}));
const health = { ...(await import("@/queries/realtime/health")) };
await mock.module("@/queries/realtime/health", () => ({ ...health, useRealtimeLive: () => false }));

// The fold's height animation has no layout here; the card's content is what this test reads.
await mock.module("@/components/motion/fold", () => ({
  Fold: ({ children }: { children: ReactNode }) => children,
}));

const Providers = await appProviders();
const { ConversationAgentWork } = await import("./conversation-agent-work");
const { AgentWorkMessages, AgentWorkSlot } = await import("./agent-work-slot");

const conversation: Conversation = {
  id: conversationId,
  organizationId: "org",
  kind: "dm",
  subjectEntityId: null,
  name: "Research Muse",
  private: true,
  createdBy: "owner",
  createdAt: "2026-11-08T09:00:00.000Z",
  subject: null,
  canPost: true,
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
};

/** The thread of `root`, with the assistant's reply, as the thread pane renders it. */
function Thread() {
  return (
    <Providers>
      <ConversationAgentWork conversation={conversation} onTranscript={() => {}}>
        <AgentWorkMessages messageIds={new Set(["root", "reply"])} threadId="root">
          <AgentWorkSlot messageId="root" fromAgent={false} />
          <AgentWorkSlot messageId="reply" fromAgent />
        </AgentWorkMessages>
      </ConversationAgentWork>
    </Providers>
  );
}

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 10)));

test("an assistant's question renders as a card under the reply that asked it", async () => {
  assistantRequests = [assistantRequest()];
  const view = render(<Thread />);
  await settle();
  const card = view.getByRole("region", { name: "The agent has a question" });
  expect(card.textContent).toContain("Archive the follow-ups too?");
  expect(card.textContent).toContain("Muse");
  view.unmount();
});

test("an answered question stays under its reply with the owner's answer", async () => {
  assistantRequests = [
    assistantRequest({
      status: "resolved",
      response: { type: "questions", answers: { answer: ["Yes, archive them"] } },
      resolvedAt: "2026-11-08T10:05:00Z",
    }),
  ];
  const view = render(<Thread />);
  await settle();
  expect(view.getByText("Archive the follow-ups too?")).toBeTruthy();
  expect(view.getByText(/Answered: Yes, archive them/)).toBeTruthy();
  view.unmount();
});

test("a failed approval shows its reason under the item's message", async () => {
  assistantRequests = [
    assistantRequest({
      kind: "proposal",
      status: "failed",
      place: { ...assistantPlace, anchorMessageId: "root" },
      payload: { type: "proposal", summary: "Delete 1 task" },
      proposal: {
        action: { tool: "delete_records", input: { recordType: "task", recordIds: [] } },
        actionHash: "hash",
        outcome: { status: "failed", error: "The record changed after it was proposed." },
      },
    }),
  ];
  const view = render(<Thread />);
  await settle();
  expect(view.getByText("Delete 1 task")).toBeTruthy();
  expect(
    view.getByText(/Approved, but it failed: The record changed after it was proposed\./),
  ).toBeTruthy();
  view.unmount();
});

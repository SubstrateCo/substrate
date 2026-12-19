import type {
  AgentConversationWorkView,
  AgentVisibleRequestView,
} from "@substrate/contracts/agent-work";

import { queryOptions } from "@tanstack/react-query";

import type { ReactNode } from "react";

import { appProviders } from "@/components/test-support";
import { assistantPlace, assistantRequest, conversationId } from "@/lib/agent-work/test-support";
import type { Conversation } from "@/lib/messaging/conversations";
import { act, render } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

/** The owner's conversation work, as the server's conversation-work read returns it. */
let assistantRequests: AgentVisibleRequestView[] = [];
const work = (): AgentConversationWorkView => ({
  conversationId,
  sessions: [],
  turns: [],
  items: [],
  // Agents' and assistants' requests are one list.
  requests: assistantRequests,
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
        requests: assistantRequests,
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
// No label comes back: the server leaves out a record that is deleted or that the owner cannot open.
const links = { ...(await import("@/queries/context/links")) };
await mock.module("@/queries/context/links", () => ({
  ...links,
  recordLabelsOptions: (_organizationId: string, ids: readonly string[]) =>
    queryOptions({ queryKey: ["labels", ...ids], queryFn: async () => [] }),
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
  archived: false,
  canArchive: false,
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

const taskId = "7d0c1a52-41f5-4c8e-9a51-6f2b3c4d5e6f";
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 10)));

test("an assistant's question renders as a card under the reply that asked it", async () => {
  assistantRequests = [assistantRequest()];
  const view = render(<Thread />);
  await settle();
  // The card names its asker, as a proposal does, with the provider beside the name.
  const card = view.getByRole("region", { name: "Research Muse has a question" });
  expect(card.textContent).toContain("Archive the follow-ups too?");
  expect(card.querySelector("header")!.textContent).toContain("Muse");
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
  expect(view.getByText("Answered")).toBeTruthy();
  expect(view.getByText("Your answer: Yes, archive them")).toBeTruthy();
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
        deletedRecordIds: [],
      },
    }),
  ];
  const view = render(<Thread />);
  await settle();
  expect(view.getByText("Delete 1 task")).toBeTruthy();
  // A short status in the error colour, and the reason on a line of its own.
  expect(view.getByText("Failed").className).toContain("text-destructive");
  expect(
    view.getByText("Approved, but it did not run. The record changed after it was proposed."),
  ).toBeTruthy();
  view.unmount();
});

const blockedProposal = (deletedRecordIds: string[]) =>
  assistantRequest({
    kind: "proposal",
    expiresAt: null,
    place: { ...assistantPlace, anchorMessageId: "root" },
    payload: { type: "proposal", summary: "Delete 1 task" },
    proposal: {
      action: { tool: "delete_records", input: { recordType: "task", recordIds: [taskId] } },
      actionHash: "hash",
      outcome: null,
      deletedRecordIds,
    },
  });

test("a proposal whose record was deleted says so and offers only Dismiss", async () => {
  assistantRequests = [blockedProposal([taskId])];
  const view = render(<Thread />);
  await settle();
  const card = view.getByRole("region", { name: "Research Muse proposes" });
  expect(card.textContent).toContain("The record was deleted. This request can no longer run.");
  expect(card.textContent).toContain("A deleted record");
  // The effect cannot happen, so the card does not describe it.
  expect(card.textContent).not.toContain("Effect");
  expect(card.textContent).not.toContain("can’t open");
  expect(view.getByRole("button", { name: "Dismiss" })).toBeTruthy();
  expect(view.queryByRole("button", { name: "Delete all" })).toBeNull();
  view.unmount();
});

test("a proposal whose record the owner cannot open keeps the can’t-open wording", async () => {
  assistantRequests = [blockedProposal([])];
  const view = render(<Thread />);
  await settle();
  const card = view.getByRole("region", { name: "Research Muse proposes" });
  expect(card.textContent).toContain("so you can’t approve it");
  expect(card.textContent).not.toContain("was deleted");
  expect(card.textContent).toContain("Effect");
  expect(view.getByRole("button", { name: "Decline" })).toBeTruthy();
  view.unmount();
});

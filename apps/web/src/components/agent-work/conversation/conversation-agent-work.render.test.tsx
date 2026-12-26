import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { renderCounter } from "@/components/test-support";
import { item, source, turn } from "@/lib/agent-work/test-support";
import type { Conversation } from "@/lib/messaging/conversations";
import { queryKeys } from "@/queries/keys";
import { act, render } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org", userId: "viewer" }),
}));
const { ConversationAgentWork } = await import("./conversation-agent-work");
const { useAgentWorkRenderer } = await import("./agent-work-context");
const { AgentWorkSlot } = await import("./agent-work-slot");
const { AgentWorkStatus, AgentWorkBadge } = await import("./agent-work-slot");
const { WorkspaceActivityContext } = await import("../workspace-activity-context");

const conversation: Conversation = {
  id: "conversation",
  organizationId: "org",
  kind: "channel",
  subjectEntityId: null,
  name: "General",
  private: false,
  createdBy: "viewer",
  createdAt: "2026-12-07T09:00:00.000Z",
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
  canShare: true,
  canManage: false,
  canDelete: false,
};
const renders = renderCounter();

function Reader() {
  const renderer = useAgentWorkRenderer();
  renders.hit("reader");
  return renderer?.pendingKey;
}

test("unrelated pane renders do not notify agent-work readers, but changed callbacks do", () => {
  const client = new QueryClient({ defaultOptions: { queries: { enabled: false } } });
  const reader = <Reader />;
  const onTranscript = () => {};
  const pane = (tick: number, transcript = onTranscript) => (
    <QueryClientProvider client={client}>
      <ConversationAgentWork conversation={conversation} onTranscript={transcript}>
        {reader}
        <span>{tick}</span>
      </ConversationAgentWork>
    </QueryClientProvider>
  );
  const view = render(pane(0));
  expect(renders.total()).toBe(1);
  renders.reset();

  view.rerender(pane(1));
  expect(renders.total()).toBe(0);

  view.rerender(pane(2, () => {}));
  expect(renders.total()).toBe(1);
  view.unmount();
  client.clear();
});

test("channel messages do not show queued or sending activity", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { enabled: false } } });
  const key = queryKeys.agentWorkConversation("viewer", "org", conversation.id);
  const reply = item({
    held: true,
    sourceRef: {
      source: "owner_message",
      conversationId: conversation.id,
      messageId: "reply",
      threadId: "thread",
    },
  });
  const work = { sessions: [], turns: [turn()], items: [reply], requests: [], presence: [] };
  client.setQueryData(key, work);
  const view = render(
    <QueryClientProvider client={client}>
      <ConversationAgentWork conversation={conversation} onTranscript={() => {}}>
        <AgentWorkSlot messageId="reply" fromAgent={false} />
      </ConversationAgentWork>
    </QueryClientProvider>,
  );
  expect(view.queryByRole("status")).toBeNull();
  expect(view.queryByRole("button", { name: "Send now" })).toBeNull();
  await act(async () => {
    client.setQueryData(key, {
      ...work,
      turns: [turn({ itemIds: [reply.id] })],
      items: [{ ...reply, held: false, steered: true, status: "submitted" }],
    });
  });
  expect(view.queryByRole("status")).toBeNull();
  view.unmount();
  client.clear();
});

test("channel messages hide completed activity but retain failure reports", () => {
  const client = new QueryClient({ defaultOptions: { queries: { enabled: false } } });
  const key = queryKeys.agentWorkConversation("viewer", "org", conversation.id);
  const completed = turn({
    status: "completed",
    sourceMessages: [source("completed", "2026-11-08T10:00:00Z")],
  });
  const failed = turn({
    id: "failed",
    status: "failed",
    sourceMessages: [source("failed", "2026-11-08T10:00:00Z")],
  });
  client.setQueryData(key, {
    sessions: [],
    turns: [completed, failed],
    items: [],
    requests: [],
    presence: [],
  });
  const view = render(
    <QueryClientProvider client={client}>
      <ConversationAgentWork conversation={conversation} onTranscript={() => {}}>
        <AgentWorkStatus messageId="completed" />
        <AgentWorkBadge messageId="completed" />
        <AgentWorkStatus messageId="failed" />
      </ConversationAgentWork>
    </QueryClientProvider>,
  );
  expect(view.queryByText(/Worked for/)).toBeNull();
  expect(view.getByText("Failed")).toBeTruthy();
  view.unmount();
  client.clear();
});

test.each([
  ["running", "Working…"],
  ["waiting", "Waiting"],
  ["queued", "Queued"],
])(
  "shared channel presence (%s) resolves its owner from full members, not the agent-only sidebar preview",
  (status, label) => {
    const client = new QueryClient({
      defaultOptions: { queries: { enabled: false, staleTime: Infinity } },
    });
    const agent = {
      actorId: "shared-agent",
      name: "Coder",
      avatar: null,
      type: "agent" as const,
      userId: null,
      ownerUserId: "teammate",
      agentId: null,
      image: null,
      provider: null,
      organizationId: "org",
      external: false,
    };
    const owner = {
      ...agent,
      actorId: "teammate-actor",
      type: "human" as const,
      userId: "teammate",
      ownerUserId: null,
      name: "Teammate",
    };
    client.setQueryData(queryKeys.conversationMembers("org", conversation.id), [agent, owner]);
    client.setQueryData(queryKeys.agentWorkConversation("viewer", "org", conversation.id), {
      sessions: [],
      turns: [],
      items: [],
      requests: [],
      executionLimits: [],
      presence: [
        {
          agent: { actorId: agent.actorId, name: agent.name, avatar: null },
          status,
          threadId: "thread",
          anchorMessageId: "anchor",
        },
      ],
    });
    const publish = mock();
    const view = render(
      <QueryClientProvider client={client}>
        <WorkspaceActivityContext value={publish}>
          <ConversationAgentWork
            conversation={{ ...conversation, members: [{ ...agent, ownerUserId: null }] }}
            onTranscript={() => {}}
          >
            {null}
          </ConversationAgentWork>
        </WorkspaceActivityContext>
      </QueryClientProvider>,
    );
    expect(publish.mock.calls.at(-1)?.[0]).toMatchObject([
      {
        id: "shared-agent",
        owner: { userId: "teammate", name: "Teammate" },
        status: label,
        queued: status === "queued",
        runs: [{ label: "#General › Thread" }],
      },
    ]);
    view.unmount();
    client.clear();
  },
);

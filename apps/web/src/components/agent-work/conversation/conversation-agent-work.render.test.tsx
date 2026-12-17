import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { renderCounter } from "@/components/test-support";
import type { Conversation } from "@/lib/messaging/conversations";
import { render } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org", userId: "viewer" }),
}));
const { ConversationAgentWork } = await import("./conversation-agent-work");
const { useAgentWorkRenderer } = await import("./agent-work-context");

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

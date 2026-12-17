import "@/components/test-support";
import type { ReactNode } from "react";

import type { WorkspaceReference } from "@/components/messaging/references/entity-reference";
import type { messageLink } from "@/lib/navigation/record-links";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterAll, afterEach, expect, mock, spyOn, test } from "bun:test";

const navigate = mock(async (_target: ReturnType<typeof messageLink>) => {});
const errors = mock((_message: string) => {});
await mock.module("sonner", () => ({ toast: { error: errors } }));
const router = { ...(await import("@tanstack/react-router")) };
await mock.module("@tanstack/react-router", () => ({
  ...router,
  useNavigate: () => navigate,
}));
await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ userId: "owner", organizationId: "org" }),
}));
await mock.module("@/api/compatibility/client", () => ({
  compatibility: { wrap: (fetch: typeof globalThis.fetch) => fetch },
}));

const requests: { path: string; body: unknown }[] = [];
const first = { kind: "harness", id: "first", isDefault: true, enabled: true, disabledApps: [] };
const next = { ...first, id: "next" };
const fetch = spyOn(globalThis, "fetch").mockImplementation(
  Object.assign(
    async (input: Parameters<typeof globalThis.fetch>[0], init?: RequestInit) => {
      const url = input instanceof Request ? input.url : input.toString();
      const request = new Request(new URL(url, window.location.origin), init);
      const path = new URL(request.url).pathname;
      const body = await request.json();
      requests.push({ path, body });
      if (path === "/api/v1/agents/list")
        return Response.json({ success: true, data: { agents: [next], runSettings: [] } });
      if (path === "/api/v1/messaging/conversations")
        return Response.json({
          success: true,
          data: { id: body.agentIds[0] === "next" ? "next-dm" : "first-dm" },
        });
      throw new Error(`Unexpected request: ${path}`);
    },
    { preconnect: globalThis.fetch.preconnect },
  ),
);

const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { queryKeys } = await import("@/queries/keys");
const { queryDefaults } = await import("@/queries/defaults");
const { createDraftStore } = await import("@/components/messaging/composer/draft-store");
const {
  ComposerDrafts,
  ComposerDraftReferences,
  ComposerDraftFocus,
  ComposerSendRequests,
  composerDraftKey,
} = await import("@/components/messaging/composer/composer-draft-context");
const { useAgentAction } = await import("./use-agent-action");

afterEach(() => {
  cleanup();
  navigate.mockClear();
  errors.mockClear();
  requests.length = 0;
});
afterAll(() => fetch.mockRestore());

test("an action reads the new server default without moving the old agent's draft or sending", async () => {
  const client = new QueryClient({ defaultOptions: { queries: queryDefaults } });
  client.setQueryData(queryKeys.agents("owner"), { agents: [first], runSettings: [] });
  const drafts = createDraftStore();
  const oldKey = composerDraftKey("org", "first-dm");
  const nextKey = composerDraftKey("org", "next-dm");
  drafts.set(oldKey, "Keep this with First helper");
  const references = new Map<string, WorkspaceReference[]>();
  const firstReference = { kind: "contact" as const, id: "contact", label: "Jamie" };
  references.set(oldKey, [firstReference]);
  const focus = new Map<string, number>();
  const sends = new Map<string, { id: string; body: string }>();
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        <ComposerDrafts value={drafts}>
          <ComposerDraftReferences value={references}>
            <ComposerDraftFocus value={focus}>
              <ComposerSendRequests value={sends}>{children}</ComposerSendRequests>
            </ComposerDraftFocus>
          </ComposerDraftReferences>
        </ComposerDrafts>
      </QueryClientProvider>
    );
  }
  try {
    const hook = renderHook(() => useAgentAction(), { wrapper: Wrapper });
    await act(async () => hook.result.current({ body: "Create a project" }));
    await waitFor(() => {
      expect(errors.mock.calls).toEqual([]);
      expect(requests.find(({ path }) => path === "/api/v1/messaging/conversations")?.body).toEqual(
        {
          organizationId: "org",
          agentIds: ["next"],
          kind: "agent_dm",
          private: true,
        },
      );
    });
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith({
        to: "/messages",
        search: { workspaceId: "org", conversationId: "next-dm", messageId: undefined },
      }),
    );
    expect(drafts.get(oldKey)).toBe("Keep this with First helper");
    expect(references.get(oldKey)).toEqual([firstReference]);
    expect(drafts.get(nextKey)).toBe("Create a project");
    expect(sends.size).toBe(0);
    expect(requests.filter(({ path }) => path === "/api/v1/messaging/messages")).toEqual([]);
  } finally {
    client.clear();
  }
});

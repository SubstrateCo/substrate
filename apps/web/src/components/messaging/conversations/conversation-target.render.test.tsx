import "@/components/test-support";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  useLocation,
} from "@tanstack/react-router";

import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

const targets = await import("@/api/context/message-targets");
await mock.module("@/api/context/message-targets", () => ({
  ...targets,
  loadMessageTarget: async () => {
    throw new Error("Message moved");
  },
}));
const requests = await import("@/api/context/links");
let locate = async () => ({ conversationId: "destination" });
await mock.module("@/api/context/links", () => ({
  ...requests,
  getMessageLocation: () => locate(),
}));
const { messageLocationOptions, messageTargetOptions } = await import("@/queries/context/links");
const { ConversationTarget } = await import("./conversation-target");

afterEach(cleanup);

async function fixture(redirectMoved = true, fetching = false) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, retryOnMount: false, refetchOnMount: false } },
  });
  for (const id of ["source", "destination", "third"])
    client
      .getQueryCache()
      .build(client, messageTargetOptions("org", id, "message"))
      .setState({ status: "error", error: new Error("Message moved") });
  const location = messageLocationOptions("org", "message");
  client.getQueryCache().build(client, location);
  client.setQueryData(location.queryKey, { conversationId: "destination", threadId: null });
  const rendered: string[] = [];
  const root = createRootRoute();
  const before = createRoute({ getParentRoute: () => root, path: "/before" });
  const route = createRoute({
    getParentRoute: () => root,
    path: "/messages",
    validateSearch: (search) => search,
    component: Page,
  });
  function Page() {
    const search = useLocation({ select: (location) => location.searchStr });
    const conversationId = new URLSearchParams(search).get("conversationId")!;
    return (
      <ConversationTarget
        organizationId="org"
        conversationId={conversationId}
        messageId="message"
        messageView="auto"
        redirectMoved={redirectMoved}
      >
        {() => {
          rendered.push(conversationId);
          return <p>{conversationId}</p>;
        }}
      </ConversationTarget>
    );
  }
  const history = createMemoryHistory({
    initialEntries: [
      "/before",
      "/messages?conversationId=source&messageId=message&messageView=auto",
    ],
    initialIndex: 1,
  });
  const router = createRouter({ routeTree: root.addChildren([before, route]), history });
  const refresh = fetching ? client.refetchQueries({ queryKey: location.queryKey }) : undefined;
  const view = render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(router.state.status).toBe("idle"));
  return { client, location, rendered, router, history, refresh, view };
}

test("a located moved message redirects before mounting the old view and replaces history on repeated moves", async () => {
  const f = await fixture();
  try {
    await waitFor(() =>
      expect(f.router.state.location.search).toMatchObject({
        workspaceId: "org",
        conversationId: "destination",
        messageId: "message",
        messageView: "auto",
      }),
    );
    expect(f.rendered).not.toContain("source");
    await act(async () => {
      f.client.setQueryData(f.location.queryKey, { conversationId: "third", threadId: null });
    });
    await waitFor(() => expect(f.router.state.location.search.conversationId).toBe("third"));
    expect(f.view.getByText("third")).toBeDefined();
    expect(f.history.length).toBe(2);
    await act(async () => f.history.back());
    await waitFor(() => expect(f.router.state.location.pathname).toBe("/before"));
  } finally {
    f.view.unmount();
    f.client.clear();
  }
});

test("a cached location cannot redirect while a newer location is being fetched", async () => {
  const pending = Promise.withResolvers<{ conversationId: string }>();
  locate = () => pending.promise;
  const f = await fixture(true, true);
  try {
    expect(f.router.state.location.search.conversationId).toBe("source");
    await act(async () => {
      pending.resolve({ conversationId: "third" });
      await f.refresh;
    });
    await waitFor(() => expect(f.router.state.location.search.conversationId).toBe("third"));
    expect(f.rendered).not.toContain("destination");
  } finally {
    pending.resolve({ conversationId: "third" });
    f.view.unmount();
    f.client.clear();
    locate = async () => ({ conversationId: "destination" });
  }
});

test("an embedded conversation does not redirect the workspace after a message moves", async () => {
  const f = await fixture(false);
  try {
    expect(f.view.getByText("source")).toBeDefined();
    expect(f.router.state.location.search.conversationId).toBe("source");
    expect(f.history.length).toBe(2);
  } finally {
    f.view.unmount();
    f.client.clear();
  }
});

test("a failed location refresh cannot redirect from retained data; a successful retry can", async () => {
  const pending = Promise.withResolvers<{ conversationId: string }>();
  locate = () => pending.promise;
  const f = await fixture(true, true);
  try {
    expect(f.router.state.location.search.conversationId).toBe("source");
    await act(async () => {
      pending.reject(new Error("Location refresh failed"));
      await f.refresh;
    });
    await waitFor(() => expect(f.client.getQueryState(f.location.queryKey)?.status).toBe("error"));
    expect(f.router.state.location.search.conversationId).toBe("source");
    expect(f.rendered).not.toContain("destination");
    locate = async () => ({ conversationId: "third" });
    await act(async () => {
      await f.client.refetchQueries({ queryKey: f.location.queryKey });
    });
    await waitFor(() => expect(f.router.state.location.search.conversationId).toBe("third"));
    expect(f.rendered).not.toContain("destination");
    expect(f.history.length).toBe(2);
  } finally {
    pending.resolve({ conversationId: "third" });
    f.view.unmount();
    f.client.clear();
    locate = async () => ({ conversationId: "destination" });
  }
});

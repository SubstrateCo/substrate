import { QueryClient } from "@tanstack/react-query";

import { switchOrganizationInApp } from "./switch-organization";
import type { getSession } from "@/api/auth/session";
import { registerUnsavedDraft } from "@/lib/navigation/unsaved-drafts";
import { queryKeys } from "@/queries/keys";
import { conversationsQueryOptions } from "@/queries/messaging/options";
import { afterEach, expect, mock, spyOn, test } from "bun:test";

const messages = {
  to: "/messages",
  search: { workspaceId: "target" },
  replace: true,
  ignoreBlocker: true,
};
const picker = { to: "/organizations", search: {}, replace: true, ignoreBlocker: true };

function testRouter() {
  return { navigate: mock(async (_options: { replace?: boolean }) => {}), clearCache: () => {} };
}

async function failedSwitch(
  router: ReturnType<typeof testRouter>,
  actions: ReturnType<typeof authActions>,
) {
  return switchOrganizationInApp("target", "user", client, router, true, actions).catch(
    (error: Error) => error.message,
  );
}
const client = new QueryClient();
const session = (
  organizationId: string,
  userId = "user",
): NonNullable<Awaited<ReturnType<typeof getSession>>> => ({
  user: {
    id: userId,
    email: "user@example.com",
    name: "User",
    emailVerified: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  },
  session: {
    id: "session",
    userId,
    activeOrganizationId: organizationId,
    createdAt: new Date(),
    updatedAt: new Date(),
    expiresAt: new Date(Date.now() + 60_000),
  },
});

function authActions(options?: { rejectActivation?: boolean; userId?: string }) {
  client.setQueryData(queryKeys.session, session("source"));
  return {
    setActiveOrganization: mock(async (_organizationId: string) => {
      if (options?.rejectActivation) throw new Error("Workspace unavailable");
    }),
    refreshSession: mock(async (queryClient: QueryClient) => {
      const next = session("target", options?.userId);
      queryClient.setQueryData(queryKeys.session, next);
      return next;
    }),
  };
}

afterEach(() => {
  mock.restore();
  client.clear();
});

test("keeping a draft does not change the server session or navigate", async () => {
  const actions = authActions();
  const previous = client.getQueryData(queryKeys.session);
  const unregister = registerUnsavedDraft(async () => false, "Task");
  const router = testRouter();
  try {
    expect(await switchOrganizationInApp("target", "user", client, router, true, actions)).toBe(
      false,
    );
    expect(actions.setActiveOrganization).not.toHaveBeenCalled();
    expect(actions.refreshSession).not.toHaveBeenCalled();
    expect(router.navigate).not.toHaveBeenCalled();
    expect(client.getQueryData(queryKeys.session)).toBe(previous);
  } finally {
    unregister();
  }
});

test("failed activation leaves the current session and route intact", async () => {
  const actions = authActions({ rejectActivation: true });
  const previous = client.getQueryData(queryKeys.session);
  const router = testRouter();
  expect(await failedSwitch(router, actions)).toBe("Workspace unavailable");
  expect(client.getQueryData(queryKeys.session)).toBe(previous);
  expect(router.navigate).not.toHaveBeenCalled();
});

test("switching after session cache eviction verifies the destination and drops old record search", async () => {
  const actions = authActions();
  client.removeQueries({ queryKey: queryKeys.session });
  client.setQueryData(queryKeys.organizationSummary("target"), { id: "target", name: "Old" });
  client.setQueryData(queryKeys.organizationApps("target", "user"), { enabledApps: ["tasks"] });
  const router = testRouter();
  router.navigate.mockImplementation(async () => {
    expect(client.getQueryData(queryKeys.session)).toMatchObject({
      user: { id: "user" },
      session: { activeOrganizationId: "target" },
    });
    expect(client.getQueryData(queryKeys.organizationSummary("target"))).toBeUndefined();
    expect(client.getQueryData(queryKeys.organizationApps("target", "user"))).toBeUndefined();
  });
  expect(await switchOrganizationInApp("target", "user", client, router, true, actions)).toBe(true);
  expect(router.navigate.mock.calls).toEqual([[messages]]);
  expect(actions.setActiveOrganization).toHaveBeenCalledWith("target");
});

test("a changed user cannot resume the destination's private cache", async () => {
  const actions = authActions({ userId: "different-user" });
  const directory = spyOn(client, "query");
  client.setQueryData(queryKeys.organizationSummary("target"), { name: "Cached" });
  client.setQueryData(queryKeys.organizations, [{ name: "Previous user's private workspace" }]);
  const router = testRouter();
  expect(await failedSwitch(router, actions)).toContain("Your session changed");
  expect(router.navigate.mock.calls).toEqual([[picker]]);
  expect(client.getQueryData(queryKeys.organizationSummary("target"))).toBeUndefined();
  expect(client.getQueryData(queryKeys.organizations)).toBeUndefined();
  expect(directory).not.toHaveBeenCalled();
});

test("an unverified or different active workspace never starts the destination directory", async () => {
  for (const invalid of [
    { ...session("target"), user: { ...session("target").user, emailVerified: false } },
    session("other"),
  ]) {
    const actions = authActions();
    actions.refreshSession.mockImplementation(async (queryClient) => {
      queryClient.setQueryData(queryKeys.session, invalid);
      return invalid;
    });
    const directory = spyOn(client, "query");
    const router = testRouter();
    expect(await failedSwitch(router, actions)).toContain("Your session changed");
    expect(router.navigate.mock.calls).toEqual([[picker]]);
    expect(directory).not.toHaveBeenCalled();
    directory.mockRestore();
  }
});

test("a directory failure does not prevent navigation and remains available for retry", async () => {
  const actions = authActions();
  const query = client.query.bind(client);
  const failure = new Error("Directory unavailable");
  let read: Promise<unknown> | undefined;
  spyOn(client, "query").mockImplementation((options) => {
    const result = query({
      ...options,
      queryFn: async () => {
        throw failure;
      },
    });
    read = result;
    return result;
  });
  const router = testRouter();
  expect(await switchOrganizationInApp("target", "user", client, router, true, actions)).toBe(true);
  expect(router.navigate.mock.calls).toEqual([[messages]]);
  await read?.catch(() => {});
  const key = conversationsQueryOptions("target").queryKey;
  expect(client.getQueryState(key)?.error).toBe(failure);
});

test("a failed session refresh after activation recovers without retaining the old record route", async () => {
  const actions = authActions();
  actions.refreshSession.mockImplementationOnce(async () => {
    throw new Error("Session read failed");
  });
  const router = testRouter();
  expect(await failedSwitch(router, actions)).toBe("Session read failed");
  expect(router.navigate.mock.calls).toEqual([[picker]]);
  expect(client.getQueryData(queryKeys.session)).toMatchObject({
    session: { activeOrganizationId: "target" },
  });
});

test("failed destination navigation recovers to workspace selection under the new session", async () => {
  const actions = authActions();
  const router = testRouter();
  router.navigate.mockRejectedValueOnce(new Error("Navigation failed"));
  expect(await failedSwitch(router, actions)).toBe("Navigation failed");
  expect(router.navigate.mock.calls).toEqual([[messages], [picker]]);
  expect(client.getQueryData(queryKeys.session)).toMatchObject({
    session: { activeOrganizationId: "target" },
  });
});

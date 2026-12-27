import { MutationObserver, QueryClient } from "@tanstack/react-query";

import {
  acceptInvitationMutationOptions,
  createOrganizationMutationOptions,
  organizationActivationOptions,
} from "./selection-mutations";
import { registerUnsavedDraft } from "@/lib/navigation/unsaved-drafts";
import { queryKeys } from "@/queries/keys";
import { expect, mock, test } from "bun:test";

test("an open meeting blocks workspace switching and linked-workspace activation without changing the session", async () => {
  const client = new QueryClient();
  const activate = mock((organizationId: string) => {
    client.setQueryData(queryKeys.session, { activeOrganizationId: organizationId });
    return Promise.resolve(true);
  });
  client.setQueryData(queryKeys.session, { activeOrganizationId: "meeting-workspace" });
  try {
    const options = organizationActivationOptions(activate, "meeting-workspace");
    const switcher = new MutationObserver(client, options.switchTo(null));
    const sharing = new MutationObserver(client, options.openLinked);
    const attempts = await Promise.allSettled([
      switcher.mutate("other"),
      sharing.mutate({ organizationId: "other", destination: "/messages" }),
    ]);
    for (const attempt of attempts)
      expect(attempt).toMatchObject({
        status: "rejected",
        reason: { message: "Leave or close your meeting before switching workspaces." },
      });
    expect(activate).not.toHaveBeenCalled();
    expect(client.getQueryData(queryKeys.session)).toEqual({
      activeOrganizationId: "meeting-workspace",
    });
  } finally {
    client.clear();
  }
});

test("an open meeting allows links to its workspace, and closing it permits another workspace", async () => {
  const client = new QueryClient();
  const activate = mock((_organizationId: string, _destination?: string | null) =>
    Promise.resolve(true),
  );
  try {
    const meeting = organizationActivationOptions(activate, "current");
    const sameWorkspace = new MutationObserver(client, meeting.openLinked);
    expect(
      await sameWorkspace.mutate({ organizationId: "current", destination: "/messages" }),
    ).toBe(true);
    const closed = organizationActivationOptions(activate);
    expect(await new MutationObserver(client, closed.switchTo()).mutate("other")).toBe(true);
    expect(activate.mock.calls).toEqual([
      ["current", "/messages"],
      ["other", undefined],
    ]);
  } finally {
    client.clear();
  }
});

test("an open meeting blocks workspace creation because creation changes the active workspace", async () => {
  const client = new QueryClient();
  try {
    const create = new MutationObserver(client, createOrganizationMutationOptions(client, true));
    expect(create.mutate({ name: "New workspace", slug: "new-workspace" })).rejects.toThrow(
      "Leave or close your meeting before creating a workspace.",
    );
  } finally {
    client.clear();
  }
});

test("an open meeting blocks invitation acceptance because acceptance changes the active workspace", async () => {
  const client = new QueryClient();
  try {
    const accept = new MutationObserver(
      client,
      acceptInvitationMutationOptions(client, "invitation", true),
    );
    expect(accept.mutate()).rejects.toThrow(
      "Leave or close your meeting before accepting a workspace invitation.",
    );
  } finally {
    client.clear();
  }
});

test("activation keeps the current workspace and cache when the user keeps editing", async () => {
  const client = new QueryClient();
  const draft = mock(() => Promise.resolve(false));
  const unregister = registerUnsavedDraft(draft, "Project");
  try {
    client.setQueryData(queryKeys.session, { activeOrganizationId: "current" });
    const options = organizationActivationOptions();
    const switcher = new MutationObserver(client, options.switchTo(null));
    const sharing = new MutationObserver(client, options.openLinked);
    expect(await switcher.mutate("target")).toBe(false);
    expect(await sharing.mutate({ organizationId: "target", destination: "/setup/complete" })).toBe(
      false,
    );
    expect(draft).toHaveBeenCalledTimes(2);
    expect(client.getQueryData(queryKeys.session)).toEqual({ activeOrganizationId: "current" });
    expect(client.getQueryState(queryKeys.session)?.isInvalidated).toBe(false);
  } finally {
    unregister();
    client.clear();
  }
});

test("creating a workspace refreshes the switcher and session without refreshing other details", async () => {
  const client = new QueryClient();
  const keys = [queryKeys.organizations, queryKeys.session];
  const unrelated = queryKeys.organizationDetail("other");
  for (const key of [...keys, unrelated]) client.setQueryData(key, {});

  await createOrganizationMutationOptions(client).onSuccess();

  for (const key of keys) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  expect(client.getQueryState(unrelated)?.isInvalidated).toBe(false);
  client.clear();
});

test("accepting an invitation refreshes membership and its detail without touching other invitations", async () => {
  const client = new QueryClient();
  const keys = [
    queryKeys.session,
    queryKeys.organizations,
    queryKeys.userInvitations,
    queryKeys.invitation("accepted"),
  ];
  const unrelated = queryKeys.invitation("other");
  for (const key of [...keys, unrelated]) client.setQueryData(key, {});

  await acceptInvitationMutationOptions(client, "accepted").onSuccess();

  for (const key of keys) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  expect(client.getQueryState(unrelated)?.isInvalidated).toBe(false);
  client.clear();
});

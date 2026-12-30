import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";

import { useBillingChange } from "./billing";
import { operatorQuery, organizationLookupQuery, organizationQuery } from "./queries";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, mock, spyOn, test } from "bun:test";

const identity = operatorQuery("alice");
const detail = organizationQuery("alice", "acme");
const page = organizationLookupQuery("alice", "ac", 25);
const other = organizationQuery("bob", "acme");
const input = { expectedUserId: "alice", organizationId: "acme", note: "Support", until: null };
const ok = <T,>(data: T) => Response.json({ success: true, data });
const snapshot = (complimentary: boolean, reason: string) => ({
  organization: { id: "acme", name: "Acme", slug: "acme" },
  billing: { complimentary },
  history: [{ reason }],
});

afterEach(() => {
  cleanup();
  mock.restore();
});

async function setup(complimentary = false, directoryOpen = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const calls: string[] = [];
  let current = snapshot(complimentary, "Initial");
  const server = {
    identity: () => ok({ user: { id: "alice" }, mfaVerified: true }),
    directory: () => ok({ organizations: [], total: 0 }),
    read: async () => ok(current),
    save: async () => {
      current = snapshot(!complimentary, "Support");
      return ok(current);
    },
  };
  const transport: { fetch(url: string, init?: RequestInit): Promise<Response> } = globalThis;
  spyOn(transport, "fetch").mockImplementation(async (url, init) => {
    const path = new URL(String(url), "https://admin.test").pathname.split("/").at(-1)!;
    calls.push(`${init?.method} ${path}`);
    if (path === "me") return server.identity();
    if (path === "acme") return server.read();
    if (path === "comp" || path === "uncomp") return server.save();
    if (path === "organizations") return server.directory();
    throw new Error(`Unexpected request: ${url}`);
  });
  const { result } = renderHook(
    () => ({
      access: useQuery(identity),
      detail: useQuery(detail),
      directory: useQuery({ ...page, enabled: directoryOpen }),
      mutation: useBillingChange(() => {}),
    }),
    {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  await waitFor(() => {
    expect(result.current.access.data?.mfaVerified).toBe(true);
    expect(result.current.detail.data?.billing.complimentary).toBe(complimentary);
  });
  calls.length = 0;
  const save = () =>
    result.current.mutation.mutateAsync({ ...input, action: complimentary ? "uncomp" : "comp" });
  return { client, calls, server, result, save };
}

for (const action of ["comp", "uncomp"]) {
  test(`${action} shows the committed billing and history with only an access recheck`, async () => {
    const { client, calls, result, save } = await setup(action === "uncomp");
    await client.query(page);
    await client.query(other);
    calls.length = 0;
    await act(async () => {
      await save();
    });
    await waitFor(() =>
      expect(result.current.detail.data).toMatchObject(snapshot(action === "comp", "Support")),
    );
    expect(calls.toSorted()).toEqual(["GET me", `POST ${action}`]);
    expect(client.getQueryState(page.queryKey)?.isInvalidated).toBe(true);
    expect(client.getQueryState(other.queryKey)?.isInvalidated).toBe(false);
  });
}

test("a mounted directory refreshes the current search page", async () => {
  const { server, result, save, calls } = await setup(false, true);
  server.directory = () => ok({ organizations: [{ id: "acme", name: "Acme" }], total: 26 });
  await act(async () => {
    await save();
  });
  await waitFor(() => expect(result.current.directory.data?.organizations[0]?.name).toBe("Acme"));
  expect(calls.filter((call) => call === "GET organizations")).toHaveLength(1);
});

test("a changed account cannot assume the previous operator's session", async () => {
  const { server, result, save } = await setup();
  server.identity = () => ok({ user: { id: "bob" }, mfaVerified: true });
  await act(async () => {
    await save();
  });
  await waitFor(() => expect(result.current.access.isError).toBe(true));
  expect(result.current.detail.data?.history[0]?.reason).toBe("Initial");
});

for (const pending of [true, false]) {
  test(`a ${pending ? "pending" : "completed"} refresh during a grant forces a fresh read`, async () => {
    const { client, server, result, save, calls } = await setup();
    const stale = Promise.withResolvers<Response>();
    server.save = async () => {
      if (pending) server.read = () => stale.promise;
      const refresh = result.current.detail.refetch();
      if (!pending) await refresh;
      server.read = async () => ok(snapshot(false, "Removed by another operator"));
      return ok(snapshot(true, "Support"));
    };
    await act(async () => {
      await save();
      stale.resolve(ok(snapshot(false, "Initial")));
    });
    await waitFor(() =>
      expect(result.current.detail.data?.history[0]?.reason).toBe("Removed by another operator"),
    );
    expect(calls.filter((call) => call === "GET acme")).toHaveLength(2);
    expect(client.isFetching()).toBe(0);
  });
}

const denied = () =>
  Response.json(
    { success: false, error: { code: "FORBIDDEN", message: "Access revoked" } },
    { status: 403 },
  );

for (const rejected of [true, false]) {
  test(`access loss ${rejected ? "at" : "after"} the write blocks publication`, async () => {
    const { server, result, save, calls } = await setup();
    server.identity = denied;
    if (rejected) server.save = async () => denied();
    await act(async () => {
      if (rejected)
        expect(await save().catch((error: Error) => error.message)).toBe("Access revoked");
      else await save();
    });
    await waitFor(() => expect(result.current.access.isError).toBe(true));
    expect(result.current.detail.data?.history[0]?.reason).toBe("Initial");
    expect(calls).toEqual(["POST comp", "GET me"]);
  });
}

test("a response after sign-out cannot recreate private data", async () => {
  const { server, client, save } = await setup();
  server.save = async () => {
    client.clear();
    return ok(snapshot(true, "Support"));
  };
  await act(async () => {
    await save();
  });
  expect(client.getQueryData(detail.queryKey)).toBeUndefined();
});

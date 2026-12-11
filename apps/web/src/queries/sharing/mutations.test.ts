import { QueryClient } from "@tanstack/react-query";

import { shareMessageMutationOptions } from "./mutations";
import { expect, test } from "bun:test";

const target = {
  organizationId: "workspace-a",
  conversationId: crypto.randomUUID(),
  body: "Shared text",
};

for (const current of [
  null,
  { user: { id: "bob" }, session: { activeOrganizationId: "workspace-a" } },
  { user: { id: "alice" }, session: { activeOrganizationId: "workspace-b" } },
]) {
  test(`blocks sending after the session changes to ${JSON.stringify(current)}`, async () => {
    const client = new QueryClient();
    let sent = false;
    const options = shareMessageMutationOptions(client, "alice", "draft", {
      drafts: {
        deliver: async (_id, _user, input, send) => ({
          ...input,
          ...(await send({ ...input, requestId: "stable-id" })),
        }),
      },
      session: async () => current,
      send: async () => {
        sent = true;
        return { id: "wrong" };
      },
    });
    const result = await client
      .getMutationCache()
      .build(client, options)
      .execute(target)
      .catch((error: Error) => error);
    expect(result).toMatchObject({ message: expect.stringContaining("changed") });
    expect(sent).toBe(false);
    client.clear();
  });
}

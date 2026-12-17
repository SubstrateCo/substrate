import { claimOne, host, registerDevice } from "../test-support/agent-work";
import { test } from "../test-support/fixtures";
import { createConnection, dispatch, headers, mutation, runningTurn } from "./managed-support";
import { recordingUpstream } from "./recording-upstream";
import { expect } from "@playwright/test";

test("a personal grant follows a moved agent without re-entry and the previous home loses access", async ({
  actors,
  workspace,
}) => {
  const [{ request, organizationId }] = await workspace(actors.owner);
  const upstream = await recordingUpstream();
  try {
    const secret = crypto.randomUUID();
    const connection = await createConnection(request, {
      tier: "personal",
      endpoint: upstream.endpoint,
      secret,
    });
    const { context, conversationId } = await runningTurn(request, organizationId);
    const assign = await mutation(request, connection.id, "assign", {
      agentId: context.agentId,
      enabled: true,
    });
    expect(assign.ok(), await assign.text()).toBe(true);
    const input = {
      connectionId: connection.id,
      tool: "read_record",
      arguments: { query: "home" },
    };
    const original = await dispatch(request, context, "call", input);
    expect(original.ok(), await original.text()).toBe(true);
    const installationId = crypto.randomUUID();
    await registerDevice(request, installationId);
    const moved = await request.post("/api/v1/agents/actors/home", {
      headers: { ...headers, "x-substrate-installation": installationId },
      data: { id: context.agentId },
    });
    expect(moved.ok(), await moved.text()).toBe(true);
    const before = upstream.requests.length;
    expect((await dispatch(request, context, "call", input)).ok()).toBe(false);
    expect(upstream.requests).toHaveLength(before);
    const sent = await request.post("/api/v1/messaging/messages", {
      headers,
      data: { organizationId, conversationId, body: "Read from this desktop." },
    });
    expect(sent.ok(), await sent.text()).toBe(true);
    const home = host(request, organizationId, installationId);
    const { turn } = await claimOne(home);
    expect((await home(`host/turns/${turn.id}/start`, { attempt: turn.attempt })).ok()).toBe(true);
    const response = await dispatch(
      request,
      { ...context, installationId, turnId: turn.id, attempt: turn.attempt },
      "call",
      input,
    );
    expect(response.ok(), await response.text()).toBe(true);
    expect(await response.text()).not.toContain(secret);
    expect(upstream.calls().map((call) => call.headers.authorization)).toEqual([
      `Bearer ${secret}`,
      `Bearer ${secret}`,
    ]);
  } finally {
    await upstream.close();
  }
});

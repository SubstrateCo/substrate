import { registerDevice } from "../test-support/agent-work";
import { test } from "../test-support/fixtures";
import { connections, createConnection, dispatch, mutation, runningTurn } from "./managed-support";
import { recordingUpstream } from "./recording-upstream";
import { expect } from "@playwright/test";

test("live gateway dispatch injects only the stored credential, rotates it and does no upstream work for summaries", async ({
  actors,
  workspace,
}) => {
  const [owner] = await workspace(actors.owner);
  const upstream = await recordingUpstream();
  try {
    const firstSecret = `first-${crypto.randomUUID()}`;
    const secondSecret = `second-${crypto.randomUUID()}`;
    const connection = await createConnection(owner.request, {
      tier: "workspace",
      endpoint: upstream.endpoint,
      secret: firstSecret,
      tools: ["read_record", "mutate_record"],
    });
    const { context } = await runningTurn(owner.request, owner.organizationId);
    expect(
      (
        await mutation(owner.request, connection.id, "assign", {
          agentId: context.agentId,
          enabled: true,
        })
      ).ok(),
    ).toBe(true);
    const summary = await dispatch(owner.request, context, "list");
    expect(summary.ok(), await summary.text()).toBe(true);
    expect(JSON.stringify((await summary.json()).data)).toContain(connection.id);
    expect(upstream.requests, "Summary work budget: zero upstream requests").toEqual([]);

    const selected = await dispatch(owner.request, context, "list", {
      connectionId: connection.id,
    });
    expect(selected.ok(), await selected.text()).toBe(true);
    const selectedBody = JSON.stringify((await selected.json()).data);
    expect(selectedBody).toContain("read_record");
    expect(selectedBody).not.toContain("hidden_read");
    expect(selectedBody).not.toContain("mutate_record");

    const described = await dispatch(owner.request, context, "describe", {
      connectionId: connection.id,
      tool: "read_record",
    });
    expect(described.ok(), await described.text()).toBe(true);
    expect(JSON.stringify((await described.json()).data)).toContain("query");

    const requestId = crypto.randomUUID();
    const input = {
      connectionId: connection.id,
      tool: "read_record",
      arguments: { query: "approved" },
      requestId,
    };
    const called = await dispatch(owner.request, context, "call", input);
    expect(called.ok(), await called.text()).toBe(true);
    const calledBody = JSON.stringify((await called.json()).data);
    expect(calledBody).toContain("approved");
    expect(calledBody).toContain("[redacted]");
    expect(calledBody).not.toContain(firstSecret);
    expect(upstream.calls()).toHaveLength(1);
    expect(upstream.calls()[0]?.headers.authorization).toBe(`Bearer ${firstSecret}`);
    expect(upstream.calls()[0]?.headers.cookie).toBeUndefined();

    const replay = await dispatch(owner.request, context, "call", input);
    expect(replay.status()).toBe(409);
    expect(upstream.calls(), "A repeated request must not dispatch again").toHaveLength(1);

    const rotated = await mutation(owner.request, connection.id, "rotate", {
      secret: secondSecret,
    });
    expect(rotated.ok(), await rotated.text()).toBe(true);
    const afterRotation = await dispatch(owner.request, context, "call", {
      ...input,
      requestId: crypto.randomUUID(),
    });
    expect(afterRotation.ok(), await afterRotation.text()).toBe(true);
    expect(upstream.calls()).toHaveLength(2);
    expect(upstream.calls()[1]?.headers.authorization).toBe(`Bearer ${secondSecret}`);
    const metadata = JSON.stringify(await connections(owner.request));
    expect(metadata).not.toContain(firstSecret);
    expect(metadata).not.toContain(secondSecret);
  } finally {
    await upstream.close();
  }
});

test("gateway rejects forged authority and stale leases before upstream I/O, and rechecks unassignment and turn completion", async ({
  actors,
  workspace,
  request: anonymous,
}) => {
  const [owner, member] = await workspace(actors.owner, actors.member);
  const upstream = await recordingUpstream();
  try {
    const connection = await createConnection(owner.request, { endpoint: upstream.endpoint });
    const { context, home } = await runningTurn(owner.request, owner.organizationId);
    const otherInstallation = crypto.randomUUID();
    await registerDevice(owner.request, otherInstallation);
    const input = {
      connectionId: connection.id,
      tool: "read_record",
      arguments: { query: "private" },
    };
    const denied = async (response: Awaited<ReturnType<typeof dispatch>>) => {
      expect([400, 401, 403, 404, 409]).toContain(response.status());
      expect(upstream.requests, "Admission denial work budget: zero upstream requests").toEqual([]);
    };
    await denied(await dispatch(owner.request, context, "call", input));
    await denied(await dispatch(anonymous, context, "call", input));
    await denied(await dispatch(member.request, context, "call", input));
    await denied(await dispatch(actors.outsider.request, context, "call", input));
    expect(
      (
        await mutation(owner.request, connection.id, "assign", {
          agentId: context.agentId,
          enabled: true,
        })
      ).ok(),
    ).toBe(true);
    await denied(
      await dispatch(owner.request, { ...context, attempt: context.attempt + 1 }, "call", input),
    );
    await denied(
      await dispatch(
        owner.request,
        { ...context, installationId: otherInstallation },
        "call",
        input,
      ),
    );
    await denied(
      await dispatch(owner.request, { ...context, agentId: crypto.randomUUID() }, "call", input),
    );
    await denied(await dispatch(owner.request, context, "call", { ...input, tool: "hidden_read" }));
    const hostileOrigin = await owner.request.post("/api/v1/mcp-gateway/call", {
      headers: {
        origin: "https://untrusted.example",
        "x-substrate-installation": context.installationId,
      },
      data: { ...context, ...input, requestId: crypto.randomUUID() },
    });
    await denied(hostileOrigin);
    const forgedEndpoint = await dispatch(owner.request, context, "call", {
      ...input,
      endpoint: "https://attacker.example/mcp",
      headers: { authorization: "Bearer chosen-by-caller" },
    });
    await denied(forgedEndpoint);

    const unassigned = await mutation(owner.request, connection.id, "assign", {
      agentId: context.agentId,
      enabled: false,
    });
    expect(unassigned.ok()).toBe(true);
    await denied(await dispatch(owner.request, context, "describe", input));
    expect(
      (
        await mutation(owner.request, connection.id, "assign", {
          agentId: context.agentId,
          enabled: true,
        })
      ).ok(),
    ).toBe(true);
    const finished = await home(`host/turns/${context.turnId}/finish`, {
      attempt: context.attempt,
      status: "completed",
      outcome: "silent",
    });
    expect(finished.ok(), await finished.text()).toBe(true);
    await denied(await dispatch(owner.request, context, "call", input));
    await denied(await dispatch(owner.request, context, "list"));
  } finally {
    await upstream.close();
  }
});

test("gateway never executes unapproved reads, remote writes or invalid arguments", async ({
  actors,
  workspace,
}) => {
  const [owner] = await workspace(actors.owner);
  const upstream = await recordingUpstream();
  try {
    const connection = await createConnection(owner.request, {
      endpoint: upstream.endpoint,
      tools: ["read_record", "mutate_record"],
    });
    const { context } = await runningTurn(owner.request, owner.organizationId);
    expect(
      (
        await mutation(owner.request, connection.id, "assign", {
          agentId: context.agentId,
          enabled: true,
        })
      ).ok(),
    ).toBe(true);
    for (const input of [
      { tool: "hidden_read", arguments: {} },
      { tool: "mutate_record", arguments: {} },
      { tool: "read_record", arguments: { query: 123 } },
      { tool: "read_record", arguments: { query: "ok", unexpected: true } },
    ]) {
      const response = await dispatch(owner.request, context, "call", {
        connectionId: connection.id,
        ...input,
      });
      expect(response.ok(), await response.text()).toBe(false);
      expect(upstream.calls(), "Rejected tools and arguments must never execute").toEqual([]);
    }
  } finally {
    await upstream.close();
  }
});

test("gateway withholds an in-flight private result when its assignment is revoked", async ({
  actors,
  workspace,
}) => {
  const [owner] = await workspace(actors.owner);
  let release: (() => void) | undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const upstream = await recordingUpstream({ beforeCall: () => held });
  try {
    const connection = await createConnection(owner.request, { endpoint: upstream.endpoint });
    const { context } = await runningTurn(owner.request, owner.organizationId);
    expect(
      (
        await mutation(owner.request, connection.id, "assign", {
          agentId: context.agentId,
          enabled: true,
        })
      ).ok(),
    ).toBe(true);
    const pending = dispatch(owner.request, context, "call", {
      connectionId: connection.id,
      tool: "read_record",
      arguments: { query: "late-private-result" },
    });
    await expect.poll(() => upstream.calls().length, { timeout: 5_000 }).toBe(1);
    const unassigned = await mutation(owner.request, connection.id, "assign", {
      agentId: context.agentId,
      enabled: false,
    });
    expect(unassigned.ok(), await unassigned.text()).toBe(true);
    release!();
    const result = await pending;
    expect(result.status()).toBe(404);
    expect(await result.text()).not.toContain("late-private-result");
    expect(upstream.calls()).toHaveLength(1);
  } finally {
    release?.();
    await upstream.close();
  }
});

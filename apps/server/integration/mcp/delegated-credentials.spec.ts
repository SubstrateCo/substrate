import { appOrigin } from "../test-support/environment";
import { test } from "../test-support/fixtures";
import { existingOAuthConnection } from "./existing-oauth";
import { dispatch, mutation, runningTurn } from "./managed-support";
import { recordingUpstream } from "./recording-upstream";
import { expect } from "@playwright/test";
import { createHash } from "node:crypto";

const base = "/api/v1/mcp-connections";
const headers = { origin: appOrigin };

test("one workspace client keeps employee grants separate across refresh, callback replay and disconnect", async ({
  actors,
  workspace,
  playwright,
}) => {
  // This covers two complete OAuth flows, including refresh and a second discovery for each user.
  test.slow();
  const [admin, employee] = await workspace(actors.owner, actors.member);
  const provider = await recordingUpstream({
    echoCredentialInDescription: true,
    token(body) {
      const code = body.get("code");
      const subject = code ?? body.get("refresh_token")?.split(":")[1];
      return {
        token_type: "Bearer",
        access_token: `${subject}-${code ? "initial" : "renewed"}`,
        refresh_token: `refresh:${subject}`,
        expires_in: code ? 1 : 3600,
        scope: "read",
      };
    },
  });
  const { tokenRequests: exchanges, origin: issuer } = provider;
  try {
    const connection = await existingOAuthConnection(admin.request, admin.organizationId, {
      name: "Delegated search",
      tier: "workspace",
      auth: "oauth",
      endpoint: provider.endpoint,
      tools: ["read_record"],
      secret: "confidential-registration",
      oauth: {
        clientId: "workspace-client",
        authorizationUrl: `${issuer}/authorize`,
        tokenUrl: `${issuer}/token`,
        scopes: ["read"],
      },
    });
    const catalog = await employee.request.get(base);
    const id = connection.id;
    expect((await catalog.json()).data.connections).toContainEqual(expect.objectContaining({ id }));
    const path = `${base}/${id}`;
    const probe = (actor: typeof admin) => actor.request.post(`${path}/probe`, { headers });

    for (const [actor, subject] of [
      [admin, "publisher"],
      [employee, "employee"],
    ] as const) {
      const start = await actor.request.post(`${path}/connect`, { headers });
      expect(start.ok(), await start.text()).toBe(true);
      const browser = await playwright.request.newContext();
      const ticket: string = (await start.json()).data.url;
      const redirect = await browser.get(ticket, { maxRedirects: 0 });
      expect(redirect.status()).toBe(302);
      expect((await browser.get(ticket, { maxRedirects: 0 })).status()).toBe(400);
      const auth = new URL(redirect.headers().location!);
      expect(auth.href).not.toContain("confidential-registration");
      const callback = new URL(auth.searchParams.get("redirect_uri")!);
      callback.searchParams.set("state", auth.searchParams.get("state")!);
      callback.searchParams.set("code", subject);
      const completed = await browser.get(callback.href);
      expect(completed.ok(), await completed.text()).toBe(true);
      const exchange = exchanges.at(-1)!;
      expect(exchange.get("client_secret")).toBe("confidential-registration");
      expect(createHash("sha256").update(exchange.get("code_verifier")!).digest("base64url")).toBe(
        auth.searchParams.get("code_challenge"),
      );
      expect((await browser.get(callback.href)).ok()).toBe(false);
      await browser.dispose();
      const { context } = await runningTurn(actor.request, actor.organizationId);
      const assigned = await mutation(actor.request, id, "assign", {
        agentId: context.agentId,
        enabled: true,
      });
      expect(assigned.ok(), await assigned.text()).toBe(true);
      const result = await dispatch(actor.request, context, "call", {
        connectionId: id,
        tool: "read_record",
        arguments: { query: "Account" },
      });
      expect(result.ok(), `${subject}: ${await result.text()}`).toBe(true);
      expect(provider.requests.at(-1)?.headers.authorization).toBe(`Bearer ${subject}-renewed`);
      if (actor === admin) expect((await probe(employee)).ok()).toBe(false);
    }
    expect(exchanges).toHaveLength(4);
    const employeeProbe = await probe(employee);
    expect((await employeeProbe.json()).data).toMatchObject({
      tools: ["read_record"],
      descriptions: { read_record: "Read one test record" },
    });
    expect(await employeeProbe.text()).not.toContain("hidden_read");
    const discovery = (await (await probe(admin)).json()).data;
    expect(discovery.descriptions.hidden_read).toBe("Signed in with [redacted]");
    expect(discovery.tools).not.toContain("mutate_record");
    const save = (tools: string[], confirmExpansion = false) =>
      admin.request.post(`${path}/tools`, {
        headers,
        data: { revision: discovery.revision, tools, confirmExpansion },
      });
    expect((await save(["mutate_record"], true)).status()).toBe(400);
    const expanded = ["read_record", "hidden_read"];
    expect((await save(expanded)).ok()).toBe(false);
    expect((await save(expanded, true)).ok()).toBe(true);
    expect((await save(["read_record"])).status()).toBe(409);
    expect((await (await probe(employee)).json()).data.tools).toContain("hidden_read");
    expect((await employee.request.post(`${path}/disconnect`, { headers })).ok()).toBe(true);
    expect((await probe(employee)).ok()).toBe(false);
    expect((await probe(admin)).ok()).toBe(true);
    expect(provider.requests.at(-1)?.headers.authorization).toBe("Bearer publisher-renewed");
    expect(exchanges).toHaveLength(4);
  } finally {
    await provider.close();
  }
});

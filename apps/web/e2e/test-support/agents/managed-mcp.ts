import type {
  CreateManagedConnection,
  ManagedConnection,
} from "@substrate/contracts/mcp-connections";
import type { ServiceResult } from "@substrate/contracts/result";

import type { Actor, Client } from "../fixtures";
import { visit } from "../fixtures";
import { expect } from "@playwright/test";

export async function managedConnections(actor: Actor) {
  const response = await actor.request.get("/api/v1/mcp-connections", {
    params: { organizationId: actor.organizationId },
  });
  expect(response.ok(), "Managed connection fixture lists the real backend").toBe(true);
  const result: ServiceResult<{ connections: ManagedConnection[]; canPublish: boolean }> =
    await response.json();
  if (!result.success) throw new Error(result.error.message);
  return result.data;
}

export async function createManagedConnection(
  actor: Actor,
  input: Partial<CreateManagedConnection> = {},
) {
  const connection: CreateManagedConnection = {
    name: `Remote ${crypto.randomUUID()}`,
    tier: "personal",
    endpoint: "https://mcp.example.test/mcp",
    auth: "bearer",
    secret: `key-${crypto.randomUUID()}`,
    tools: ["search"],
    ...input,
  };
  const response = await actor.request.post("/api/v1/mcp-connections", {
    data: connection,
  });
  expect(response.ok(), "Managed connection fixture saves to the real backend").toBe(true);
  const created = (await managedConnections(actor)).connections.find(
    (entry) => entry.name === connection.name,
  );
  if (!created) throw new Error("The saved managed connection is missing.");
  return created;
}

export async function visitManagedConnections(
  user: Client,
  agentId: string,
  tier: ManagedConnection["tier"] = "personal",
) {
  await visit(user, undefined, "/agents", { agentId, settings: "mcps" });
  await user.page
    .getByRole("tab", { name: tier === "workspace" ? "Workspace" : "Personal", exact: true })
    .click();
}

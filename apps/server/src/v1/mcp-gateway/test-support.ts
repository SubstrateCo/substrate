import { managedMcp } from "@substrate/database";
import type { Database } from "@substrate/database/trusted";

import type { DeviceScope, WorkspaceScope } from "../../shared/scope/types";
import { createManagedGatewayService } from "./service";
import { spyOn } from "bun:test";

export function gatewayFixture(connection: Awaited<ReturnType<typeof managedMcp.resolve>>) {
  // SAFETY: Repository methods are mocked here; no database client is accessed.
  const db = {} as Database;
  // SAFETY: Gateway dispatch reads only these scope fields; authorization is mocked below.
  const scope = {
    organizationId: "org",
    userId: "user",
    installationId: "installation",
  } as DeviceScope;
  // SAFETY: Management reads only these workspace fields; resolution is mocked below.
  const workspace = {
    organizationId: "org",
    userId: "user",
    session: { session: { id: "session" } },
  } as WorkspaceScope;
  const authorize = spyOn(managedMcp, "authorize").mockImplementation(async () => ({
    ...connection,
  }));
  const resolve = spyOn(managedMcp, "resolve").mockImplementation(async () => ({ ...connection }));
  spyOn(managedMcp, "resolveCredential").mockImplementation(async () => ({ ...connection }));
  spyOn(managedMcp, "toolSelection").mockResolvedValue({ connection, hasAssignedAgents: true });
  const reserve = spyOn(managedMcp, "reserve").mockResolvedValue(undefined);
  const settle = spyOn(managedMcp, "settle").mockResolvedValue(undefined);
  return {
    db,
    scope,
    workspace,
    authorize,
    resolve,
    reserve,
    settle,
    gateway: createManagedGatewayService({ db, publish: async (committed) => committed.result }),
    input: {
      organizationId: "org",
      installationId: "installation",
      agentId: "agent",
      turnId: "turn",
      attempt: 1,
      connectionId: connection.id,
      requestId: "request",
    },
  };
}

import { readResult } from "@substrate/contracts/http-result";
import type {
  CreateManagedConnection,
  UpdateManagedConnectionTools,
} from "@substrate/contracts/mcp-connections";
import type { GoogleConsent } from "@substrate/contracts/mcp-connections/google";

import { api } from "@/api/client";

const connections = api["mcp-connections"];

export const listManagedMcp = (organizationId: string, signal?: AbortSignal) =>
  readResult(connections.$get({ query: { organizationId } }, { init: { signal } }));

export const createManagedMcp = (organizationId: string, input: CreateManagedConnection) =>
  readResult(connections.$post({ query: { organizationId }, json: { ...input, tools: [] } }));

export function managedMcpConnection(connectionId: string) {
  const connection = connections[":connectionId"];
  const param = { connectionId };
  return {
    remove: () => readResult(connection.remove.$post({ param })),
    disconnect: () => readResult(connection.disconnect.$post({ param })),
    connect: () => readResult(connection.connect.$post({ param })),
    google: (json: GoogleConsent) => readResult(connection.google.$post({ param, json })),
    probe: () => readResult(connection.probe.$post({ param })),
    tools: (input: UpdateManagedConnectionTools) =>
      readResult(connection.tools.$post({ param, json: input })),
    rotate: (secret: string) => readResult(connection.rotate.$post({ param, json: { secret } })),
    assign: (agentId: string, enabled: boolean) =>
      readResult(connection.assign.$post({ param, json: { agentId, enabled } })),
  };
}

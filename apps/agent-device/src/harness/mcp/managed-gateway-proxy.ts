import {
  managedGatewayRequest,
  type ManagedGatewayPort,
} from "@substrate/contracts/agent-tools/gateway";
import { apiProtocol, apiProtocolHeader } from "@substrate/contracts/compatibility";

import { z } from "zod";

const resultSchema = z.discriminatedUnion("success", [
  z.object({ success: z.literal(true), data: z.object({ result: z.json() }) }),
  z.object({
    success: z.literal(false),
    error: z.object({ code: z.string(), message: z.string() }),
  }),
]);

/** Main alone supplies the installation and authenticated transport. Never follow redirects. */
export function createManagedGatewayProxy(options: {
  backend: string;
  installationId: string;
  isActive(): boolean;
  confirmAccount?(): Promise<void>;
  fetchAPI(url: string, init: RequestInit): Promise<Response>;
}): ManagedGatewayPort {
  return async (raw) => {
    const request = managedGatewayRequest.parse(raw);
    if (!options.isActive()) throw new Error("Managed gateway connection closed.");
    const { operation, organizationId, turn, ...input } = request;
    const uncertain = "The remote call may have completed. Verify with the owner. Do not retry.";
    const response = await options
      .fetchAPI(new URL(`/api/v1/mcp-gateway/${operation}`, options.backend).href, {
        method: "POST",
        redirect: "error",
        headers: { "content-type": "application/json", [apiProtocolHeader]: String(apiProtocol) },
        body: JSON.stringify({
          ...input,
          ...turn,
          organizationId,
          installationId: options.installationId,
        }),
      })
      .catch(() => {
        throw new Error(operation === "call" ? uncertain : "Managed gateway unavailable.");
      });
    // An account switch or home change must not deliver a late private result.
    if (!options.isActive()) throw new Error("Managed gateway connection closed.");
    const parsed = resultSchema.safeParse(await response.json().catch(() => undefined));
    if (!parsed.success)
      throw new Error(
        operation === "call" ? uncertain : "Managed gateway returned an invalid result.",
      );
    await options.confirmAccount?.();
    if (!options.isActive()) throw new Error("Managed gateway connection closed.");
    if (!parsed.data.success) return parsed.data;
    if (!response.ok)
      throw new Error(`Managed gateway refused the operation (HTTP ${response.status}).`);
    return { success: true, data: { result: parsed.data.data.result } };
  };
}

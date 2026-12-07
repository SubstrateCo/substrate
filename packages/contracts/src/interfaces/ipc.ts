import type { BridgeAPI } from "../desktop/ipc.ts";
import { interfaceHost, interfaceLimits } from "./definition.ts";
import { interfaceFetchRequest, interfaceFetchResponse } from "./runtime.ts";
import { z } from "zod";

/**
 * Web requests from interface scripts. The desktop main process makes them so that the
 * renderer's CORS rules do not apply, and checks the host list and address again itself.
 */
export const channel = "substrate:interfaces";
export const methods = {
  fetch: {
    input: z.strictObject({
      hosts: z.array(interfaceHost).max(interfaceLimits.hosts),
      request: interfaceFetchRequest,
    }),
    output: interfaceFetchResponse,
  },
};
export type InterfacesAPI = BridgeAPI<typeof methods>;

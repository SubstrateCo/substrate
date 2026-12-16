import type { BridgeAPI } from "../desktop/ipc.ts";
import { MAX_FILE_BYTES } from "../files/input.ts";
import { interfaceHost, interfaceLimits } from "./definition.ts";
import { interfaceFetchRequest, interfaceFetchResponse } from "./runtime.ts";
import { z } from "zod";

/**
 * Web requests from interface scripts and images. The desktop main process makes them so that the
 * renderer's CORS rules do not apply, and checks the host list and address again itself.
 */
export const channel = "substrate:interfaces";
export const methods = {
  image: {
    input: z.strictObject({
      hosts: z.array(interfaceHost).max(interfaceLimits.hosts),
      url: interfaceFetchRequest.shape.url,
    }),
    output: z.strictObject({
      base64: z.string().max(Math.ceil(MAX_FILE_BYTES / 3) * 4),
      contentType: z.enum(["image/png", "image/jpeg", "image/gif", "image/webp"]),
    }),
  },
  fetch: {
    input: z.strictObject({
      hosts: z.array(interfaceHost).max(interfaceLimits.hosts),
      request: interfaceFetchRequest,
    }),
    output: interfaceFetchResponse,
  },
};
export type InterfacesAPI = BridgeAPI<typeof methods>;

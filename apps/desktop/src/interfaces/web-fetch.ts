import {
  hostAllowed,
  interfaceRunLimits,
  type InterfaceFetchRequest,
  type InterfaceFetchResponse,
} from "@substrate/contracts/interfaces/runtime";

import { publicRequestBytes } from "../transport/public-web-fetch.ts";

/** Main-process HTTPS fetch restricted to the interface's public network hosts. */
export function interfaceWebFetch(
  hosts: readonly string[],
  input: InterfaceFetchRequest,
): Promise<InterfaceFetchResponse> {
  return interfaceRequestBytes(hosts, input, interfaceRunLimits.fetchBytes).then((response) => ({
    ...response,
    body: response.body.toString("utf8"),
  }));
}

/** Shared bounded transport for script text and image bytes; never follows redirects. */
export function interfaceRequestBytes(
  hosts: readonly string[],
  input: InterfaceFetchRequest,
  byteLimit: number,
): Promise<Omit<InterfaceFetchResponse, "body"> & { body: Buffer }> {
  const url = new URL(input.url);
  if (url.protocol !== "https:" || !hostAllowed(hosts, url.hostname))
    return Promise.reject(new Error(`${url.hostname} is not in this interface's network hosts.`));
  return publicRequestBytes(input, byteLimit, interfaceRunLimits.fetchTimeoutMs);
}

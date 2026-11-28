import type { JsonValue } from "@substrate/contracts/harness-runtime";
import {
  hostAllowed,
  interfaceFetchInit,
  interfaceFetchRequest,
  interfaceRunLimits,
  type InterfaceFetchRequest,
  type InterfaceFetchResponse,
} from "@substrate/contracts/interfaces/runtime";

import { interfacesBridge } from "@/lib/desktop/bridges";

const usage =
  "http.fetch takes an https URL and optional { method, headers, body } with a text body.";

async function readLimited(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (let read = await reader.read(); !read.done; read = await reader.read()) {
    size += read.value.byteLength;
    if (size > interfaceRunLimits.fetchBytes) {
      await reader.cancel();
      throw new Error(
        `The response is larger than ${interfaceRunLimits.fetchBytes / 1_000_000} MB.`,
      );
    }
    chunks.push(read.value);
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(body);
}

async function browserFetch(request: InterfaceFetchRequest): Promise<InterfaceFetchResponse> {
  const response = await fetch(request.url, {
    method: request.method,
    headers: request.headers,
    body: request.body,
    credentials: "omit",
    redirect: "manual",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(interfaceRunLimits.fetchTimeoutMs),
  });
  return {
    status: response.status,
    ok: response.ok,
    headers: Object.fromEntries(response.headers.entries()),
    body: await readLimited(response),
  };
}

/**
 * A web request from an interface script. Only hosts that the interface lists are reachable. On
 * desktop, the main process makes the request, so browser CORS rules do not apply and private
 * network addresses stay unreachable.
 */
export async function interfaceFetch(
  hosts: readonly string[],
  url: JsonValue,
  init: JsonValue,
): Promise<InterfaceFetchResponse> {
  const options = interfaceFetchInit.safeParse(init ?? {});
  if (!options.success) throw new Error(usage);
  const parsed = interfaceFetchRequest.safeParse({ ...options.data, url });
  if (!parsed.success) throw new Error(usage);
  const request = parsed.data;
  const { hostname } = new URL(request.url);
  if (!hostAllowed(hosts, hostname))
    throw new Error(`${hostname} is not in this interface's network hosts.`);
  const bridge = interfacesBridge();
  if (bridge) return bridge.fetch({ hosts: [...hosts], request });
  return browserFetch(request);
}

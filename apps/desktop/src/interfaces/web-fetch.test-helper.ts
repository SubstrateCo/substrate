import { interfaceRunLimits } from "@substrate/contracts/interfaces/runtime";

import dns, { type LookupAddress, type LookupAllOptions } from "node:dns";
import { EventEmitter } from "node:events";
import https, { type RequestOptions } from "node:https";

const scenario = process.argv[2];
const requests: string[] = [];
let dnsLookups = 0;
let allAnswersRequested = false;
let connections = 0;
let destroyed = false;
let timeout: number | undefined;
const publicAddress = { address: "93.184.215.14", family: 4 };
const privateAddress = { address: "127.0.0.1", family: 4 };

const dnsMock = {
  lookup(
    _hostname: string,
    options: LookupAllOptions,
    callback: (error: Error | null, addresses: LookupAddress[]) => void,
  ) {
    dnsLookups++;
    allAnswersRequested = options.all;
    if (scenario === "dns-error") {
      callback(new Error("DNS unavailable."), []);
      return;
    }
    let addresses = [publicAddress];
    if (scenario === "empty-dns") addresses = [];
    else if (scenario === "mixed-public-first") addresses = [publicAddress, privateAddress];
    else if (scenario === "mixed-private-first") addresses = [privateAddress, publicAddress];
    callback(null, addresses);
  },
};
Object.assign(dns, dnsMock);

const httpsMock = {
  request(
    url: URL,
    options: RequestOptions,
    respond: (
      response: EventEmitter & { statusCode: number; headers: Record<string, string> },
    ) => void,
  ) {
    requests.push(url.href);
    timeout = options.timeout;
    const outgoing = Object.assign(new EventEmitter(), {
      destroy(error: Error) {
        destroyed = true;
        outgoing.emit("error", error);
      },
      write(_body: string) {},
      end() {
        if (!options.lookup) throw new Error("Missing public-address lookup.");
        options.lookup(url.hostname, { all: false }, (error) => {
          if (error) {
            outgoing.emit("error", error);
            return;
          }
          connections++;
          const headers: Record<string, string> = {};
          if (scenario === "private-redirect") headers.location = "https://127.0.0.1/private";
          const response = Object.assign(new EventEmitter(), {
            statusCode: scenario === "private-redirect" ? 302 : 200,
            headers,
          });
          respond(response);
          if (scenario === "timeout") {
            outgoing.emit("timeout");
            return;
          }
          if (scenario === "stream-error") {
            response.emit("data", Buffer.from("partial body"));
            response.emit("error", new Error("Response stream failed."));
            return;
          }
          if (scenario === "exact-limit" || scenario === "excess-limit") {
            const bytes = Buffer.from("é".repeat(interfaceRunLimits.fetchBytes / 2));
            const middle = bytes.byteLength / 2;
            response.emit("data", bytes.subarray(0, middle));
            response.emit("data", bytes.subarray(middle));
            if (scenario === "excess-limit") response.emit("data", Buffer.from("x"));
          } else response.emit("data", Buffer.from("Moved"));
          if (!destroyed) response.emit("end");
        });
      },
    });
    return outgoing;
  },
};
Object.assign(https, httpsMock);
const target = new URL("./web-fetch.ts", import.meta.url);
const { interfaceWebFetch }: typeof import("./web-fetch.ts") = await import(target.href);
const result = await interfaceWebFetch(["public.example.test"], {
  url: "https://public.example.test/data",
  method: "GET",
  headers: {},
}).then(
  (response) => ({
    status: response.status,
    ok: response.ok,
    headers: response.headers,
    bodyBytes: Buffer.byteLength(response.body),
    bodyCharacters: response.body.length,
    body: scenario === "private-redirect" ? response.body : undefined,
  }),
  (error: Error) => ({ error: error.message }),
);
console.log(
  JSON.stringify({
    requests,
    dnsLookups,
    allAnswersRequested,
    connections,
    destroyed,
    timeout,
    ...result,
  }),
);

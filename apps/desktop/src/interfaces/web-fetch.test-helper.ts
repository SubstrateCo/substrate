import { MAX_FILE_BYTES } from "@substrate/contracts/files/input";
import { interfaceRunLimits } from "@substrate/contracts/interfaces/runtime";

import dns, { type LookupAddress, type LookupAllOptions } from "node:dns";
import { EventEmitter } from "node:events";
import https, { type RequestOptions } from "node:https";

const scenario = process.argv[2];
const image = process.argv[3] === "image";
const icon = process.argv[3] === "icon";
let byteLimit: number = interfaceRunLimits.fetchBytes;
if (image) byteLimit = MAX_FILE_BYTES;
if (icon) byteLimit = 100_000;
const requests: string[] = [];
let dnsLookups = 0;
let allAnswersRequested = false;
let connections = 0;
let destroyed = false;
let timeout: number | undefined;
let sentHeaders: RequestOptions["headers"];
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
    sentHeaders = options.headers;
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
          const headers: Record<string, string> =
            image || icon
              ? { "content-type": scenario === "wrong-type" ? "text/html" : "image/png" }
              : {};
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
            const bytes = Buffer.from("é".repeat(byteLimit / 2));
            const middle = bytes.byteLength / 2;
            response.emit("data", bytes.subarray(0, middle));
            response.emit("data", bytes.subarray(middle));
            if (scenario === "excess-limit") response.emit("data", Buffer.from("x"));
          } else
            response.emit("data", image ? Buffer.from([0, 255, 128, 1]) : Buffer.from("Moved"));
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
const { interfaceImageFetch } = await import("./image-fetch.ts");
const { iconDataUri } = await import("../mcp/server-icon.ts");
async function runScenario() {
  if (icon) {
    const uri = await iconDataUri({ src: "https://public.example.test/data" });
    return {
      uri: scenario === "binary" ? uri : undefined,
      bodyBytes: uri ? Buffer.from(uri.split(",")[1]!, "base64").byteLength : undefined,
    };
  }
  return (
    image
      ? interfaceImageFetch(["public.example.test"], "https://public.example.test/data")
      : interfaceWebFetch(["public.example.test"], {
          url: "https://public.example.test/data",
          method: "GET",
          headers: {},
        })
  ).then(
    (response) =>
      "base64" in response
        ? {
            base64: scenario === "binary" ? response.base64 : undefined,
            bodyBytes: Buffer.from(response.base64, "base64").byteLength,
            contentType: response.contentType,
          }
        : {
            status: response.status,
            ok: response.ok,
            headers: response.headers,
            bodyBytes: Buffer.byteLength(response.body),
            bodyCharacters: response.body.length,
            body: scenario === "private-redirect" ? response.body : undefined,
          },
    (error: Error) => ({ error: error.message }),
  );
}
const result = await runScenario();
console.log(
  JSON.stringify({
    requests,
    dnsLookups,
    allAnswersRequested,
    connections,
    destroyed,
    timeout,
    sentHeaders,
    ...result,
  }),
);

import { pinnedRequestOptions, type PublicTarget } from "./public-url";
import * as http from "node:http";
import * as https from "node:https";

export type PageReply = { status: number; location?: string; html?: string; json?: unknown };

/** Connect to the checked address; keep the original host for HTTP and TLS verification. */
export function requestPage(
  target: PublicTarget,
  signal: AbortSignal,
  xCard = false,
): Promise<PageReply> {
  const limit = 256 * 1024;
  return new Promise((resolve, reject) => {
    const request = target.url.protocol === "https:" ? https.request : http.request;
    const outgoing = request(
      target.url,
      {
        method: "GET",
        ...pinnedRequestOptions(target, signal),
        headers: {
          accept: "text/html, application/xhtml+xml, application/json",
          "accept-encoding": "identity",
          "user-agent": xCard ? "Twitterbot/1.0" : "Substrate-LinkPreview/1.0",
          range: `bytes=0-${limit - 1}`,
        },
      },
      (response) => {
        const status = response.statusCode ?? 0;
        const location = response.headers.location;
        const successful = status >= 200 && status < 300;
        const html = /^(?:text\/html|application\/xhtml\+xml)(?:;|$)/i.test(
          response.headers["content-type"] ?? "",
        );
        const json = /^application\/json(?:;|$)/i.test(response.headers["content-type"] ?? "");
        const uncompressed = ["", "identity"].includes(response.headers["content-encoding"] ?? "");
        if (!successful || (!html && !json) || !uncompressed) {
          resolve({ status, location });
          response.destroy();
          return;
        }
        const chunks: Buffer[] = [];
        let length = 0;
        const finish = () => {
          if (
            json &&
            status === 206 &&
            response.headers["content-range"] !== `bytes 0-${length - 1}/${length}`
          ) {
            resolve({ status });
            return;
          }
          const body = Buffer.concat(chunks, length).toString("utf8");
          if (html) resolve({ status, html: body });
          else {
            try {
              resolve({ status, json: JSON.parse(body) });
            } catch {
              resolve({ status });
            }
          }
        };
        response.on("data", (chunk: Buffer) => {
          if (json && length + chunk.length > limit) {
            response.off("end", finish);
            resolve({ status });
            response.destroy();
            return;
          }
          const part = chunk.subarray(0, limit - length);
          chunks.push(part);
          length += part.length;
          if (html && length >= limit) {
            response.off("end", finish);
            finish();
            response.destroy();
          }
        });
        response.on("end", finish);
        response.on("error", reject);
      },
    );
    outgoing.on("error", reject);
    outgoing.end();
  });
}

import type { Request, Response, TestInfo } from "@playwright/test";
import { writeFile } from "node:fs/promises";

type Timing = Omit<ReturnType<Request["timing"]>, "startTime">;

interface CapturedRequest {
  method: string;
  path: string;
  resourceType: string;
  startMs: number;
  durationMs: number;
  outcome: "pending" | "finished" | "failed";
  status: number | null;
  timing: Timing | null;
  serverDurationMs: number | null;
  dbDurationMs: number | null;
  dbStatements: number | null;
}

export interface NetworkCaptureData {
  name: string;
  durationMs: number;
  markers: { name: string; atMs: number }[];
  requests: CapturedRequest[];
}

type NetworkRequest = Pick<Request, "url" | "method" | "resourceType" | "timing"> & {
  response: () => Promise<Pick<Response, "status" | "headerValue"> | null>;
};
type RequestEvent = "request" | "requestfinished" | "requestfailed";
interface RequestEvents {
  on(event: RequestEvent, listener: (request: NetworkRequest) => void): void;
  off(event: RequestEvent, listener: (request: NetworkRequest) => void): void;
}
type CaptureTarget =
  | { page: RequestEvents; context?: never }
  | { context: RequestEvents; page?: never };
type AttachmentInfo = Pick<TestInfo, "attach" | "outputPath">;

function safePath(raw: string) {
  const url = new URL(raw);
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  return url.pathname
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ":id")
    .split("/")
    .map((segment) => (segment.length > 64 || /@|%40/i.test(segment) ? ":redacted" : segment))
    .join("/");
}

function numericHeader(value: string | null) {
  if (value === null || value.trim() === "") return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function renderNetworkWaterfall(data: NetworkCaptureData) {
  const duration = Math.max(1, data.durationMs);
  const rows = data.requests
    .map((request) => {
      const left = (request.startMs / duration) * 100;
      const width = (request.durationMs / duration) * 100;
      const timing = request.timing;
      const phases = timing
        ? ([
            ["DNS", timing.domainLookupStart, timing.domainLookupEnd],
            ["Connect", timing.connectStart, timing.connectEnd],
            ["TLS", timing.secureConnectionStart, timing.connectEnd],
            ["TTFB", timing.requestStart, timing.responseStart],
            ["Download", timing.responseStart, timing.responseEnd],
          ] satisfies [string, number, number][])
        : [];
      const phasesText = timing
        ? phases
            .flatMap(([name, start, end]) =>
              start >= 0 && end >= start ? [`${name}: ${(end - start).toFixed(1)} ms`] : [],
            )
            .join(" · ")
        : "Timing unavailable";
      const server = [
        request.serverDurationMs === null ? null : `Server: ${request.serverDurationMs} ms`,
        request.dbDurationMs === null ? null : `DB: ${request.dbDurationMs} ms`,
        request.dbStatements === null ? null : `${request.dbStatements} statements`,
      ]
        .filter((value) => value !== null)
        .join(" · ");
      return `<tr><td><code>${escapeHtml(`${request.method} ${request.path}`)}</code><small>${escapeHtml(request.resourceType)}</small></td>
<td>${request.status ?? "—"}<small>${request.outcome}</small></td>
<td class="track"><div class="bar ${request.outcome}" style="left:${left}%;width:${width}%"></div></td>
<td>${request.durationMs.toFixed(1)} ms<small>${escapeHtml(phasesText)}</small><small>${escapeHtml(server)}</small></td></tr>`;
    })
    .join("\n");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${escapeHtml(data.name)} — request waterfall</title>
<style>
:root{color-scheme:light dark;font-family:system-ui,sans-serif}body{margin:24px;max-width:1600px}
h1{font-size:24px}p,small{opacity:.75}small{display:block;margin-top:4px;font-size:12px}
.scroll{overflow-x:auto}table{width:100%;min-width:800px;border-collapse:collapse;font-size:14px}
th,td{text-align:left;padding:12px 8px;border-bottom:1px solid #8884}code{overflow-wrap:anywhere}
.track{position:relative;min-width:260px;background:repeating-linear-gradient(90deg,transparent 0,transparent calc(25% - 1px),#8883 25%)}
.bar{position:absolute;top:40%;height:12px;min-width:2px;background:#3b82f6;border-radius:3px}
.failed{background:#ef4444}.pending{background:#eab308}
</style></head><body><h1>${escapeHtml(data.name)}</h1>
<p>${data.requests.length} requests · ${data.durationMs.toFixed(1)} ms capture · blue: finished · red: failed · yellow: pending</p>
<p>Query strings, fragments, credentials, headers and bodies are omitted. Paths can still contain private data.
Unavailable timing phases are omitted; TLS is part of connection time. Long-lived requests stay pending.</p>
<ul>${data.markers.map((marker) => `<li>${marker.atMs.toFixed(1)} ms — ${escapeHtml(marker.name)}</li>`).join("")}</ul>
<div class="scroll"><table><thead><tr><th>Request</th><th>Status</th><th>Timeline: 0–${data.durationMs.toFixed(1)} ms</th><th>Timing</th></tr></thead><tbody>${rows}</tbody></table></div>
</body></html>`;
}

export function createNetworkCapture(info: AttachmentInfo) {
  const captures: NetworkCapture[] = [];
  return {
    async start(target: CaptureTarget) {
      const capture = new NetworkCapture(target.page ?? target.context, info, captures.length + 1);
      captures.push(capture);
      return capture;
    },
    async finish() {
      await Promise.all(captures.map((capture) => capture.save()));
    },
  };
}

class NetworkCapture {
  private readonly started = performance.now();
  private readonly startedEpoch = Date.now();
  private readonly requests = new Map<NetworkRequest, CapturedRequest>();
  private readonly markers: NetworkCaptureData["markers"] = [];
  private readonly updates = new Set<Promise<void>>();
  private saved: Promise<NetworkCaptureData> | undefined;

  constructor(
    private readonly target: RequestEvents,
    private readonly info: AttachmentInfo,
    private readonly index: number,
  ) {
    target.on("request", this.onRequest);
    target.on("requestfinished", this.onFinished);
    target.on("requestfailed", this.onFailed);
  }

  mark(name: string) {
    if (this.saved) throw new Error("Capture has stopped. Start another network capture.");
    this.markers.push({ name, atMs: performance.now() - this.started });
  }

  save({ name = `network-${this.index}` } = {}) {
    this.saved ??= this.stop(name);
    return this.saved;
  }

  private readonly onRequest = (request: NetworkRequest) => {
    const path = safePath(request.url());
    if (path === null) return;
    this.requests.set(request, {
      method: request.method(),
      path,
      resourceType: request.resourceType(),
      startMs: performance.now() - this.started,
      durationMs: 0,
      outcome: "pending",
      status: null,
      timing: null,
      serverDurationMs: null,
      dbDurationMs: null,
      dbStatements: null,
    });
  };

  private update(request: NetworkRequest, failed: boolean) {
    const entry = this.requests.get(request);
    if (!entry) return;
    entry.durationMs = performance.now() - this.started - entry.startMs;
    entry.outcome = failed ? "failed" : "finished";
    const { startTime, ...timing } = request.timing();
    if (startTime > 0) entry.startMs = Math.max(0, startTime - this.startedEpoch);
    entry.timing = timing;
    if (timing.responseEnd >= 0) entry.durationMs = timing.responseEnd;
    const update = (async () => {
      try {
        const response = await request.response();
        if (!response) return;
        entry.status = response.status();
        const [server, db, statements] = await Promise.all([
          response.headerValue("x-substrate-server-duration-ms"),
          response.headerValue("x-substrate-db-duration-ms"),
          response.headerValue("x-substrate-db-statements"),
        ]);
        entry.serverDurationMs = numericHeader(server);
        entry.dbDurationMs = numericHeader(db);
        entry.dbStatements = numericHeader(statements);
      } catch {
        // A closed page can make response metadata unavailable.
      }
    })();
    this.updates.add(update);
    void update.finally(() => this.updates.delete(update));
  }

  private readonly onFinished = (request: NetworkRequest) => this.update(request, false);
  private readonly onFailed = (request: NetworkRequest) => this.update(request, true);

  private async stop(name: string): Promise<NetworkCaptureData> {
    const durationMs = performance.now() - this.started;
    this.target.off("request", this.onRequest);
    this.target.off("requestfinished", this.onFinished);
    this.target.off("requestfailed", this.onFailed);
    await Promise.all(this.updates);
    const requests = [...this.requests.values()];
    for (const request of requests) {
      if (request.outcome === "pending") request.durationMs = durationMs - request.startMs;
    }
    const data = { name, durationMs, markers: this.markers, requests };
    const stem = `network-${this.index}-${name.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 80)}`;
    await Promise.all(
      [
        ["json", "application/json", JSON.stringify(data, null, 2)],
        ["html", "text/html", renderNetworkWaterfall(data)],
      ].map(async ([extension, contentType, body]) => {
        const path = this.info.outputPath(`${stem}.${extension}`);
        await writeFile(path, body!);
        await this.info.attach(`${stem}.${extension}`, { path, contentType });
      }),
    );
    return data;
  }
}

import type { Client } from "../fixtures";
import { expect, test, type Request } from "@playwright/test";

const id = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

interface RequestMeasurement {
  path: string;
  outcome: "pending" | "finished" | "failed";
  status: number | null;
  failure: string | null;
  measurementError: string | null;
  requestHeadersBytes: number | null;
  requestBodyBytes: number | null;
  responseHeadersBytes: number | null;
  responseBodyBytes: number | null;
  dbStatements: number | null;
  dbDurationMs: number | null;
  serverDurationMs: number | null;
}

const metrics = [
  "requestHeadersBytes",
  "requestBodyBytes",
  "responseHeadersBytes",
  "responseBodyBytes",
  "dbStatements",
  "dbDurationMs",
  "serverDurationMs",
] as const;

function headerNumber(headers: Record<string, string | undefined>, name: string) {
  const value = headers[name];
  if (value === undefined || value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

export function requestsOf({ page }: Client) {
  const sent: RequestMeasurement[] = [];
  const pending = new Map<Request, RequestMeasurement>();
  let last = Date.now();
  let phaseNumber = 0;

  page.on("request", (request) => {
    const url = new URL(request.url());
    if (!url.pathname.startsWith("/api/")) return;
    const search = url.searchParams.has("afterMessageId") ? "?afterMessageId" : "";
    const archived = url.searchParams.get("archived") === "archived" ? "?archived" : "";
    const fields =
      url.pathname === "/api/v1/objects/field-availability"
        ? `?objectKey=${url.searchParams.get("objectKey")}${url.searchParams.has("projectEntityId") ? "&projectEntityId=:id" : ""}`
        : "";
    const measurement: RequestMeasurement = {
      path: `${request.method()} ${url.pathname.replace(id, ":id")}${search}${archived}${fields}`,
      outcome: "pending",
      status: null,
      failure: null,
      measurementError: null,
      requestHeadersBytes: null,
      requestBodyBytes: null,
      responseHeadersBytes: null,
      responseBodyBytes: null,
      dbStatements: null,
      dbDurationMs: null,
      serverDurationMs: null,
    };
    sent.push(measurement);
    pending.set(request, measurement);
    last = Date.now();
  });

  async function complete(request: Request, failed: boolean) {
    const measurement = pending.get(request);
    if (!measurement) return;
    measurement.outcome = failed ? "failed" : "finished";
    try {
      measurement.failure = request.failure()?.errorText ?? null;
      const response = await request.response();
      measurement.status = response?.status() ?? null;
      if (response) {
        const headers = await response.allHeaders();
        measurement.dbStatements = headerNumber(headers, "x-substrate-db-statements");
        measurement.dbDurationMs = headerNumber(headers, "x-substrate-db-duration-ms");
        measurement.serverDurationMs = headerNumber(headers, "x-substrate-server-duration-ms");
      }
      // sizes() is only complete after requestfinished, not when response headers arrive.
      if (!failed) {
        const sizes = await request.sizes();
        measurement.requestHeadersBytes = sizes.requestHeadersSize;
        measurement.requestBodyBytes = sizes.requestBodySize;
        measurement.responseHeadersBytes = sizes.responseHeadersSize;
        measurement.responseBodyBytes = sizes.responseBodySize;
      }
    } catch (error) {
      measurement.measurementError = error instanceof Error ? error.message : String(error);
    } finally {
      pending.delete(request);
      last = Date.now();
    }
  }

  page.on("requestfinished", (request) => {
    void complete(request, false);
  });
  page.on("requestfailed", (request) => {
    void complete(request, true);
  });

  return {
    async take(phase = `phase-${phaseNumber + 1}`) {
      phaseNumber++;
      let requests: RequestMeasurement[] = [];
      try {
        await expect
          .poll(() => pending.size === 0 && Date.now() - last >= 400, {
            message: "The window stops sending requests",
            intervals: [100],
          })
          .toBe(true);
      } finally {
        requests = sent.splice(0);
        const totals = Object.fromEntries(
          metrics.map((metric) => {
            const values = requests.flatMap((request) =>
              request[metric] === null ? [] : [request[metric]],
            );
            const observedTotal = values.reduce((sum, value) => sum + value, 0);
            const missingRequests = requests.length - values.length;
            return [
              metric,
              {
                total: missingRequests === 0 ? observedTotal : null,
                observedTotal: values.length > 0 || requests.length === 0 ? observedTotal : null,
                coveredRequests: values.length,
                missingRequests,
              },
            ];
          }),
        );
        await test.info().attach(`request-measurement-${phaseNumber}-${phase}`, {
          contentType: "application/json",
          body: JSON.stringify(
            {
              phase,
              requestCount: requests.length,
              failedRequests: requests.filter((request) => request.outcome === "failed").length,
              pendingRequests: requests.filter((request) => request.outcome === "pending").length,
              httpErrorResponses: requests.filter(
                (request) => request.status !== null && request.status >= 400,
              ).length,
              totals,
              requests,
            },
            null,
            2,
          ),
        });
      }
      return requests.map((request) => request.path).sort();
    },
  };
}

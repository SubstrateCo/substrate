import { createNetworkCapture } from "./e2e-network-capture";
import { networkCaptureOptions } from "./e2e-network-options";
import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), "e2e-network-capture-"));
  const attachments: { name: string; path: string; contentType?: string }[] = [];
  const events = new EventEmitter();
  const network = createNetworkCapture({
    outputPath: (...parts) => join(directory, ...parts),
    attach: async (name, options) => {
      if (!options?.path) throw new Error("Capture must attach a saved artifact.");
      attachments.push({ name, path: options.path, contentType: options.contentType });
    },
  });
  return {
    events,
    network,
    attachments,
    context: events,
    async dispose() {
      await network.finish();
      await rm(directory, { recursive: true, force: true });
    },
  };
}

function request(url: string, headers: Record<string, string> = {}) {
  return {
    url: () => url,
    method: () => "POST",
    resourceType: () => "fetch",
    timing: () => ({
      startTime: Date.now(),
      domainLookupStart: -1,
      domainLookupEnd: -1,
      connectStart: -1,
      secureConnectionStart: -1,
      connectEnd: -1,
      requestStart: 1,
      responseStart: 10,
      responseEnd: 15,
    }),
    response: async () => ({
      status: () => 200,
      headerValue: async (name: string) => headers[name] ?? null,
    }),
  };
}

test("network capture records relative timing and server metrics without URL secrets", async () => {
  const f = await fixture();
  try {
    const capture = await f.network.start({ context: f.context });
    capture.mark("Open task");
    const first = request(
      "https://user:private-credential@example.test/api/tasks/12345678-1234-1234-1234-123456789abc?token=private-query#private-fragment",
      {
        "x-substrate-server-duration-ms": "12.5",
        "x-substrate-db-duration-ms": "3",
        "x-substrate-db-statements": "2",
        "set-cookie": "session=private-cookie",
      },
    );
    const second = request("https://example.test/api/members");
    f.events.emit("request", first);
    f.events.emit("request", second);
    f.events.emit("requestfinished", second);
    f.events.emit("requestfinished", first);
    const data = await capture.save({ name: "open-task" });
    expect(data.requests).toHaveLength(2);
    expect(data.requests[0]).toMatchObject({
      method: "POST",
      path: "/api/tasks/:id",
      outcome: "finished",
      status: 200,
      durationMs: 15,
      serverDurationMs: 12.5,
      dbDurationMs: 3,
      dbStatements: 2,
      timing: { requestStart: 1, responseStart: 10, responseEnd: 15 },
    });
    expect(data.requests[0]!.timing).not.toHaveProperty("startTime");
    expect(data.markers.map((marker) => marker.name)).toEqual(["Open task"]);
    expect(
      f.attachments
        .map((attachment) => attachment.contentType)
        .sort((a, b) => a!.localeCompare(b!)),
    ).toEqual(["application/json", "text/html"]);
    const json = await readFile(
      f.attachments.find((item) => item.contentType === "application/json")!.path,
      "utf8",
    );
    expect(JSON.parse(json)).toEqual(data);
    const html = await readFile(
      f.attachments.find((item) => item.contentType === "text/html")!.path,
      "utf8",
    );
    expect(`${json}\n${html}`).not.toContain("private-");
  } finally {
    await f.dispose();
  }
});

test("network capture saves failures and pending requests without waiting for network idle", async () => {
  const f = await fixture();
  try {
    const capture = await f.network.start({ context: f.context });
    const failed = request("https://example.test/api/failed");
    const pending = request("https://example.test/api/pending");
    f.events.emit("request", failed);
    f.events.emit("requestfailed", failed);
    f.events.emit("request", pending);
    const data = await capture.save({ name: "failure" });
    expect(data.requests.map((item) => [item.path, item.outcome])).toEqual([
      ["/api/failed", "failed"],
      ["/api/pending", "pending"],
    ]);
    expect(data.requests[1]).toMatchObject({ status: null, timing: null });
    f.events.emit("requestfinished", pending);
    f.events.emit("request", request("https://example.test/after-save"));
    await f.network.finish();
    expect(f.attachments).toHaveLength(2);
    expect(data.requests.map((item) => item.outcome)).toEqual(["failed", "pending"]);
    expect(f.events.listenerCount("request")).toBe(0);
  } finally {
    await f.dispose();
  }
});

test("network capture auto-saves unsaved captures and confines artifact names to the output directory", async () => {
  const f = await fixture();
  try {
    await f.network.start({ context: f.context });
    await f.network.finish();
    expect(
      f.attachments.map((attachment) => attachment.name).sort((a, b) => a.localeCompare(b)),
    ).toEqual(["network-1-network-1.html", "network-1-network-1.json"]);
    const second = await f.network.start({ context: f.context });
    await second.save({ name: "../../escape" });
    expect(
      f.attachments
        .slice(2)
        .map((attachment) => attachment.name)
        .sort((a, b) => a.localeCompare(b)),
    ).toEqual(["network-2-------escape.html", "network-2-------escape.json"]);
  } finally {
    await f.dispose();
  }
});

test("network capture leaves unavailable or invalid server metrics null and ignores non-HTTP resources", async () => {
  const f = await fixture();
  try {
    const capture = await f.network.start({ context: f.context });
    f.events.emit("request", request("data:text/plain,private-data"));
    const invalid = request("https://example.test/api/tasks", {
      "x-substrate-server-duration-ms": "NaN",
      "x-substrate-db-duration-ms": "-1",
      "x-substrate-db-statements": "",
    });
    f.events.emit("request", invalid);
    f.events.emit("requestfinished", invalid);
    const data = await capture.save();
    expect(data.requests).toHaveLength(1);
    expect(data.requests[0]).toMatchObject({
      serverDurationMs: null,
      dbDurationMs: null,
      dbStatements: null,
    });
  } finally {
    await f.dispose();
  }
});

test("network capture recognizes and removes the run flag before Playwright sees it", () => {
  expect(networkCaptureOptions(["--capture-network", "e2e/tasks/"], { CI: "1" })).toEqual({
    enabled: true,
    args: ["e2e/tasks/"],
  });
  expect(networkCaptureOptions(["e2e/tasks/"], { E2E_CAPTURE_NETWORK: "1" }).enabled).toBe(true);
  expect(networkCaptureOptions(["e2e/tasks/"], {}).enabled).toBe(false);
});

import { createCloudflareSfu, SfuError, type MeetingFetch } from "./sfu";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { z } from "zod";

test("simulcast subscription and update carry the receiving mid and layer policy", async () => {
  const calls: { url: string; method?: string; body: unknown }[] = [];
  const sfu = createCloudflareSfu({ appId: "app", appSecret: "secret" }, async (url, init) => {
    calls.push({ url, method: init?.method, body: JSON.parse(z.string().parse(init?.body)) });
    return Response.json({ tracks: [{ mid: "7" }], requiresImmediateRenegotiation: false });
  });
  const track = {
    location: "remote" as const,
    sessionId: "publisher",
    trackName: "camera",
    simulcast: {
      preferredRid: "l",
      priorityOrdering: "none" as const,
      ridNotAvailable: "asciibetical" as const,
    },
  };
  await sfu.tracks("receiver", [track]);
  await sfu.update("receiver", [{ ...track, mid: "7" }]);
  expect(calls).toEqual([
    {
      url: "https://rtc.live.cloudflare.com/v1/apps/app/sessions/receiver/tracks/new",
      method: "POST",
      body: { tracks: [track] },
    },
    {
      url: "https://rtc.live.cloudflare.com/v1/apps/app/sessions/receiver/tracks/update",
      method: "PUT",
      body: { tracks: [{ ...track, mid: "7" }] },
    },
  ]);
});

for (const result of [
  { tracks: [{ mid: "7", errorCode: "update_track_error" }] },
  { tracks: [] },
  { tracks: [{ mid: "7" }], requiresImmediateRenegotiation: true },
]) {
  test(`unsuccessful layer update is rejected: ${JSON.stringify(result)}`, async () => {
    const sfu = createCloudflareSfu({ appId: "app", appSecret: "secret" }, async () =>
      Response.json(result),
    );
    await rejects(
      sfu.update("receiver", [
        { location: "remote", sessionId: "publisher", trackName: "camera", mid: "7" },
      ]),
      SfuError,
    );
  });
}

for (const [name, request] of [
  [
    "network",
    async () => {
      throw new TypeError("private network details");
    },
  ],
  [
    "timeout",
    async () => {
      throw new DOMException("Timed out", "TimeoutError");
    },
  ],
  ["invalid JSON", async () => new Response("not JSON")],
] as const) {
  test(`SFU ${name} failures return a safe media error`, async () => {
    const sfu = createCloudflareSfu({ appId: "app", appSecret: "secret" }, request);
    await rejects(sfu.createSession(), SfuError);
  });
}

test("missing SFU sessions retain the session-gone signal", async () => {
  const sfu = createCloudflareSfu(
    { appId: "app", appSecret: "secret" },
    async () => new Response(null, { status: 404 }),
  );
  await rejects(
    sfu.inspect("missing"),
    (error: Error) => error instanceof SfuError && error.sessionGone,
  );
});

test("a gone session needs no provider body to classify the failure", async () => {
  let cancelled = false;
  const body = new ReadableStream({
    cancel() {
      cancelled = true;
    },
  });
  const gone = new Response(body, { status: 410 });
  const sfu = createCloudflareSfu({ appId: "app", appSecret: "secret" }, async () => gone);
  await rejects(
    sfu.inspect("missing"),
    (error: Error) => error instanceof SfuError && error.sessionGone && !error.rejected,
  );
  expect(cancelled).toBe(true);
});

test("provider mutations use only the configured app path and server authentication", async () => {
  const calls: {
    url: string;
    method?: string;
    authorization: string | null;
    body: unknown;
    redirect?: RequestRedirect;
    contentType: string | null;
  }[] = [];
  const request: MeetingFetch = async (url, options) => {
    const body = z.string().optional().parse(options?.body);
    calls.push({
      url: String(url),
      method: options?.method,
      authorization: new Headers(options?.headers).get("authorization"),
      contentType: new Headers(options?.headers).get("content-type"),
      redirect: options?.redirect,
      body: body === undefined ? null : JSON.parse(body),
    });
    return Response.json({
      tracks: [{ trackName: "server-track", mid: "0" }],
      sessionDescription: { type: "answer", sdp: "answer" },
    });
  };
  const sfu = createCloudflareSfu(
    { appId: "app", appSecret: "server-secret", apiURL: "http://localhost:8788/v1" },
    request,
  );
  await sfu.tracks("session", [{ location: "local", mid: "0", trackName: "server-track" }], {
    type: "offer",
    sdp: "offer",
  });
  expect(calls).toEqual([
    {
      url: "http://localhost:8788/v1/apps/app/sessions/session/tracks/new",
      method: "POST",
      authorization: "Bearer server-secret",
      contentType: "application/json",
      redirect: "error",
      body: {
        tracks: [{ location: "local", mid: "0", trackName: "server-track" }],
        sessionDescription: { type: "offer", sdp: "offer" },
      },
    },
  ]);
});

test("forced cleanup reports only confirmed successful or already-closed mids", async () => {
  const sfu = createCloudflareSfu({ appId: "app", appSecret: "secret" }, async () =>
    Response.json({
      tracks: [
        { mid: "0" },
        { mid: "1", errorCode: "close_track_error" },
        { mid: "2", errorCode: "internal_error" },
      ],
    }),
  );
  expect(await sfu.close("session", ["0", "1", "2", "3"])).toEqual(["0", "1"]);
});

test("negotiated close requires an answer the endpoint can apply", async () => {
  for (const result of [
    { tracks: [{ mid: "0" }] },
    { tracks: [{ mid: "0", errorCode: "close_track_error" }] },
    { sessionDescription: { type: "offer", sdp: "offer" }, tracks: [{ mid: "0" }] },
    {
      sessionDescription: { type: "answer", sdp: "answer" },
      tracks: [{ mid: "0" }],
      requiresImmediateRenegotiation: true,
    },
  ]) {
    const sfu = createCloudflareSfu({ appId: "app", appSecret: "secret" }, async () =>
      Response.json(result),
    );
    await rejects(sfu.closeNegotiated("session", ["0"], { type: "offer", sdp: "offer" }), SfuError);
  }
});

test("negotiated close returns the answer and confirms only closed or already-closed mids", async () => {
  const answer = {
    sessionDescription: { type: "answer" as const, sdp: "answer" },
    tracks: [
      { mid: "0" },
      { mid: "1", errorCode: "close_track_error" },
      { mid: "2", errorCode: "internal_error" },
    ],
  };
  const sfu = createCloudflareSfu({ appId: "app", appSecret: "secret" }, async () =>
    Response.json(answer),
  );
  const result = await sfu.closeNegotiated("session", ["0", "1", "2", "3"], {
    type: "offer",
    sdp: "offer",
  });
  expect(result.response.sessionDescription).toEqual(answer.sessionDescription);
  expect(result.closed).toEqual(["0", "1"]);
});

for (const [name, request] of [
  ["425 session error", async () => Response.json({ errorCode: "session_error" }, { status: 425 })],
  [
    "transient error",
    async () => Response.json({ errorCode: "retryable_transient_error" }, { status: 503 }),
  ],
  [
    "unavailable service",
    async () => Response.json({ errorCode: "temporarily_unavailable_error" }, { status: 503 }),
  ],
  [
    "unavailable transport",
    async () => Response.json({ errorCode: "transport_unavailable_error" }),
  ],
] as const) {
  test(`a definite SFU rejection keeps the session usable: ${name}`, async () => {
    const sfu = createCloudflareSfu({ appId: "app", appSecret: "secret" }, request);
    await rejects(
      sfu.tracks("session", [{ location: "remote", sessionId: "publisher", trackName: "camera" }]),
      (error: Error) => error instanceof SfuError && error.rejected && !error.sessionGone,
    );
  });
}

for (const [name, request] of [
  [
    "timeout",
    async () => {
      throw new DOMException("Timed out", "TimeoutError");
    },
  ],
  ["425 without a session error", async () => new Response(null, { status: 425 })],
  ["internal error", async () => Response.json({ errorCode: "internal_error" }, { status: 500 })],
  ["unknown error", async () => Response.json({ errorCode: "new_error" }, { status: 503 })],
  ["gone session", async () => Response.json({ errorCode: "session_error" }, { status: 410 })],
] as const) {
  test(`an SFU outcome that may have changed the session is not a rejection: ${name}`, async () => {
    const sfu = createCloudflareSfu({ appId: "app", appSecret: "secret" }, request);
    await rejects(
      sfu.tracks("session", [{ location: "remote", sessionId: "publisher", trackName: "camera" }]),
      (error: Error) => error instanceof SfuError && !error.rejected,
    );
  });
}

test("an HTTP success with a top-level provider error is not a successful allocation", async () => {
  const sfu = createCloudflareSfu({ appId: "app", appSecret: "secret" }, async () =>
    Response.json({ errorCode: "session_error" }),
  );
  await rejects(
    sfu.tracks("session", [{ location: "local", mid: "0", trackName: "track" }]),
    SfuError,
  );
});

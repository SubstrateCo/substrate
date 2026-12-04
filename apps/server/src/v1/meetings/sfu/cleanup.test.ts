import { cleanupSfuConnection } from "./cleanup";
import { createCloudflareSfu } from "./sfu";
import { z } from "zod";

function trackRequest(init?: RequestInit) {
  const body = z.string().parse(init?.body);
  return z.object({ tracks: z.array(z.object({ mid: z.string() })) }).parse(JSON.parse(body));
}
import { expect, test } from "bun:test";

const track = (id: string, mid: string) => ({
  id,
  mid,
  sourceTrackId: null,
  state: "closing" as const,
});

test("a partial forced close retains failed and unreported publications for retry", async () => {
  let attempt = 0;
  const sfu = createCloudflareSfu({ appId: "app", appSecret: "secret" }, async (_url, init) => {
    if (init?.method === "GET")
      return Response.json({
        tracks: [
          { trackName: "audio", mid: "0", status: "active" },
          { trackName: "video", mid: "1", status: "active" },
        ],
      });
    attempt++;
    return Response.json({
      tracks:
        attempt === 1
          ? [{ mid: "0" }, { mid: "1", errorCode: "internal_error" }]
          : [{ mid: "0", errorCode: "close_track_error" }, { mid: "1" }],
    });
  });
  const first = await cleanupSfuConnection(
    sfu,
    "session",
    [track("audio", "0"), track("video", "1")],
    true,
    false,
  );
  expect(first).toEqual({ closedTrackIds: ["audio"], sessionGone: false });
  const retried = await cleanupSfuConnection(sfu, "session", [track("video", "1")], true, false);
  expect(retried).toEqual({ closedTrackIds: ["video"], sessionGone: true });
});

test("an empty session does not finish cleanup while an uncertain allocation can arrive late", async () => {
  let late = false;
  const closed: string[] = [];
  const sfu = createCloudflareSfu({ appId: "app", appSecret: "secret" }, async (_url, init) => {
    if (init?.method === "GET")
      return Response.json({
        tracks: late ? [{ mid: "9", trackName: "late-track", status: "active" }] : [],
      });
    const body = trackRequest(init);
    closed.push(...body.tracks.map((t) => t.mid));
    return Response.json({ tracks: body.tracks });
  });
  expect(
    await cleanupSfuConnection(sfu, "retired", [track("late-track", "9")], true, true),
  ).toEqual({ closedTrackIds: [], sessionGone: false });
  late = true;
  expect(
    await cleanupSfuConnection(sfu, "retired", [track("late-track", "9")], true, true),
  ).toEqual({ closedTrackIds: ["late-track"], sessionGone: false });
  expect(closed).toEqual(["9"]);
});

test("demand withdrawal closes only the selected source while other media stays live", async () => {
  const closed: string[] = [];
  const sfu = createCloudflareSfu({ appId: "app", appSecret: "secret" }, async (_url, init) => {
    if (init?.method === "GET")
      return Response.json({
        tracks: [
          { trackName: "audio", mid: "0", status: "active" },
          { trackName: "video", mid: "1", status: "active" },
        ],
      });
    const body = trackRequest(init);
    closed.push(...body.tracks.map((t) => t.mid));
    return Response.json({ tracks: body.tracks });
  });
  expect(await cleanupSfuConnection(sfu, "live", [track("video", "1")], false, false)).toEqual({
    closedTrackIds: ["video"],
    sessionGone: false,
  });
  expect(closed).toEqual(["1"]);
});

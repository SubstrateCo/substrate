import { partytracksSourceHeaders, partytracksTracks } from "./partytracks";
import { expect, test } from "bun:test";

test("MID source headers reject invalid JSON, unknown sources and oversized mappings", () => {
  expect(partytracksSourceHeaders.safeParse({ "x-substrate-media-sources": "{" }).success).toBe(
    false,
  );
  expect(
    partytracksSourceHeaders.safeParse({ "x-substrate-media-sources": '{"capture":"admin"}' })
      .success,
  ).toBe(false);
  expect(
    partytracksSourceHeaders.safeParse({
      "x-substrate-media-sources": JSON.stringify(
        Object.fromEntries(Array.from({ length: 17 }, (_, i) => [`track-${i}`, "video"])),
      ),
    }).success,
  ).toBe(false);
  expect(
    partytracksSourceHeaders.parse({ "x-substrate-media-sources": '{"capture":"screen"}' }),
  ).toEqual({
    "x-substrate-media-sources": { capture: "screen" },
    "x-substrate-media-announce": false,
  });
});

test("only the sending announce header marks a client that reports its media", () => {
  const announce = (value?: string) =>
    partytracksSourceHeaders.parse({ "x-substrate-media-announce": value })[
      "x-substrate-media-announce"
    ];
  expect(announce("sending")).toBe(true);
  expect(announce("yes")).toBe(false);
  expect(announce()).toBe(false);
});

test("SDK track requests retain native SFU locators for service authorization", () => {
  const input = {
    tracks: [
      { location: "remote" as const, trackName: "native-track", sessionId: "provider-session" },
    ],
  };
  expect(partytracksTracks.parse(input)).toEqual(input);
});

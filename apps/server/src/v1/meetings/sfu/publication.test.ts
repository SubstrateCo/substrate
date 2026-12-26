import { validateMediaDescription, validatePublication } from "./publication";
import { expect, test } from "bun:test";

const sdp =
  "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=mid:0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=mid:1\r\n";
test("a media section cannot use the next SDP line as its port", () => {
  for (const section of ["m=audio", "m=audio\r\na=recvonly", "m=audio bad\r\na=recvonly"]) {
    expect(() => validateMediaDescription(`v=0\r\n${section}`, [])).toThrow(
      "The SDP media section requires a numeric port.",
    );
  }
});
test("a two-layer simulcast camera offer remains one authorized video publication", () => {
  const simulcast = [
    "v=0",
    "o=- 123456 2 IN IP4 127.0.0.1",
    "s=-",
    "t=0 0",
    "a=group:BUNDLE 0",
    "m=video 9 UDP/TLS/RTP/SAVPF 96 97",
    "c=IN IP4 0.0.0.0",
    "a=mid:0",
    "a=sendonly",
    "a=rtcp-mux",
    "a=rtpmap:96 VP8/90000",
    "a=rtpmap:97 rtx/90000",
    "a=fmtp:97 apt=96",
    "a=extmap:1 urn:ietf:params:rtp-hdrext:sdes:mid",
    "a=extmap:2 urn:ietf:params:rtp-hdrext:sdes:rtp-stream-id",
    "a=rid:l send",
    "a=rid:h send",
    "a=simulcast:send l;h",
    "",
  ].join("\r\n");
  expect(() => validatePublication(simulcast, [{ mid: "0", kind: "video" }])).not.toThrow();
  expect(() => validatePublication(simulcast, [{ mid: "0", kind: "audio" }])).toThrow();
});
test("an audio label cannot authorize a video media section", () => {
  expect(() => validatePublication(sdp, [{ mid: "1", kind: "audio" }])).toThrow();
  expect(() => validatePublication(sdp, [{ mid: "missing", kind: "screen" }])).toThrow();
});
test("camera and screen publications use enabled sending video sections", () => {
  expect(() =>
    validatePublication(sdp, [
      { mid: "0", kind: "audio" },
      { mid: "1", kind: "screen" },
    ]),
  ).not.toThrow();
  expect(() =>
    validatePublication(sdp.replace("m=video 9", "m=video 0"), [
      { mid: "0", kind: "audio" },
      { mid: "1", kind: "video" },
    ]),
  ).toThrow();
});
test("audio demand does not authorize an undeclared sending video section", () => {
  for (const direction of ["a=sendonly\r\n", "a=sendrecv\r\n", ""]) {
    expect(() => validatePublication(`${sdp}${direction}`, [{ mid: "0", kind: "audio" }])).toThrow(
      "unauthorized sending",
    );
  }
});
test("session direction is inherited, and media direction overrides it", () => {
  const inherited =
    "v=0\r\na=sendonly\r\nm=audio 9 RTP/AVP 111\r\na=mid:0\r\nm=video 9 RTP/AVP 96\r\na=mid:1\r\n";
  expect(() => validatePublication(inherited, [{ mid: "0", kind: "audio" }])).toThrow(
    "unauthorized sending",
  );
  expect(() =>
    validatePublication(`${inherited}a=recvonly\r\n`, [{ mid: "0", kind: "audio" }]),
  ).not.toThrow();
  expect(() =>
    validatePublication(inherited.replace("m=video 9", "m=video 0"), [{ mid: "0", kind: "audio" }]),
  ).not.toThrow();
});
test("receive answers cannot inject sending media, and send answers cannot add a new mid", () => {
  const audio = "v=0\r\nm=audio 9 RTP/AVP 111\r\na=mid:0\r\n";
  expect(() => validateMediaDescription(audio, [])).toThrow("unauthorized sending");
  expect(() => validateMediaDescription(`${audio}a=recvonly\r\n`, [])).not.toThrow();
  expect(() => validateMediaDescription(sdp, [{ mid: "0", kind: "audio" }])).toThrow(
    "unauthorized sending",
  );
  expect(() => validateMediaDescription(audio, [{ mid: "0", kind: "audio" }])).not.toThrow();
});

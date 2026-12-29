import { normalizeOfferExtensions } from "./offer";
import { expect, spyOn, test } from "bun:test";

test("a bundled offer does not rescan assigned ids per new extension", () => {
  const extensions = Array.from({ length: 12 }, (_, i) => `a=extmap:${i + 1} urn:test:${i}\r\n`);
  const offer = extensions.join("").repeat(2);
  const scans = spyOn(Map.prototype, "values");
  try {
    const result = normalizeOfferExtensions(offer, extensions[0]);
    const count = scans.mock.calls.length;
    expect(result).toBe(offer);
    expect(count).toBeLessThanOrEqual(1);
  } finally {
    scans.mockRestore();
  }
});

test("a new sender cannot reuse the negotiated repaired-RID extension id", () => {
  const repaired = "urn:ietf:params:rtp-hdrext:sdes:repaired-rtp-stream-id";
  const clock = "http://www.webrtc.org/experiments/rtp-hdrext/abs-send-time";
  const negotiated = `a=extmap:2 ${repaired}\r\n`;
  const offer = `m=video 9 UDP/TLS/RTP/SAVPF 96\r\na=extmap:2 ${clock}\r\na=extmap:2 ${repaired}\r\na=extmap:1 urn:example:reserved\r\n`;
  expect(normalizeOfferExtensions(offer, negotiated)).toBe(
    `m=video 9 UDP/TLS/RTP/SAVPF 96\r\na=extmap:3 ${clock}\r\na=extmap:2 ${repaired}\r\na=extmap:1 urn:example:reserved\r\n`,
  );
});

test("bundled media use the same id for an extension without changing direction or attributes", () => {
  expect(
    normalizeOfferExtensions(
      "a=extmap:4/sendonly urn:example:mid extra\r\na=extmap:7/recvonly urn:example:mid\r\n",
    ),
  ).toBe("a=extmap:4/sendonly urn:example:mid extra\r\na=extmap:4/recvonly urn:example:mid\r\n");
});

test("an offer with consistent extension ids stays unchanged", () => {
  const offer =
    "v=0\r\na=extmap:3 urn:example:mid\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=extmap:3 urn:example:mid\r\n";
  expect(normalizeOfferExtensions(offer, offer)).toBe(offer);
});

test("only the final negotiated mapping claims an id and conflicts skip later reservations", () => {
  const negotiated = "a=extmap:1 urn:a\r\na=extmap:2 urn:a\r\n";
  const offer = "a=extmap:1 urn:b\r\na=extmap:2 urn:c\r\na=extmap:2 urn:d\r\na=extmap:3 urn:e\r\n";
  expect(normalizeOfferExtensions(offer, negotiated)).toBe(
    "a=extmap:1 urn:b\r\na=extmap:4 urn:c\r\na=extmap:5 urn:d\r\na=extmap:3 urn:e\r\n",
  );
});

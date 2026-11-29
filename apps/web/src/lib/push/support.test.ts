import { applicationServerKey, isAppleMobile, pushState, type PushEnvironment } from "./support";
import { expect, test } from "bun:test";

const ready: PushEnvironment = {
  configured: true,
  serviceWorker: true,
  pushManager: true,
  permission: "default",
  appleMobile: false,
  standalone: false,
  subscribed: false,
};

test("push is on only with permission and a subscription this account turned on", () => {
  expect(pushState(ready)).toBe("off");
  expect(pushState({ ...ready, subscribed: true })).toBe("off");
  expect(pushState({ ...ready, permission: "granted" })).toBe("off");
  expect(pushState({ ...ready, permission: "granted", subscribed: true })).toBe("on");
  expect(pushState({ ...ready, permission: "denied", subscribed: true })).toBe("blocked");
});

test("push is unavailable without a server key, a service worker or browser support", () => {
  for (const missing of [
    { configured: false },
    { serviceWorker: false },
    { pushManager: false },
    { permission: null },
  ])
    expect(pushState({ ...ready, ...missing })).toBe("unavailable");
});

test("iPhone and iPad need the app on the Home Screen first", () => {
  const safari = { ...ready, appleMobile: true, pushManager: false, permission: null };
  expect(pushState(safari)).toBe("needs-install");
  expect(pushState({ ...safari, standalone: true, pushManager: true, permission: "default" })).toBe(
    "off",
  );
  expect(
    isAppleMobile({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)", maxTouchPoints: 5 }),
  ).toBe(true);
  expect(
    isAppleMobile({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X)", maxTouchPoints: 5 }),
  ).toBe(true);
  expect(
    isAppleMobile({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X)", maxTouchPoints: 0 }),
  ).toBe(false);
});

test("the server key decodes from unpadded base64url to bytes", () => {
  expect([...applicationServerKey("-_8")]).toEqual([0xfb, 0xff]);
  expect([...applicationServerKey("AQID")]).toEqual([1, 2, 3]);
});

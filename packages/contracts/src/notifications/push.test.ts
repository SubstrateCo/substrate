import { isPushEndpoint } from "./push.ts";
import { expect, test } from "bun:test";

test("only the browsers' push services are accepted as subscription endpoints", () => {
  for (const endpoint of [
    "https://fcm.googleapis.com/fcm/send/abc",
    "https://web.push.apple.com/QGx",
    "https://updates.push.services.mozilla.com/wpush/v2/abc",
    "https://wns2-par02p.notify.windows.com/w/?token=abc",
  ])
    expect(isPushEndpoint(endpoint)).toBe(true);
  for (const endpoint of [
    "http://fcm.googleapis.com/fcm/send/abc",
    "https://fcm.googleapis.com:8443/fcm/send/abc",
    "https://user:pass@fcm.googleapis.com/fcm/send/abc",
    "https://fcm.googleapis.com.evil.example/send",
    "https://evilpush.apple.com.example/x",
    "https://127.0.0.1/send",
    "https://localhost/send",
    "not a url",
  ])
    expect(isPushEndpoint(endpoint)).toBe(false);
});

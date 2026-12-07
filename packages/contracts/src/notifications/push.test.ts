import { isPushEndpoint, nativePushDeviceInput } from "./push.ts";
import { expect, test } from "bun:test";

test("only Expo push tokens are accepted for native devices", () => {
  const device = (token: string) =>
    nativePushDeviceInput.safeParse({ provider: "expo", token, platform: "ios" }).success;
  expect(device("ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]")).toBe(true);
  expect(device("ExpoPushToken[a1_B-2]")).toBe(true);
  for (const token of [
    "ExponentPushToken[]",
    "ExponentPushToken[abc] ",
    "ExponentPushToken[a]b]",
    "https://fcm.googleapis.com/fcm/send/abc",
    `ExponentPushToken[${"a".repeat(201)}]`,
  ])
    expect(device(token)).toBe(false);
});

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

import { createApp } from "../../app";
import { appFixture, createTestScopes, scopeFixture } from "../../test-support";
import { expect, test } from "bun:test";

const keys = { p256dh: "BPublicKey", auth: "secret" };
/** A request body as a client may send it, valid or not. */
interface PushBody {
  endpoint?: string;
  keys?: typeof keys;
  expirationTime?: null;
  provider?: string;
  token?: string;
  platform?: string;
}
const request = (method: "PUT" | "DELETE", body: PushBody) => ({
  method,
  headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
  body: JSON.stringify(body),
});
const put = (body: { endpoint: string; keys: typeof keys; expirationTime?: null }) =>
  request("PUT", body);

function recordingApp() {
  const deps = appFixture();
  const scope = scopeFixture();
  const saved: unknown[] = [];
  const done = async () => ({ result: null, hints: [] });
  deps.scopes = createTestScopes({
    repositories: {
      forVerifiedOwner: ({ userId }) => ({
        ...scope.owner,
        push: {
          save: async (sessionId, input) => {
            saved.push({ userId, sessionId, endpoint: input.endpoint });
            return done();
          },
          remove: done,
          saveDevice: async (sessionId, input) => {
            saved.push({ userId, sessionId, ...input });
            return done();
          },
          removeDevice: async (input) => {
            saved.push({ userId, removed: input });
            return done();
          },
        },
      }),
    },
  });
  return { app: createApp(deps), scope, saved };
}

test("a subscription is saved for the caller's own session", async () => {
  const { app, scope, saved } = recordingApp();
  const endpoint = "https://fcm.googleapis.com/fcm/send/abc";
  const response = await app.request(
    "/api/v1/notifications/push/subscription",
    put({ endpoint, keys, expirationTime: null }),
  );
  expect(response.status).toBe(200);
  expect(saved).toEqual([{ userId: scope.userId, sessionId: scope.session.session.id, endpoint }]);
});

test("a subscription to an address outside the push services never reaches the service", async () => {
  const deps = appFixture();
  deps.services.push.subscribe = async () => {
    throw new Error("Invalid input must not reach the service.");
  };
  const app = createApp(deps);
  for (const endpoint of ["https://169.254.169.254/latest", "http://fcm.googleapis.com/fcm/send/a"])
    expect(
      (await app.request("/api/v1/notifications/push/subscription", put({ endpoint, keys })))
        .status,
    ).toBe(400);
});

test("the native app registers and removes its token for the caller's own session", async () => {
  const { app, scope, saved } = recordingApp();
  const device = { provider: "expo", token: "ExponentPushToken[abc]", platform: "android" };
  const registered = await app.request(
    "/api/mobile/notifications/push/device",
    request("PUT", device),
  );
  expect(registered.status).toBe(200);
  expect(await registered.json()).toEqual({ success: true, data: null });
  const removed = await app.request(
    "/api/mobile/notifications/push/device",
    request("DELETE", { provider: "expo", token: device.token }),
  );
  expect(removed.status).toBe(200);
  expect(saved).toEqual([
    { userId: scope.userId, sessionId: scope.session.session.id, ...device },
    { userId: scope.userId, removed: { provider: "expo", token: device.token } },
  ]);
});

test("a device token that is not an Expo token, or an unknown platform, never reaches the service", async () => {
  const deps = appFixture();
  deps.services.push.registerDevice = async () => {
    throw new Error("Invalid input must not reach the service.");
  };
  const app = createApp(deps);
  for (const body of [
    { provider: "expo", token: "https://169.254.169.254/latest", platform: "ios" },
    { provider: "expo", token: "ExponentPushToken[abc]", platform: "web" },
    { provider: "apns", token: "ExponentPushToken[abc]", platform: "ios" },
  ])
    expect(
      (await app.request("/api/mobile/notifications/push/device", request("PUT", body))).status,
    ).toBe(400);
});

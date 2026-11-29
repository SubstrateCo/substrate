import { createApp } from "../../app";
import { appFixture, createTestScopes, scopeFixture } from "../../test-support";
import { expect, test } from "bun:test";

const keys = { p256dh: "BPublicKey", auth: "secret" };
const put = (body: { endpoint: string; keys: typeof keys; expirationTime?: null }) => ({
  method: "PUT",
  headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
  body: JSON.stringify(body),
});

test("a subscription is saved for the caller's own session", async () => {
  const deps = appFixture();
  const scope = scopeFixture();
  const saved: unknown[] = [];
  deps.scopes = createTestScopes({
    repositories: {
      forOwnerSession: async ({ userId }) => ({
        ...scope.owner,
        push: {
          save: async (sessionId, input) => {
            saved.push({ userId, sessionId, endpoint: input.endpoint });
            return { result: null, hints: [] };
          },
          remove: async () => ({ result: null, hints: [] }),
        },
      }),
    },
  });
  const endpoint = "https://fcm.googleapis.com/fcm/send/abc";
  const response = await createApp(deps).request(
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

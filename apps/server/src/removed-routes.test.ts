import { appFixture, createClientApp } from "./test-support";
import { describe, expect, test } from "bun:test";

const removedRoutes = [
  ["POST", "/meetings/channels/enable"],
  ["POST", "/meetings/session"],
  ["POST", "/meetings/discard"],
  ["POST", "/meetings/close"],
  ["POST", "/meetings/publish"],
  ["POST", "/meetings/subscribe"],
  ["POST", "/meetings/quality"],
  ["POST", "/meetings/renegotiate"],
  ["GET", "/agent-work/requests"],
  ["POST", "/agent-work/turns/invalid/instruct"],
  ["POST", "/agent-work/conversations/invalid/new-topic"],
  ["DELETE", "/files/invalid"],
  ["GET", "/file-library/content"],
  ["GET", "/presence/call"],
  ["GET", "/context/notifications/page"],
] as const;

describe.each(["/api/v1", "/api/mobile"])("%s removed endpoints", (prefix) => {
  test.each(removedRoutes)("%s %s is no longer exposed", async (method, path) => {
    const init: RequestInit = {
      method,
      headers: { Origin: "http://localhost:3000", "Content-Type": "application/json" },
    };
    if (method !== "GET") init.body = "{}";
    const response = await createClientApp(appFixture()).request(`${prefix}${path}`, init);
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({
      success: false,
      error: { code: "NOT_FOUND" },
    });
  });
});

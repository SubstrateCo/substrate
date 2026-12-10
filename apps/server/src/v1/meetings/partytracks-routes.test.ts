import { apiProtocol, apiProtocolHeader } from "@substrate/contracts/compatibility";
import { failure, success } from "@substrate/contracts/result";

import { createApp } from "../../app";
import { appFixture } from "../../test-support";
import { describe, expect, mock, test } from "bun:test";

const participant = new URLSearchParams({
  organizationId: "org",
  conversationId: "11111111-1111-4111-8111-111111111111",
  callId: "22222222-2222-4222-8222-222222222222",
  participantId: "33333333-3333-4333-8333-333333333333",
});

describe.each(["/api/v1", "/api/mobile"])("%s PartyTracks transport", (prefix) => {
  test.each([
    ["compatibility", 409, "CLIENT_INCOMPATIBLE"],
    ["body limit", 413, "PAYLOAD_TOO_LARGE"],
    ["origin", 403, "FORBIDDEN"],
    ["validation", 400, "INVALID_INPUT"],
    ["malformed JSON", 400, "INVALID_INPUT"],
  ] as const)("%s rejections use the SDK error shape", async (gate, status, code) => {
    const dependencies = appFixture();
    const session = mock(async () => failure("NOT_FOUND", "Missing meeting."));
    dependencies.services.meetings.partytracks.session = session;
    const headers = new Headers({
      Origin: "http://localhost:3000",
      [apiProtocolHeader]: String(apiProtocol),
    });
    if (gate === "compatibility") headers.delete(apiProtocolHeader);
    if (gate === "origin") headers.set("Origin", "https://evil.example");
    if (gate === "body limit") headers.set("Content-Length", String(1024 * 1024 + 1));
    if (gate === "malformed JSON") headers.set("Content-Type", "application/json");
    const path =
      gate === "malformed JSON" ? `/sessions/session/tracks/new?${participant}` : "/sessions/new";
    let body: string | undefined;
    if (gate === "malformed JSON") body = "{";
    if (gate === "body limit") body = "x".repeat(1024 * 1024 + 1);
    const response = await createApp(dependencies).request(
      `${prefix}/meetings/partytracks${path}`,
      {
        method: "POST",
        headers,
        body,
      },
    );
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({
      errorCode: code,
      errorDescription: expect.any(String),
    });
    expect(session).not.toHaveBeenCalled();
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(
      gate === "origin" ? null : "http://localhost:3000",
    );
    expect(response.headers.get("Content-Length")).toBeNull();
  });

  test("service failures preserve the code, status, and private cache policy", async () => {
    const dependencies = appFixture();
    dependencies.services.meetings.partytracks.session = async () =>
      failure("NOT_FOUND", "Missing meeting.");
    const response = await createApp(dependencies).request(
      `${prefix}/meetings/partytracks/sessions/new?${participant}`,
      {
        method: "POST",
        headers: {
          Origin: "http://localhost:3000",
          [apiProtocolHeader]: String(apiProtocol),
        },
      },
    );
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      errorCode: "NOT_FOUND",
      errorDescription: "Missing meeting.",
    });
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  test("unexpected failures use a safe SDK error response", async () => {
    const dependencies = appFixture();
    dependencies.services.meetings.partytracks.session = async () => {
      throw new Error("Internal provider details.");
    };
    const response = await createApp(dependencies).request(
      `${prefix}/meetings/partytracks/sessions/new?${participant}`,
      {
        method: "POST",
        headers: {
          Origin: "http://localhost:3000",
          [apiProtocolHeader]: String(apiProtocol),
        },
      },
    );
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      errorCode: "INTERNAL_ERROR",
      errorDescription: "The operation is unavailable. Please try again.",
    });
  });

  test("successful responses keep the SDK payload", async () => {
    const dependencies = appFixture();
    dependencies.services.meetings.partytracks.session = async () =>
      success({ sessionId: "session" });
    const response = await createApp(dependencies).request(
      `${prefix}/meetings/partytracks/sessions/new?${participant}`,
      {
        method: "POST",
        headers: {
          Origin: "http://localhost:3000",
          [apiProtocolHeader]: String(apiProtocol),
        },
      },
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ sessionId: "session" });
  });
});

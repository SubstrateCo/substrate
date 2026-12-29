import { noticeURL } from "@substrate/contracts/notifications/notice";

import {
  allowsMeetingWindow,
  bundledApplicationURL,
  isMeetingWindowURL,
  navigateWorkspace,
  navigationTarget,
} from "./navigation.ts";
import { describe, expect, test } from "bun:test";

describe("desktop navigation", () => {
  test("a thread alert uses the live router and only loads a page before it is ready", () => {
    const origin = bundledApplicationURL;
    const destination = noticeURL(
      { kind: "message", organizationId: "org", conversationId: "channel", messageId: "reply" },
      origin,
    );
    const loads: string[] = [];
    const routes: string[] = [];
    const window = {
      loadURL: async (url: string) => {
        loads.push(url);
      },
      webContents: {
        getURL: () => `${origin}/tasks`,
        send: (_channel: string, href: string) => routes.push(href),
      },
    };
    navigateWorkspace(window, destination, origin, true);
    expect(loads).toEqual([]);
    expect(routes).toEqual([
      "/messages?workspaceId=org&conversationId=channel&messageId=reply&messageView=auto",
    ]);

    navigateWorkspace(window, destination, origin, false);
    expect(loads).toEqual([destination]);
  });

  test("the MCP OAuth handoff opens externally even when the API shares the renderer origin", () => {
    const renderer = "http://localhost:3000";
    const start = `${renderer}/api/v1/mcp-connections/oauth/browser-start?ticket=opaque`;
    expect(navigationTarget(start, renderer)).toBe("external");
    expect(navigationTarget(start.replace("localhost", "user@localhost"), renderer)).toBe(
      "blocked",
    );
    expect(navigationTarget(`${renderer}/agents`, renderer)).toBe("internal");
  });
  test("only the trusted renderer can open the meeting route in a meeting window", () => {
    const renderer = "http://localhost:3000";
    const meeting = `${renderer}/meeting?workspaceId=org&conversationId=channel`;
    expect(allowsMeetingWindow(meeting, "substrate-meeting", `${renderer}/tasks`, renderer)).toBe(
      true,
    );
    for (const [url, name, opener] of [
      ["about:blank", "substrate-meeting", renderer],
      ["https://example.com/meeting", "substrate-meeting", renderer],
      [`${renderer}/messages`, "substrate-meeting", renderer],
      [`${renderer}/meeting/../messages`, "substrate-meeting", renderer],
      [meeting, "another-window", renderer],
      [meeting, "substrate-meeting", "https://example.com"],
      [meeting, "substrate-meeting", "about:blank"],
    ] satisfies [string, string, string][]) {
      expect(allowsMeetingWindow(url, name, opener, renderer)).toBe(false);
    }
  });
  test("a meeting window may load the meeting route and nothing else", () => {
    const meeting = `${bundledApplicationURL}/meeting?workspaceId=org&conversationId=channel`;
    expect(isMeetingWindowURL(meeting, bundledApplicationURL)).toBe(true);
    for (const url of [
      `${bundledApplicationURL}/messages`,
      `${bundledApplicationURL}/meeting/../messages`,
      "https://example.com/meeting",
      "about:blank",
      "not a URL",
    ]) {
      expect(isMeetingWindowURL(url, bundledApplicationURL)).toBe(false);
    }
  });
  test("bundled navigation trusts only the bundled origin, including auth callbacks", () => {
    expect(
      navigationTarget(`${bundledApplicationURL}/api/auth/callback`, bundledApplicationURL),
    ).toBe("internal");
    for (const url of [
      "http://localhost:3000/tasks",
      "https://desktop.substrate.local.evil.test/tasks",
      "https://desktop.substrate.local:444/tasks",
      "http://desktop.substrate.local/tasks",
    ]) {
      expect(navigationTarget(url, bundledApplicationURL)).toBe("external");
    }
    expect(navigationTarget("https://user@desktop.substrate.local/", bundledApplicationURL)).toBe(
      "blocked",
    );
  });
  test("keeps workspace routes and auth callbacks in the app", () => {
    expect(navigationTarget("http://localhost:3000/tasks?workspaceId=org&taskId=task")).toBe(
      "internal",
    );
    expect(navigationTarget("http://localhost:3000/api/auth/verify-email?token=example")).toBe(
      "internal",
    );
  });

  test("opens external web links in the browser", () => {
    expect(navigationTarget("https://example.com/docs")).toBe("external");
    expect(navigationTarget("http://localhost:3001/")).toBe("external");
    expect(navigationTarget("http://localhost.example.com:3000/")).toBe("external");
  });

  test("rejects unsafe protocols, malformed URLs, and embedded credentials", () => {
    for (const url of [
      "javascript:alert(1)",
      "file:///C:/Windows/system.ini",
      "data:text/html,hello",
      "substrate://tasks",
      "not a URL",
      "https://user:password@example.com/",
      "http://user:password@localhost:3000/",
    ]) {
      expect(navigationTarget(url)).toBe("blocked");
    }
  });
});

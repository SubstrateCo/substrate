import {
  appForRoute,
  appLabel,
  isAppOn,
  navTabFor,
  primaryApps,
  routeFromSegments,
  visibleApps,
} from "./apps";
import { describe, expect, test } from "bun:test";

const ids = (apps: readonly { id: string }[]) => apps.map((app) => app.id);

describe("workspace apps", () => {
  test("a workspace without optional apps shows only core apps", () => {
    expect(ids(visibleApps(["messages", "contacts", "interactions", "agents", "files"]))).toEqual([
      "messages",
      "agents",
      "files",
      "interactions",
    ]);
  });

  test("an enabled optional app joins the navigation in the web's order", () => {
    expect(ids(visibleApps(["tasks", "calendar"]))).toEqual([
      "messages",
      "agents",
      "tasks",
      "files",
      "interactions",
      "calendar",
    ]);
  });

  test("the tab bar holds Tasks only while the workspace has it on", () => {
    expect(ids(primaryApps(["tasks"]))).toEqual(["messages", "agents", "tasks"]);
    expect(ids(primaryApps([]))).toEqual(["messages", "agents"]);
  });

  test("optional apps stay off until the settings load", () => {
    expect(isAppOn(undefined, "tasks")).toBe(false);
    expect(isAppOn(undefined, "messages")).toBe(true);
  });

  test("apps outside the tab bar light up Apps", () => {
    expect(navTabFor("messages")).toBe("messages");
    expect(navTabFor("inbox")).toBe("inbox");
    expect(navTabFor("crm")).toBe("apps");
    expect(navTabFor("contacts")).toBe("apps");
    expect(navTabFor("settings")).toBe("apps");
  });

  test("a disabled app's notice names it", () => {
    expect(appForRoute("crm")).toBe("crm");
    expect(appForRoute("contacts")).toBe("contacts");
    expect(appForRoute("inbox")).toBeUndefined();
    expect(appLabel("tables")).toBe("Tables");
  });

  test("records push onto the tab whose screen opened them", () => {
    expect(routeFromSegments(["(workspace)", "(tabs)", "tasks", "record", "[kind]", "[id]"])).toBe(
      "tasks",
    );
    expect(routeFromSegments(["(workspace)", "search"])).toBeUndefined();
  });
});

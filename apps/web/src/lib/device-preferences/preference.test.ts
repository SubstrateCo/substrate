import { defineScopedPreference, definePreference } from "./preference";
import { preferences } from "./preferences";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { z } from "zod";

class MemoryStorage {
  items = new Map<string, string>();
  failing = false;
  getItem(key: string) {
    if (this.failing) throw new Error("blocked");
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    if (this.failing) throw new Error("full");
    this.items.set(key, value);
  }
  removeItem(key: string) {
    this.items.delete(key);
  }
}

let storage: MemoryStorage;
const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

beforeEach(() => {
  storage = new MemoryStorage();
  Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true });
});

afterEach(() => {
  if (original) Object.defineProperty(globalThis, "localStorage", original);
  else Reflect.deleteProperty(globalThis, "localStorage");
});

const collapsed = () =>
  definePreference("test:collapsed", {
    schema: z.record(z.string(), z.boolean()),
    fallback: {},
  });

describe("device preferences", () => {
  it("restores native and configured task sections independently per project", () => {
    const sections = { completed: true, "configured:completed": false, "configured:qa": true };
    preferences.taskSections("project-a").write(sections);
    expect(preferences.taskSections("project-a").read()).toEqual(sections);
    expect(preferences.taskSections("project-b").read()).toEqual({});
  });

  it("keeps board columns independent of list grouping and ignores obsolete keys", () => {
    preferences.taskGrouping("board").write("priority");
    preferences.taskGrouping("list").write("none");
    expect(preferences.taskGrouping("board").read()).toBe("priority");
    expect(preferences.taskGrouping("list").read()).toBe("none");
    storage.items.set("substrate:tasks:list:grouping", "deleted-field");
    expect(preferences.taskGrouping("list").read()).toBe("state");
  });
  it("remembers the push prompt choice across launches without dismissing it for another account", () => {
    expect(preferences.pushPromptDismissed("ada").read()).toBe(false);
    preferences.pushPromptDismissed("ada").write(true);
    expect(storage.items.get("substrate:ada:push-prompt-dismissed")).toBe("true");
    expect(preferences.pushPromptDismissed("ada").read()).toBe(true);
    expect(preferences.pushPromptDismissed("grace").read()).toBe(false);
  });
  it("restores the saved task swimlane on this device and resets invalid choices", () => {
    const key = "substrate:tasks:swimlane";
    storage.items.set(key, "assignee");
    expect(preferences.taskSwimlane.read()).toBe("assignee");
    preferences.taskSwimlane.write("label");
    expect(storage.items.get(key)).toBe("label");
    storage.items.set(key, "priority");
    expect(preferences.taskSwimlane.read()).toBe("priority");
    storage.items.set(key, "invalid");
    expect(preferences.taskSwimlane.read()).toBe("none");
    preferences.taskSwimlane.write("none");
    expect(storage.items.has(key)).toBe(false);
  });
  it("returns the fallback for a missing, unreadable, or invalid value", () => {
    const preference = collapsed();
    expect(preference.read()).toEqual({});
    storage.items.set("test:collapsed", "not json");
    expect(preference.read()).toEqual({});
    storage.items.set("test:collapsed", JSON.stringify({ done: "yes" }));
    expect(preference.read()).toEqual({});
  });

  it("reads back a written value and removes the key when the fallback is written", () => {
    const preference = collapsed();
    let encodings = 0;
    preference.write({
      get done() {
        encodings++;
        return true;
      },
    });
    expect(encodings).toBe(1);
    expect(preference.read()).toEqual({ done: true });
    preference.write({});
    expect(storage.items.has("test:collapsed")).toBe(false);
  });

  it("keeps a change in memory when storage is blocked", () => {
    const preference = definePreference("test:blocked", { schema: z.boolean(), fallback: false });
    storage.failing = true;
    expect(preference.read()).toBe(false);
    preference.write(true);
    expect(preference.read()).toBe(true);
  });

  it("reads plain-text values saved before the store existed", () => {
    storage.items.set("test:view", "week");
    const view = definePreference("test:view", {
      schema: z.enum(["agenda", "week"]),
      fallback: "agenda",
      format: "text",
    });
    expect(view.read()).toBe("week");
  });

  it("keeps one value per scope", () => {
    const lastProject = defineScopedPreference((userId: string) => `test:${userId}:last`, {
      schema: z.string().optional(),
      fallback: undefined,
    });
    lastProject("ada").write("project-a");
    expect(lastProject("ada").read()).toBe("project-a");
    expect(lastProject("grace").read()).toBeUndefined();
  });

  it("notifies subscribers of the changed key only when its value changes", () => {
    const preference = collapsed();
    const other = definePreference("test:other", { schema: z.boolean(), fallback: false });
    let calls = 0;
    const unsubscribe = preference.subscribe(() => calls++);
    preference.write({ done: true });
    preference.write({ done: true });
    other.write(true);
    unsubscribe();
    preference.write({});
    expect(calls).toBe(1);
  });
});

import { applyScriptResult, hostAllowed, interfaceToolInput } from "./runtime.ts";
import { expect, test } from "bun:test";

test("a host matches an exact entry, and a wildcard matches subdomains but not the bare domain", () => {
  const hosts = ["api.github.com", "*.example.com"];
  expect(hostAllowed(hosts, "API.GitHub.com")).toBe(true);
  expect(hostAllowed(hosts, "data.example.com")).toBe(true);
  expect(hostAllowed(hosts, "example.com")).toBe(false);
  expect(hostAllowed(hosts, "evilexample.com")).toBe(false);
  expect(hostAllowed(hosts, "github.com")).toBe(false);
});

test("a script result replaces only the top-level state keys it returns", () => {
  const state = { rows: [1], filter: "open" };
  expect(applyScriptResult(state, { rows: [] })).toEqual({ rows: [], filter: "open" });
  expect(applyScriptResult(state, undefined)).toBe(state);
  expect(() => applyScriptResult(state, [1, 2])).toThrow("must return an object");
});

test("a tool input leaves out a property that is undefined, as on the first page of a loop", () => {
  expect(interfaceToolInput({ tableId: "t", cursor: undefined }).data).toEqual({ tableId: "t" });
  expect(interfaceToolInput(undefined).data).toEqual({});
  expect(interfaceToolInput("rows").success).toBe(false);
});

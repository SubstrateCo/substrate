import { installMeetingPolyfills, randomUUID } from "./polyfills";
import { expect, test } from "bun:test";

test("track names are version 4 UUIDs", () => {
  let seed = 0;
  const id = randomUUID(() => (seed++ % 16) / 16);
  expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test("missing globals are installed and an event reaches its listeners until removed", () => {
  const target: Record<string, unknown> = {};
  installMeetingPolyfills(target);
  // SAFETY: the polyfill installs constructors with the web signatures PartyTracks uses.
  const EventTargetClass = target.EventTarget as typeof EventTarget;
  const CustomEventClass = target.CustomEvent as typeof CustomEvent;
  const log = new EventTargetClass();
  const seen: string[] = [];
  const listener = (event: Event) => seen.push(event.type);
  log.addEventListener("logentry", listener);
  log.dispatchEvent(new CustomEventClass("logentry"));
  log.removeEventListener("logentry", listener);
  log.dispatchEvent(new CustomEventClass("logentry"));
  expect(seen).toEqual(["logentry"]);
  expect(typeof (target.crypto as { randomUUID: () => string }).randomUUID()).toBe("string");
});

test("globals the platform already has are kept", () => {
  const own = class {};
  const target: Record<string, unknown> = { EventTarget: own };
  installMeetingPolyfills(target);
  expect(target.EventTarget).toBe(own);
});

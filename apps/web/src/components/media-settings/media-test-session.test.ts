import { MediaTestSession } from "./media-test-session";
import { expect, it } from "bun:test";

it("stops a late permission result after navigation and keeps the next test separate", () => {
  const session = new MediaTestSession();
  const pending = session.begin();
  session.stop();
  const next = session.begin();
  let stopped = 0;
  pending.own(() => stopped++);
  expect(stopped).toBe(1);
  expect(pending.current()).toBe(false);
  expect(next.current()).toBe(true);
  next.own(() => stopped++);
  session.stop();
  expect(stopped).toBe(2);
});

it("releases tracks from a permission promise that resolves after stop", async () => {
  const session = new MediaTestSession();
  const run = session.begin();
  let resolvePermission: (stream: { stop: () => void }) => void = () => {};
  const permission = new Promise<{ stop: () => void }>((resolve) => {
    resolvePermission = resolve;
  });
  let stopped = false;
  const capture = async () => {
    const stream = await permission;
    run.own(() => stream.stop());
    return run.current();
  };
  const result = capture();
  session.stop();
  resolvePermission({
    stop: () => {
      stopped = true;
    },
  });
  expect(await result).toBe(false);
  expect(stopped).toBe(true);
});

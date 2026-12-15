import { MediaTestSession } from "./media-test-session";
import { expect, it } from "bun:test";

it("hiding settings releases the preview and late permission results without restarting on show", () => {
  const page = Object.assign(new EventTarget(), { hidden: false });
  const session = new MediaTestSession();
  const run = session.begin(page, () => session.stop());
  let tracks = 1;
  run.own(() => tracks--);
  page.hidden = true;
  page.dispatchEvent(new Event("visibilitychange"));
  expect(tracks).toBe(0);
  page.hidden = false;
  page.dispatchEvent(new Event("visibilitychange"));
  tracks++;
  run.own(() => tracks--);
  expect(tracks).toBe(0);
  expect(run.current()).toBe(false);
});

it("stops a late permission result after navigation and keeps the next test separate", () => {
  const session = new MediaTestSession();
  const page = Object.assign(new EventTarget(), { hidden: false });
  const pending = session.begin(page, () => session.stop());
  session.stop();
  const next = session.begin(page, () => session.stop());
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
  const run = session.begin(Object.assign(new EventTarget(), { hidden: false }), () =>
    session.stop(),
  );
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

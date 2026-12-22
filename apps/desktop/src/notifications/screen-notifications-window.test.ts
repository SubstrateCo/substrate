import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";

async function scenario(name: string) {
  const child = Bun.spawn(
    [
      process.execPath,
      fileURLToPath(new URL("./screen-notifications-window.test-helper.ts", import.meta.url)),
      name,
    ],
    { stdout: "pipe", stderr: "pipe" },
  );
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (exitCode !== 0) throw new Error(`Overlay scenario failed: ${stderr}`);
  return JSON.parse(stdout);
}

const hidden = { visible: false, destroyed: false, shown: 0 };
const closed = { visible: false, destroyed: true, shown: 0 };
const visible = { visible: true, destroyed: false, shown: 1 };

test.concurrent("100 notification removals deliver every event with one initial mouse setting", async () => {
  const result = await scenario("mouse-work");
  expect(result.removed).toEqual([
    ...Array.from({ length: 100 }, (_, i) => `meeting:${i}`),
    "meeting",
  ]);
  expect(result.callsAfterBurst).toBe(1);
  expect(result.overlayCreations).toBe(1);
  expect(result.calls).toEqual([
    { ignore: true, forward: true },
    { ignore: false },
    { ignore: true, forward: true },
  ]);
});

test.concurrent("a loaded wrong document never appears and is destroyed after the readiness deadline", async () => {
  expect(await scenario("wrong-document")).toEqual({ before: hidden, after: closed });
});

test.concurrent("only the reminder host's ready IPC shows the overlay and replays its cards", async () => {
  const result = await scenario("ready");
  expect(result.before).toEqual(hidden);
  expect(result.after).toEqual(visible);
  expect(result.cards.map((card: { id: string }) => card.id)).toEqual(["meeting"]);
});

test.concurrent("late readiness cannot show a reminder that was already retracted", async () => {
  expect(await scenario("hidden-before-ready")).toEqual({
    beforeClose: hidden,
    afterClose: closed,
  });
});

test.concurrent("display changes wait for the replacement host and reject readiness from the old window", async () => {
  const result = await scenario("recreate");
  expect(result.overlayCreations).toBe(2);
  expect(result.first).toEqual({ visible: false, destroyed: true, shown: 1 });
  expect(result.before).toEqual(hidden);
  expect(result.after).toEqual(visible);
  expect(result.staleRejected).toBe(true);
  expect(result.cards.map((card: { id: string }) => card.id)).toEqual(["meeting"]);
});

test.concurrent("a main-frame load failure destroys the hidden overlay", async () => {
  expect(await scenario("load-failure")).toEqual(closed);
});

test.concurrent("a rejected overlay load destroys the hidden overlay", async () => {
  expect(await scenario("load-rejection")).toEqual(closed);
});

test.concurrent("a crashed reminder renderer cannot leave its overlay on screen", async () => {
  expect(await scenario("crash")).toEqual({ visible: false, destroyed: true, shown: 1 });
});

test.concurrent("an old load rejection cannot destroy a ready replacement after unlock", async () => {
  expect(await scenario("late-failure")).toEqual(visible);
});

test.concurrent("a reload hides the old document until its host is ready again", async () => {
  expect(await scenario("reload")).toEqual({
    before: { visible: false, destroyed: false, shown: 1 },
    after: { visible: false, destroyed: true, shown: 1 },
  });
});

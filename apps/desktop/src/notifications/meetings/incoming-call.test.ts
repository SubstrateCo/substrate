import { createIncomingCallAlert, type IncomingCall } from "./incoming-call.ts";
import { expect, test } from "bun:test";

const input = { organizationId: "workspace", ringId: "ring" };
const call = { id: "ring", expiresAt: Date.now() + 60_000 };

test("background attention is shown once and is retracted when the call resolves", async () => {
  let shown = 0;
  let dismissed = 0;
  const alert = createIncomingCallAlert({
    read: async () => call,
    show: () => {
      shown++;
      return () => {
        dismissed++;
      };
    },
  });
  await alert.set(input);
  expect(shown).toBe(0);
  alert.notify();
  alert.notify();
  expect(shown).toBe(1);
  await alert.set(null);
  expect(dismissed).toBe(1);
  alert.notify();
  expect(shown).toBe(1);
});

test("a late inbox response cannot revive a resolved call", async () => {
  let complete!: (call: IncomingCall | null) => void;
  let shown = false;
  const alert = createIncomingCallAlert({
    read: () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
    show: () => {
      shown = true;
      return () => {};
    },
  });
  const pending = alert.set(input);
  await alert.set(null);
  complete(call);
  expect(await pending).not.toBe(true);
  alert.notify();
  expect(shown).toBe(false);
});

test("expired and inaccessible calls do not raise desktop attention", async () => {
  for (const result of [null, { ...call, expiresAt: 1 }]) {
    let shown = false;
    const alert = createIncomingCallAlert({
      read: async () => result,
      show: () => {
        shown = true;
        return () => {};
      },
    });
    await alert.set(input);
    alert.notify();
    expect(shown).toBe(false);
    alert.clear();
  }
});

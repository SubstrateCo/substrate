import { createInstallPrompt } from "./install-prompt";
import { expect, mock, test } from "bun:test";

function installEvent() {
  return {
    preventDefault: mock(() => {}),
    prompt: mock(async () => {}),
  };
}

test("an existing install suppresses both the browser banner and our install action", async () => {
  const install = createInstallPrompt(async () => true);
  const event = installEvent();
  install.capture(event);
  expect(install.getSnapshot()).toBe(false);
  await install.refresh();
  expect(event.preventDefault).toHaveBeenCalledTimes(1);
  expect(install.getSnapshot()).toBe(false);
  await install.prompt();
  expect(event.prompt).not.toHaveBeenCalled();
});

test("an uninstalled app can prompt once after the installed-app check finishes", async () => {
  const install = createInstallPrompt(async () => false);
  const event = installEvent();
  install.capture(event);
  await install.refresh();
  expect(install.getSnapshot()).toBe(true);
  await install.prompt();
  await install.prompt();
  expect(event.prompt).toHaveBeenCalledTimes(1);
  expect(install.getSnapshot()).toBe(false);
});

test("a completed installation cannot be undone by an older pending check", async () => {
  let finish!: (installed: boolean) => void;
  const install = createInstallPrompt(() => new Promise((resolve) => (finish = resolve)));
  const refresh = install.refresh();
  install.markInstalled();
  finish(false);
  await refresh;
  const event = installEvent();
  install.capture(event);
  await install.prompt();
  expect(install.getSnapshot()).toBe(false);
  expect(event.prompt).not.toHaveBeenCalled();
});

test("returning to a browser tab hides its stale install offer after installation elsewhere", async () => {
  let installed = false;
  const install = createInstallPrompt(async () => installed);
  const event = installEvent();
  install.capture(event);
  await install.refresh();
  expect(install.getSnapshot()).toBe(true);
  installed = true;
  await install.refresh();
  expect(install.getSnapshot()).toBe(false);
  await install.prompt();
  expect(event.prompt).not.toHaveBeenCalled();
});

test("uninstalling permits a fresh install offer rather than keeping a permanent installed flag", async () => {
  let installed = true;
  const install = createInstallPrompt(async () => installed);
  await install.refresh();
  installed = false;
  await install.refresh();
  install.capture(installEvent());
  expect(install.getSnapshot()).toBe(true);
});

test("unsupported or failed detection does not prevent a first install", async () => {
  for (const read of [
    async () => undefined,
    async () => {
      throw new Error("Installed apps unavailable");
    },
  ]) {
    const install = createInstallPrompt(read);
    const event = installEvent();
    install.capture(event);
    await install.refresh();
    expect(install.getSnapshot()).toBe(true);
    await install.prompt();
    expect(event.prompt).toHaveBeenCalledTimes(1);
  }
});

test("a failed check cannot restore the install offer for a known installed app", async () => {
  const install = createInstallPrompt(async () => {
    throw new Error("Installed apps unavailable");
  });
  install.markInstalled();
  await install.refresh();
  const event = installEvent();
  install.capture(event);
  await install.prompt();
  expect(install.getSnapshot()).toBe(false);
  expect(event.prompt).not.toHaveBeenCalled();
});

test("an older empty result cannot overwrite a newer installed-app result", async () => {
  const pending: ((installed: boolean) => void)[] = [];
  const install = createInstallPrompt(() => new Promise((resolve) => pending.push(resolve)));
  const first = install.refresh();
  const second = install.refresh();
  pending[1]!(true);
  await second;
  pending[0]!(false);
  await first;
  const event = installEvent();
  install.capture(event);
  await install.prompt();
  expect(install.getSnapshot()).toBe(false);
  expect(event.prompt).not.toHaveBeenCalled();
});

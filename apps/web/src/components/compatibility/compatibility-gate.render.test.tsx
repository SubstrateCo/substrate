import "@/components/test-support";
import { apiProtocol, compatibilityPolicy } from "@substrate/contracts/compatibility";

import { Textarea } from "@/components/ui/textarea";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";

const { CompatibilityGate, DraftUpdateConsent } = await import("./compatibility-gate");
const { createCompatibilityController } = await import("@/api/compatibility/controller");
const { confirmDiscardDrafts, registerDraftSource } =
  await import("@/lib/navigation/unsaved-drafts");

afterEach(cleanup);

test("sign-out consent names the account and distinguishes device-wide saved drafts from copyable drafts", async () => {
  const stop = registerDraftSource({
    entries: () => [["conversation", "A saved draft"]],
    unsavedEntries: () => [],
  });
  try {
    const view = render(<DraftUpdateConsent />);
    let answer: Promise<boolean> | undefined;
    await act(async () => {
      answer = confirmDiscardDrafts("sign-out", "Alice (alice@example.test)");
    });
    const dialog = view.getByRole("dialog");
    expect(dialog.textContent).toContain("Alice (alice@example.test)");
    expect(dialog.textContent).toContain("all accounts");
    expect(dialog.textContent).toContain("including drafts not open here");
    expect(dialog.textContent).toContain(
      "Copy only includes message drafts loaded in this workspace.",
    );
    fireEvent.click(view.getByRole("button", { name: "Keep drafts" }));
    expect(await answer).toBe(false);
  } finally {
    stop();
  }
});

test("an unresolved startup check does not show a recovery dialog", async () => {
  const controller = createCompatibilityController(
    Object.assign(async () => Response.json(compatibilityPolicy), {
      preconnect: globalThis.fetch.preconnect,
    }),
  );
  const view = render(
    <CompatibilityGate controller={controller}>
      <span>Loading workspace</span>
    </CompatibilityGate>,
  );
  expect(view.queryByRole("dialog") === null).toBe(true);
  expect(view.queryByRole("button", { name: "Check again" }) === null).toBe(true);
  await act(async () => controller.check());
  expect(view.queryByRole("dialog") === null).toBe(true);
});

test("runtime recovery makes the workspace inert without replacing a composer or losing its draft", async () => {
  const controller = createCompatibilityController(
    Object.assign(async () => Response.json(compatibilityPolicy), {
      preconnect: globalThis.fetch.preconnect,
    }),
  );
  await controller.check();
  const view = render(
    <CompatibilityGate controller={controller}>
      <Textarea aria-label="Message draft" defaultValue="Unsent work" />
    </CompatibilityGate>,
  );
  const composer = view.getByRole("textbox", { name: "Message draft" });
  await act(async () => controller.block({ supportedProtocols: [apiProtocol + 1] }));
  expect(composer.closest("[inert]")).not.toBeNull();
  expect(composer.isConnected).toBe(true);
  expect(composer).toHaveProperty("value", "Unsent work");
  await act(async () => controller.check());
  expect(composer.closest("[inert]")).not.toBeNull();
  await act(async () => fireEvent.click(view.getByRole("button", { name: "Check again" })));
  expect(view.getByRole("textbox", { name: "Message draft" })).toBe(composer);
  expect(composer.closest("[inert]")).toBeNull();
  expect(composer).toHaveProperty("value", "Unsent work");
});

test("missing desktop safety bridges block interaction even when the server is compatible", async () => {
  const controller = createCompatibilityController(
    Object.assign(async () => Response.json(compatibilityPolicy), {
      preconnect: globalThis.fetch.preconnect,
    }),
  );
  await controller.check();
  const view = render(
    <CompatibilityGate controller={controller} desktopUnavailable>
      <Textarea aria-label="Message draft" defaultValue="Unsent work" />
    </CompatibilityGate>,
  );
  const composer = view.getByRole("textbox", { name: "Message draft", hidden: true });
  expect(composer.closest("[inert]")).not.toBeNull();
  expect(composer).toHaveProperty("value", "Unsent work");
  expect(view.getByRole("dialog").textContent).toContain("Desktop safety checks are unavailable");
  expect(view.queryByRole("button", { name: "Check again" })).toBeNull();
});

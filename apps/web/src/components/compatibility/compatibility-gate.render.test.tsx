import "@/components/test-support";
import { apiProtocol, compatibilityPolicy } from "@substrate/contracts/compatibility";

import { Textarea } from "@/components/ui/textarea";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";

const { CompatibilityGate } = await import("./compatibility-gate");
const { createCompatibilityController } = await import("@/api/compatibility/controller");

afterEach(cleanup);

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

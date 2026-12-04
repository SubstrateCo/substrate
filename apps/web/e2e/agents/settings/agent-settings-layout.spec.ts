import { decodeAvatarCode } from "@substrate/agent-avatars/config";

import { createAgent } from "../../test-support/agents/agent-work";
import { test, visit } from "../../test-support/fixtures";
import { captureScreenshot } from "../../test-support/screenshots";
import { expect, type Locator } from "@playwright/test";
import { z } from "zod";

const savedCatalog = z.object({
  data: z.object({ agents: z.array(z.object({ id: z.string(), avatar: z.string() })) }),
});

test("agent settings fill the agent pane beside their sections at desktop and narrow widths", async ({
  account,
  client,
}) => {
  const agent = await createAgent(account, "Release helper");
  const routine = await account.request.post("/api/v1/agent-work/routines", {
    data: {
      organizationId: account.organizationId,
      agentId: agent.id,
      name: "Morning brief",
      prompt: "Summarize open work.",
      cron: "0 9 * * 1-5",
      timezone: "UTC",
      enabled: true,
      destination: null,
    },
  });
  expect(routine.ok()).toBe(true);
  const user = await client(account);
  await visit(user, undefined, "/agents", { agentId: agent.id, settings: "overview" });
  const settings = user.page.getByRole("region", { name: "Agent settings", exact: true });
  const sections = settings.getByRole("navigation", { name: "Settings sections", exact: true });
  const box = async (locator: Locator) => {
    await locator.scrollIntoViewIfNeeded();
    await expect(locator).toBeVisible();
    const bounds = await locator.boundingBox();
    expect(bounds).not.toBeNull();
    return bounds!;
  };
  const withinSettings = async (controls: Locator[]) => {
    for (const control of controls) {
      const bounds = await box(control);
      const frame = await box(settings);
      expect(bounds.x).toBeGreaterThanOrEqual(frame.x);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(frame.x + frame.width);
    }
  };
  for (const width of [1440, 390]) {
    const phone = width === 390;
    // A phone lists the sections in a menu; wider screens show them as links.
    const menu = sections.getByRole("button", { name: /^Settings: / });
    const openSection = async (label: string) => {
      if (!phone) return sections.getByRole("link", { name: label, exact: true }).click();
      await menu.click();
      await user.page.getByRole("menuitem", { name: label, exact: true }).click();
    };
    await user.page.setViewportSize({ width, height: 900 });
    await visit(user, undefined, "/agents", { agentId: agent.id, settings: "overview" });
    const name = settings.getByLabel("Agent name", { exact: true });
    await expect(name).toHaveValue(agent.name);
    const current = phone ? menu : sections.getByRole("link", { name: "General", exact: true });
    if (phone) await expect(menu).toHaveText("Settings: General");
    else await expect(current).toHaveAttribute("aria-current", "page");
    const nav = await box(current);
    const field = await box(name);
    if (!phone) {
      // The sections sit beside the page, so settings use the agent pane's width.
      expect(nav.x + nav.width).toBeLessThan(field.x);
      expect((await box(settings)).width).toBeGreaterThan(900);
    } else expect(nav.y + nav.height).toBeLessThan(field.y);
    const model = settings.getByRole("button", { name: /^Model:/ });
    expect((await box(model)).y).toBeGreaterThan(field.y + field.height);
    await withinSettings([
      name,
      model,
      settings.getByRole("switch", { name: "Substrate guide" }),
      settings.getByRole("button", { name: `Delete ${agent.name}`, exact: true }),
    ]);

    await openSection("When it runs");
    const enabled = settings.getByRole("switch", { name: "Enabled", exact: true });
    const mention = settings.getByRole("switch", { name: "Mention", exact: true });
    await withinSettings([enabled, mention]);
    const enabledBox = await box(enabled);
    const mentionBox = await box(mention);
    expect(
      Math.abs(enabledBox.x + enabledBox.width - mentionBox.x - mentionBox.width),
    ).toBeLessThanOrEqual(2);
    await expect(
      settings.getByRole("heading", { name: "Working folder", exact: true }),
    ).toBeVisible();

    await openSection("Routines");
    const routineToggle = settings.getByRole("switch", {
      name: "Run Morning brief on schedule",
      exact: true,
    });
    await withinSettings([routineToggle]);
    const search = await box(
      settings.getByRole("searchbox", { name: "Search routines", exact: true }),
    );
    const add = await box(settings.getByRole("button", { name: "New routine", exact: true }));
    expect(Math.abs(search.y + search.height / 2 - add.y - add.height / 2)).toBeLessThanOrEqual(2);
  }
});

test("an agent's shape, colour and eyes save at once and stay after reload", async ({
  account,
  client,
}) => {
  const agent = await createAgent(account, "Release helper");
  const user = await client(account);
  await visit(user, undefined, "/agents", { agentId: agent.id, settings: "appearance" });
  const sheet = user.page.getByRole("region", { name: "Agent settings", exact: true });
  const bodies = sheet.getByRole("group", { name: "Shape", exact: true });
  const colours = sheet.getByRole("group", { name: "Colour", exact: true });
  await expect(bodies.getByRole("radio", { checked: true })).toHaveCount(1);
  await expect(colours.getByRole("radio", { checked: true })).toHaveCount(1);
  const body = bodies.getByRole("radio", { checked: false }).first();
  const colour = colours.getByRole("radio", { checked: false }).first();
  const bodyName = await body.getAttribute("aria-label");
  const colourName = await colour.getAttribute("aria-label");
  expect(bodyName).toBeTruthy();
  expect(colourName).toBeTruthy();
  const saved = (choice: Promise<unknown>) =>
    Promise.all([
      user.page.waitForResponse(
        (response) => response.url().endsWith("/api/v1/agents/actors/avatar") && response.ok(),
      ),
      choice,
    ]);
  await saved(body.click());
  await saved(colour.click());
  const eyeStyles = sheet.getByRole("group", { name: "Eyes", exact: true });
  const eyes = eyeStyles.getByRole("radio", { checked: false }).first();
  const eyesName = await eyes.getAttribute("aria-label");
  expect(eyesName).toBeTruthy();
  await saved(eyes.click());
  await colours.scrollIntoViewIfNeeded();
  await captureScreenshot(user.page, "agent-appearance-light");
  await user.page.emulateMedia({ colorScheme: "dark" });
  await captureScreenshot(user.page, "agent-appearance-dark");
  await user.page.reload();
  await expect(bodies.getByRole("radio", { name: bodyName!, exact: true })).toBeChecked();
  await expect(colours.getByRole("radio", { name: colourName!, exact: true })).toBeChecked();
  const catalog = await account.request.post("/api/v1/agents/list", { data: {} });
  expect(catalog.ok()).toBe(true);
  const { data } = savedCatalog.parse(await catalog.json());
  const look = decodeAvatarCode(data.agents.find((item) => item.id === agent.id)?.avatar ?? "");
  expect(look?.body).toBe(bodyName!.toLowerCase());
  expect(look?.color).toBe(colourName!.toLowerCase());
  expect(look?.eyes).toBe(eyesName!.toLowerCase());

  // Randomize saves a new look in one step.
  const before = data.agents.find((item) => item.id === agent.id)?.avatar;
  const [randomized] = await saved(
    sheet.getByRole("button", { name: "Randomize", exact: true }).click(),
  );
  const { avatar } = z.object({ avatar: z.string() }).parse(randomized.request().postDataJSON());
  expect(decodeAvatarCode(avatar)).not.toBeNull();
  expect(avatar).not.toBe(before);
});

test("a weekly routine saves its schedule and reopens with the same fields", async ({
  account,
  client,
}) => {
  const agent = await createAgent(account, "Release helper");
  const user = await client(account);
  await visit(user, undefined, "/agents", { agentId: agent.id, settings: "routines" });
  await user.page.getByRole("button", { name: "New routine", exact: true }).click();
  const editor = user.page.getByRole("dialog", { name: "New routine", exact: true });
  await editor.getByRole("textbox", { name: "Name", exact: true }).fill("Design digest");
  await editor
    .getByRole("textbox", { name: "What should it do?", exact: true })
    .fill("Summarize design reviews.");
  await editor.getByRole("radio", { name: "Weekly", exact: true }).click();
  await editor.getByRole("combobox", { name: "On", exact: true }).click();
  await user.page.getByRole("option", { name: "Wednesday", exact: true }).click();
  await editor.getByRole("combobox", { name: "At", exact: true }).click();
  await user.page.getByRole("option", { name: "10:30 AM", exact: true }).click();
  const time = await editor.getByRole("combobox", { name: "At", exact: true }).boundingBox();
  const zone = await editor.getByRole("combobox", { name: "Time zone", exact: true }).boundingBox();
  expect(time).not.toBeNull();
  expect(zone).not.toBeNull();
  expect(time!.y).toBe(zone!.y);
  await editor.getByRole("button", { name: "Create routine", exact: true }).click();
  await expect(editor).toHaveCount(0);
  await user.page.reload();
  const sheet = user.page.getByRole("region", { name: "Agent settings", exact: true });
  await sheet
    .getByRole("searchbox", { name: "Search routines", exact: true })
    .fill("Design digest");
  await expect(sheet.getByText("Every Wednesday at 10:30 AM", { exact: true })).toBeVisible();
  await sheet.getByRole("button", { name: "Edit Design digest", exact: true }).click();
  const saved = user.page.getByRole("dialog", { name: "Edit Design digest", exact: true });
  await expect(saved.getByRole("textbox", { name: "What should it do?", exact: true })).toHaveValue(
    "Summarize design reviews.",
  );
  await expect(saved.getByRole("combobox", { name: "On", exact: true })).toHaveText("Wednesday");
  await expect(saved.getByRole("combobox", { name: "At", exact: true })).toHaveText("10:30 AM");
});

import { createAgent } from "../../test-support/agents/agent-work";
import { test, visit } from "../../test-support/fixtures";
import { captureScreenshot } from "../../test-support/screenshots";
import { expect } from "@playwright/test";
import { z } from "zod";

const routineList = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      expiresAt: z.string().nullable(),
      maxRuns: z.number().nullable(),
      runsStarted: z.number(),
    }),
  ),
});

test("routine ending controls save durations, dates and run limits without extending a saved deadline", async ({
  account,
  client,
}) => {
  test.setTimeout(60_000);
  const agent = await createAgent(account);
  const user = await client(account);
  const page = user.page;
  const read = async () => {
    const response = await account.request.get(`/api/v1/agent-work/agents/${agent.id}/routines`, {
      params: { organizationId: account.organizationId },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return routineList.parse(await response.json()).data[0]!;
  };
  const chooseEnding = async (name: string) => {
    await page.getByRole("combobox", { name: "Ends", exact: true }).click();
    await page.getByRole("option", { name, exact: true }).click();
  };
  await visit(user, undefined, "/agents", { agentId: agent.id, settings: "routines" });
  await page.getByRole("button", { name: "New routine", exact: true }).click();
  let dialog = page.getByRole("dialog", { name: "New routine", exact: true });
  await dialog.getByRole("textbox", { name: "Name", exact: true }).fill("Bounded digest");
  await dialog
    .getByRole("textbox", { name: "What should it do?", exact: true })
    .fill("Summarize open threads.");
  await chooseEnding("After a duration");
  await dialog.getByRole("spinbutton", { name: "Number of days", exact: true }).fill("37");
  const beforeSave = Date.now();
  await dialog.getByRole("button", { name: "Create routine", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const saved = await read();
  expect(Date.parse(saved.expiresAt!) - beforeSave).toBeGreaterThanOrEqual(37 * 86_400_000);
  expect(Date.parse(saved.expiresAt!) - Date.now()).toBeLessThanOrEqual(37 * 86_400_000);

  await page.getByRole("button", { name: "Edit Bounded digest", exact: true }).click();
  dialog = page.getByRole("dialog", { name: "Edit Bounded digest", exact: true });
  await expect(dialog.getByRole("combobox", { name: "Ends", exact: true })).toHaveText("On a date");
  await dialog
    .getByRole("textbox", { name: "What should it do?", exact: true })
    .fill("Summarize decisions too.");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect((await read()).expiresAt).toBe(saved.expiresAt);

  await page.getByRole("button", { name: "Edit Bounded digest", exact: true }).click();
  await chooseEnding("After a run count");
  await dialog.getByRole("spinbutton", { name: "Maximum runs", exact: true }).fill("5");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(await read()).toMatchObject({ expiresAt: null, maxRuns: 5, runsStarted: 0 });
  await expect(page.getByText("0 of 5 runs started", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Edit Bounded digest", exact: true }).click();
  await chooseEnding("On a date or after a run count");
  await dialog.getByRole("button", { name: "End of this month", exact: true }).click();
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    await expect(dialog.getByRole("button", { name: "Last day", exact: true })).toBeVisible();
    expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
      true,
    );
    await captureScreenshot(page, `routine-ending-${viewport.width}`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const combined = await read();
  expect(combined.maxRuns).toBe(5);
  expect(Date.parse(combined.expiresAt!)).toBeGreaterThan(Date.now());

  await page.getByRole("button", { name: "Edit Bounded digest", exact: true }).click();
  await expect(dialog.getByRole("combobox", { name: "Ends", exact: true })).toHaveText(
    "On a date or after a run count",
  );
  await chooseEnding("Never");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(await read()).toMatchObject({ expiresAt: null, maxRuns: null, runsStarted: 0 });
});

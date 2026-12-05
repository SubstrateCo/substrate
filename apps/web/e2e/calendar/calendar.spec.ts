import { seedCalendar } from "../test-support/calendar";
import { test, visit, type Actor } from "../test-support/fixtures";
import { captureScreenshot } from "../test-support/screenshots";
import { expect, type Locator } from "@playwright/test";

async function setApps(actor: Actor, calendar: boolean) {
  const response = await actor.request.patch("/api/v1/organizations/apps", {
    data: {
      organizationId: actor.organizationId,
      enabledApps: [
        "messages",
        "contacts",
        "interactions",
        "agents",
        "files",
        "tasks",
        "crm",
        ...(calendar ? ["calendar"] : []),
      ],
    },
  });
  expect(response.ok(), "The fixture sets the organization's apps").toBe(true);
}

test("a disabled Calendar explains how to enable it, the owner enables it in apps, and a new user connects a calendar from the Calendar app's own settings", async ({
  account,
  client,
}) => {
  await setApps(account, false);
  const user = await client(account);
  const { page } = user;

  await test.step("a disabled Calendar explains how to enable it and the owner enables it in apps", async () => {
    await visit(user, undefined, "/calendar");
    await expect(
      page.getByRole("heading", { name: "Calendar is disabled", exact: true }),
    ).toBeVisible();
    await expect(
      page
        .getByRole("navigation", { name: "Apps", exact: true })
        .getByRole("link", { name: /^Calendar/ }),
    ).toHaveCount(0);

    await visit(user, undefined, "/calendar", { section: "settings" });
    await expect(
      page.getByRole("heading", { name: "Calendar is disabled", exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "View apps", exact: true })).toBeVisible();
    await visit(user, undefined, "/settings/organization/apps");
    const calendar = page
      .getByRole("region", { name: "Workspace apps", exact: true })
      .getByRole("switch", { name: "Calendar", exact: true });
    await expect(calendar).not.toBeChecked();
    await calendar.click();
    await expect(calendar).toBeChecked();
    await expect(
      page
        .getByRole("navigation", { name: "Apps", exact: true })
        .getByRole("link", { name: /^Calendar/ }),
    ).toBeVisible();
  });

  // A new user who just enabled Calendar has no calendars connected yet.
  await visit(user, undefined, "/settings/user");
  const settingsSections = page.getByRole("navigation", { name: "Settings sections", exact: true });
  await expect(settingsSections.getByRole("link", { name: "Profile", exact: true })).toBeVisible();
  await expect(settingsSections.getByRole("link", { name: "Calendars", exact: true })).toHaveCount(
    0,
  );

  const apps = page.getByRole("navigation", { name: "Apps", exact: true });
  await apps.getByRole("link", { name: /^Calendar/ }).click();
  await expect(page).toHaveURL(/\/calendar/);
  const notice = page.getByRole("status").filter({ hasText: "No calendars connected" });
  await expect(notice).toBeVisible();
  await notice.getByRole("link", { name: "Connect a calendar", exact: true }).click();
  await expect(page).toHaveURL(/section=settings/);
  const sections = page.getByRole("navigation", { name: "Calendar sections", exact: true });
  await expect(sections.getByRole("link", { name: "Settings", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(page.getByRole("heading", { name: "Calendar settings", exact: true })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "No calendars connected", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Connect Google account", exact: true }),
  ).toBeVisible();
  await captureScreenshot(page, "calendar-settings-empty");
  await sections.getByRole("link", { name: "Calendar", exact: true }).click();
  await expect(notice).toBeVisible();
});

test("calendar settings show each sync state and include the past year in view", async ({
  account,
  client,
}) => {
  await setApps(account, true);
  await seedCalendar(account, ["Team planning"]);
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/calendar", { section: "settings" });

  const customer = page.getByRole("listitem").filter({ hasText: "Customer meetings" });
  const team = page.getByRole("listitem").filter({ hasText: "Team planning" });
  await expect(customer.getByText(/^Last synced/)).toBeVisible();
  // The fixture starts at midnight UTC on Jan 1, 2020, which is Dec 31 west of UTC.
  await expect(customer.getByText(/Since \w+ \d+, 20(19|20)$/)).toBeVisible();
  // The fixture already reaches back past a year, so only the new calendar offers more history.
  await expect(customer.getByRole("button", { name: "Include the past year" })).toHaveCount(0);
  await expect(team.getByText("Waiting", { exact: true })).toBeVisible();
  await expect(team.getByText(/^Next sync imports events since/)).toBeVisible();
  const pastYear = team.getByRole("button", { name: "Include the past year", exact: true });
  await expect(pastYear).toBeVisible();
  await captureScreenshot(page, "calendar-settings-connected");

  await pastYear.click();
  const dialog = page.getByRole("dialog", { name: "Include the past year of Team planning?" });
  await expect(dialog).toBeVisible();
  await captureScreenshot(page, "calendar-settings-past-year-dialog");
  await dialog.getByRole("button", { name: "Include the past year", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(pastYear).toHaveCount(0);
  const yearAgo = new Date(Date.now() - 365 * 86_400_000).getFullYear();
  await expect(team.getByText(new RegExp(`Since \\w+ \\d+, ${yearAgo}$`))).toBeVisible();

  // The fixture account has no Google tokens, so the requested sync loses access and says so.
  await customer
    .getByRole("button", { name: "Actions for Customer meetings", exact: true })
    .click();
  await page.getByRole("menuitem", { name: "Sync now", exact: true }).click();
  await expect(customer.getByText("Not syncing", { exact: true })).toBeVisible();
  await expect(customer.getByText("Resumes after you reconnect Google.")).toBeVisible();
  // The account warns once and offers the one fix; adding calendars waits for access.
  const accountCard = page.getByRole("region").filter({ has: customer });
  const accessNotice = accountCard
    .getByRole("alert")
    .filter({ hasText: "Google stopped sharing these calendars" });
  await expect(accessNotice.getByRole("button", { name: "Reconnect Google" })).toBeVisible();
  await expect(accountCard.getByRole("button", { name: "Add calendars" })).toHaveCount(0);
  await captureScreenshot(page, "calendar-settings-reconnect-needed");

  // A reconnect that Google ended early says so in the account's one notice, not a second warning.
  await visit(user, undefined, "/calendar", { section: "settings", link: "failed" });
  await expect(page.getByRole("alert")).toHaveCount(1);
  await expect(
    accountCard.getByRole("alert").filter({ hasText: "Google didn’t finish connecting" }),
  ).toBeVisible();
  await captureScreenshot(page, "calendar-settings-reconnect-failed");

  // A reconnect that returned without restoring access does not claim success.
  await visit(user, undefined, "/calendar", { section: "settings", link: "connected" });
  await expect(
    accountCard
      .getByRole("alert")
      .filter({ hasText: "Google still isn’t sharing these calendars" }),
  ).toBeVisible();
  await expect(page.getByText(/account connected/)).toHaveCount(0);
  await captureScreenshot(page, "calendar-settings-reconnect-still-lost");

  await page
    .getByRole("navigation", { name: "Calendar sections", exact: true })
    .getByRole("link", { name: "Calendar", exact: true })
    .click();
  // The warning sits in the toolbar, so it never pushes the calendar down.
  const reconnect = page.getByRole("link", { name: "Reconnect calendar", exact: true });
  await expect(reconnect).toHaveAccessibleDescription(/needs to be reconnected/);
  // The sidebar keeps the calendar's name and describes its state.
  await expect(
    page.getByRole("checkbox", { name: "Customer meetings", exact: true }),
  ).toHaveAccessibleDescription("Reconnect needed");
  await captureScreenshot(page, "calendar-reconnect-banner");
  await reconnect.click();
  await expect(page).toHaveURL(/section=settings/);
});

async function columnEdges(columns: Locator) {
  return columns.locator(":scope > *").evaluateAll((elements) =>
    elements.map((element) => {
      const { left, right } = element.getBoundingClientRect();
      return { left, right };
    }),
  );
}

test("calendar history restores its view, month view persists and shares event selection, filtering, navigation and Today, and week columns stay aligned", async ({
  account,
  client,
}) => {
  await setApps(account, true);
  const saved = await seedCalendar(account);
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/calendar", { date: "2020-01-15" });
  const picker = page.getByRole("combobox", { name: "Calendar view", exact: true });

  await test.step("calendar history restores its original view and event dismissal preserves Forward", async () => {
    await expect(picker).toHaveText("Agenda");
    await expect(page).toHaveURL(/view=agenda/);
    await picker.click();
    await page.getByRole("option", { name: "Month", exact: true }).click();
    await expect(picker).toHaveText("Month");
    await page.goBack();
    await expect(picker).toHaveText("Agenda");
    await page.goForward();
    await expect(picker).toHaveText("Month");
    await page
      .getByRole("region", { name: "Month", exact: true })
      .getByRole("link", { name: /Pricing review/ })
      .click();
    const panel = page.getByRole("dialog", { name: "Event", exact: true });
    await expect(panel).toBeVisible();
    const length = await page.evaluate(() => history.length);
    await panel.getByRole("button", { name: "Close event", exact: true }).click();
    await expect(panel).toHaveCount(0);
    expect(await page.evaluate(() => history.length)).toBe(length);
    await page.goForward();
    await expect(panel.getByRole("heading", { name: "Pricing review", exact: true })).toBeVisible();
  });

  // The history step left Month as the remembered view. Return to Agenda, the fresh default,
  // so the month flow below proves its own Agenda -> Month change persists.
  await visit(user, undefined, "/calendar", { date: "2020-01-15" });
  await picker.click();
  await page.getByRole("option", { name: "Agenda", exact: true }).click();
  await visit(user, undefined, "/calendar", { date: "2020-01-15" });
  await expect(picker).toHaveText("Agenda");
  await picker.click();
  await expect(page.getByRole("option", { name: "Agenda", exact: true })).toBeVisible();
  await expect(page.getByRole("option", { name: "Week", exact: true })).toBeVisible();
  await captureScreenshot(page, "calendar-view-dropdown");
  await page.getByRole("option", { name: "Month", exact: true }).click();
  const month = page.getByRole("region", { name: "Month", exact: true });
  await expect(month).toBeVisible();
  await expect(page.getByRole("heading", { name: "January 2020", exact: true })).toBeVisible();
  const event = month.getByRole("link", { name: /Pricing review/ });
  await event.click();
  await expect(page).toHaveURL(new RegExp(`eventId=${saved.eventId}`));
  await expect(event).toHaveAttribute("aria-current", "page");
  const panel = page.getByRole("dialog", { name: "Event", exact: true });
  await expect(panel.getByRole("heading", { name: "Pricing review", exact: true })).toBeVisible();
  await captureScreenshot(page, "calendar-month-selected-event");
  await page.reload();
  await expect(month).toBeVisible();
  await expect(event).toHaveAttribute("aria-current", "page");
  await panel.getByRole("button", { name: "Close event", exact: true }).click();
  await visit(user, undefined, "/calendar", { date: "2020-01-15" });
  await expect(picker).toHaveText("Month");
  await expect(month).toBeVisible();
  await expect(event).toBeVisible();
  await page.reload();
  await expect(picker).toHaveText("Month");
  await expect(event).toBeVisible();
  const calendar = page.getByRole("checkbox", { name: "Customer meetings", exact: true });
  const pill = page.getByRole("group", { name: "Calendar is not Customer meetings", exact: true });
  await calendar.uncheck();
  await expect(event).toHaveCount(0);
  await expect(pill).toBeVisible();
  await pill.getByRole("button", { name: "Remove Calendar filter", exact: true }).click();
  await expect(pill).toHaveCount(0);
  await expect(calendar).toBeChecked();
  await expect(event).toBeVisible();
  await page.getByRole("button", { name: "Filter", exact: true }).click();
  await page.getByRole("option", { name: "Calendar", exact: true }).click();
  const option = page.getByRole("option", { name: "Customer meetings", exact: true });
  await expect(option).toHaveAttribute("aria-checked", "true");
  await option.click();
  await expect(pill).toBeVisible();
  await expect(calendar).not.toBeChecked();
  await expect(event).toHaveCount(0);
  await pill.getByRole("button", { name: "Calendar: Customer meetings", exact: true }).click();
  await expect(option).toHaveAttribute("aria-checked", "false");
  await page.keyboard.press("Escape");
  await calendar.check();
  await expect(pill).toHaveCount(0);
  await expect(event).toBeVisible();
  await page.getByRole("button", { name: "Next month", exact: true }).click();
  await expect(page.getByRole("heading", { name: "February 2020", exact: true })).toBeVisible();
  await expect(month.locator("time[datetime='2020-02-29']")).toBeVisible();
  await expect(event).toHaveCount(0);
  await page.getByRole("button", { name: "Previous month", exact: true }).click();
  await expect(event).toBeVisible();
  await page.getByRole("button", { name: "Today", exact: true }).click();
  await expect(page).not.toHaveURL(/date=/);
  await expect(month.locator("time[aria-current='date']")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Today", exact: true })).toBeDisabled();
  await visit(user, undefined, "/calendar", { view: "week", date: "2020-01-15" });
  await expect(picker).toHaveText("Week");
  await expect(month).toHaveCount(0);
  await page.getByRole("button", { name: "Next week", exact: true }).click();
  await expect(page).toHaveURL(/date=2020-01-22/);
  await page.getByRole("button", { name: "Today", exact: true }).click();
  await expect(page).not.toHaveURL(/date=/);

  await test.step("week columns stay aligned with the headings while scrolling and resizing", async () => {
    await visit(user, undefined, "/calendar", { date: "2020-01-15", view: "week" });
    // A non-overlay scrollbar makes a missing header gutter observable on every platform.
    await page.addStyleTag({
      content: "::-webkit-scrollbar { width: 16px; height: 16px; }",
    });
    const headings = page.getByTestId("week-day-headings");
    const allDay = page.getByTestId("week-all-day-columns");
    const timed = page.getByTestId("week-time-columns");
    const scroller = page.getByTestId("week-time-scroller");
    await expect(headings.locator(":scope > *")).toHaveCount(7);
    await expect(allDay.getByRole("link", { name: "Planning day", exact: true })).toBeVisible();
    const assertAligned = async () => {
      const expected = await columnEdges(headings);
      for (const band of [allDay, timed]) {
        const actual = await columnEdges(band);
        expect(actual).toHaveLength(7);
        actual.forEach((column, index) => {
          expect(Math.abs(column.left - expected[index]!.left)).toBeLessThan(1);
          expect(Math.abs(column.right - expected[index]!.right)).toBeLessThan(1);
        });
      }
    };

    expect(await scroller.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(
      true,
    );
    await expect(assertAligned).toPass();
    await captureScreenshot(page, "calendar-week-aligned-columns");
    const initialEdges = await columnEdges(timed);
    const initialScrollTop = await scroller.evaluate((element) => element.scrollTop);
    await scroller.evaluate((element) => {
      element.scrollTop = element.scrollTop > 0 ? 0 : element.scrollHeight;
    });
    await expect
      .poll(() => scroller.evaluate((element) => element.scrollTop))
      .not.toBe(initialScrollTop);
    await expect(assertAligned).toPass();
    expect(await columnEdges(timed)).toEqual(initialEdges);

    await page.setViewportSize({ width: 1000, height: 700 });
    await expect(assertAligned).toPass();
  });
});

test("an event opens beside the calendar from its link and shows what it recorded, and the contact links back to its meeting", async ({
  account,
  client,
}) => {
  await setApps(account, true);
  const saved = await seedCalendar(account);
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/calendar", { date: "2020-01-15" });
  await page.getByRole("link", { name: /Pricing review/ }).click();
  await expect(page).toHaveURL(new RegExp(`eventId=${saved.eventId}`));
  const panel = page.getByRole("dialog", { name: "Event", exact: true });
  await expect(panel.getByRole("heading", { name: "Pricing review", exact: true })).toBeVisible();
  const selectedRow = page.getByRole("link", { name: /Pricing review/ }).filter({
    has: page.getByText("Customer meetings", { exact: true }),
  });
  await page.getByRole("heading", { name: "Pricing review", exact: true }).hover();
  const selectedBackground = await selectedRow.evaluate(
    (element) => getComputedStyle(element).backgroundColor,
  );
  // The event sheet covers the row's center.
  await selectedRow.hover({ position: { x: 8, y: 8 } });
  await expect
    .poll(() => selectedRow.evaluate((element) => getComputedStyle(element).backgroundColor))
    .toBe(selectedBackground);
  await expect(panel.getByText("Recorded", { exact: true })).toBeVisible();
  const recorded = panel.getByRole("list", { name: "Recorded interactions", exact: true });
  await expect(recorded.getByRole("link", { name: "Jordan Lee", exact: true })).toHaveAttribute(
    "href",
    new RegExp(`recordId=${saved.contactEntityId}`),
  );
  await page.reload();
  await expect(panel.getByRole("heading", { name: "Pricing review", exact: true })).toBeVisible();
  await expect(panel.getByText("Recorded", { exact: true })).toBeVisible();
  await recorded.getByRole("link", { name: "Open interaction", exact: true }).click();
  const interaction = page.getByRole("dialog", { name: "Interaction", exact: true });
  await expect(interaction.getByRole("heading", { name: /with Jordan Lee$/ })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/calendar");
  expect(new URL(page.url()).searchParams.get("eventId")).toBe(saved.eventId);
  expect(new URL(page.url()).searchParams.get("record")).toBeTruthy();
  await interaction.getByRole("button", { name: "Close interaction", exact: true }).click();
  await expect(interaction).toHaveCount(0);
  expect(new URL(page.url()).searchParams.has("record")).toBe(false);
  await expect(panel.getByRole("heading", { name: "Pricing review", exact: true })).toBeVisible();
  await panel.getByRole("button", { name: "Close event", exact: true }).click();
  await expect(page).not.toHaveURL(/eventId=/);
  await expect(panel).toHaveCount(0);
  await page.getByRole("link", { name: /Private review/ }).click();
  await expect(page).toHaveURL(new RegExp(`eventId=${saved.privateEventId}`));
  await expect(panel.getByText("Skipped", { exact: true })).toBeVisible();
  await expect(panel.getByText("Private event", { exact: true })).toBeVisible();
  await expect(panel.getByRole("list", { name: "Recorded interactions", exact: true })).toHaveCount(
    0,
  );

  // A calendar interaction links back to its meeting from the contact.
  await visit(user, undefined, "/contacts", { recordId: saved.contactEntityId });
  const contact = page.getByRole("dialog", { name: "Contact", exact: true });
  await expect(contact.getByRole("heading", { name: "Jordan Lee", exact: true })).toBeVisible();
  const history = contact.getByRole("region", { name: "Interaction history", exact: true });
  await expect(history.getByText("From meeting:", { exact: true })).toBeVisible();
  const source = history.getByRole("link", { name: "Pricing review", exact: true });
  await expect(source).toHaveAttribute("href", new RegExp(`eventId=${saved.eventId}`));
  const meetings = contact.getByRole("region", { name: "Meetings", exact: true });
  const meeting = meetings.getByRole("link", { name: /Pricing review/ });
  await expect(meeting).toBeVisible();
  await expect(meeting).toHaveAttribute("href", new RegExp(`eventId=${saved.eventId}`));
  await expect(meetings.getByRole("link", { name: /Private review/ })).toHaveCount(0);
  await source.click();
  await expect(page).toHaveURL(new RegExp(`eventId=${saved.eventId}`));
  await expect(panel.getByRole("heading", { name: "Pricing review", exact: true })).toBeVisible();
  await expect(panel.getByText("Recorded", { exact: true })).toBeVisible();
  await page.goBack();
  await expect(contact.getByRole("heading", { name: "Jordan Lee", exact: true })).toBeVisible();
  await meetings.getByRole("link", { name: /Pricing review/ }).click();
  await expect(page).toHaveURL(new RegExp(`eventId=${saved.eventId}`));
  await expect(panel.getByRole("heading", { name: "Pricing review", exact: true })).toBeVisible();
});

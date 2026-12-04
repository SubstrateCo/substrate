import { createCrm } from "../../../../server/integration/test-support/crm";
import { Mailpit } from "../../../../server/integration/test-support/mailpit";
import { conversation, inviteMember, type Actor } from "../../test-support/fixtures";
import {
  startLayoutShiftAudit,
  type AuditCoverage,
} from "../../test-support/measurement/layout-shifts";
import { test } from "../../test-support/workspace-fixtures";
import { expect, type Locator, type Page } from "@playwright/test";
import { z } from "zod";

test.skip(
  !["before", "after"].includes(process.env.LAYOUT_SHIFT_AUDIT_PHASE ?? ""),
  "Opt in with LAYOUT_SHIFT_AUDIT_PHASE=before or after; this is a cold-network discovery audit",
);

interface AuditRoute {
  path: string;
  heading?: string | RegExp;
  ready?: (page: Page) => Locator;
  public?: boolean;
  standalone?: boolean;
  fixture?: "reset" | "invitation" | "sharing";
}

const routes: AuditRoute[] = [
  { path: "/", heading: "Your team’s connected workspace", public: true },
  { path: "/login", heading: "Sign in", public: true },
  { path: "/signup", heading: "Create your account", public: true },
  { path: "/forgot-password", heading: "Reset your password", public: true },
  { path: "/reset-password", heading: "Choose a new password", public: true, fixture: "reset" },
  { path: "/verify-email", heading: "Verify your email", public: true },
  { path: "/download", heading: /^(Open Substrate|Substrate for desktop)$/, public: true },
  { path: "/organizations", heading: "Choose a workspace", standalone: true },
  { path: "/onboarding", heading: "Choose a workspace", standalone: true },
  { path: "/setup/complete", heading: "Your workspace is ready", standalone: true },
  {
    path: "/accept-invitation/$invitationId",
    ready: (page) => page.getByRole("button", { name: "Accept invitation", exact: true }),
    standalone: true,
    fixture: "invitation",
  },
  {
    path: "/accept-sharing/$invitationId",
    ready: (page) => page.getByRole("checkbox"),
    standalone: true,
    fixture: "sharing",
  },
  {
    path: "/messages",
    ready: (page) => page.getByRole("complementary", { name: "Conversations", exact: true }),
  },
  {
    path: "/notifications",
    ready: (page) => page.getByRole("region", { name: "Inbox", exact: true }),
  },
  { path: "/agents", heading: "Create your first agent" },
  { path: "/contacts", heading: "Contacts" },
  { path: "/contacts?section=companies", heading: "Companies" },
  { path: "/interactions", heading: "Interaction dashboard" },
  { path: "/interactions?section=timeline", heading: "Interaction timeline" },
  { path: "/interactions?section=people", heading: "People" },
  { path: "/interactions?section=companies", heading: "Companies" },
  { path: "/tasks", heading: "No projects yet" },
  { path: "/crm", heading: "Deals" },
  { path: "/crm?section=settings", heading: "CRM settings" },
  { path: "/calendar", heading: "No calendars connected" },
  { path: "/calendar?section=settings", heading: "Calendar settings" },
  { path: "/tables", heading: "No tables yet" },
  { path: "/interfaces", heading: "Interfaces" },
  { path: "/settings/user", heading: "Profile" },
  { path: "/settings/user/preferences", heading: "Preferences" },
  { path: "/settings/user/notifications", heading: "Notifications" },
  { path: "/settings/user/invitations", heading: "Your invitations" },
  { path: "/settings/organization", heading: "General" },
  { path: "/settings/organization/members", heading: "Members" },
  { path: "/settings/organization/invitations", heading: "Invitations" },
  { path: "/settings/organization/apps", heading: "Apps" },
  { path: "/settings/organization/sharing", heading: "External collaboration" },
  { path: "/settings/organization/conversations", heading: "Conversations" },
];

const searchName = "Layout audit contact";

async function searchInteraction(page: Page) {
  const input = page.getByRole("combobox", { name: "Search workspace", exact: true });
  if (!(await input.isVisible()))
    await page
      .getByRole("navigation", { name: "Apps", exact: true })
      .getByRole("button", { name: "Search", exact: true })
      .click();
  await input.fill(searchName);
  const panel = page.getByRole("region", { name: "Workspace search", exact: true });
  await expect(
    panel.getByRole("link", { name: `Contact: ${searchName}`, exact: true }),
  ).toBeVisible({ timeout: 30_000 });
  await panel.getByRole("tab", { name: "Channels", exact: true }).click();
  await expect(panel.getByText(`No results for “${searchName}”`, { exact: true })).toBeVisible({
    timeout: 30_000,
  });
}

async function tokenPath(route: AuditRoute, account: Actor, sender: Actor) {
  if (route.fixture === "invitation") {
    const invitation = await inviteMember(sender, account.email);
    return `/accept-invitation/${invitation.id}`;
  }
  if (route.fixture === "sharing") {
    const channel = await conversation(sender, [account.email]);
    const response = await account.request.get("/api/v1/messaging/sharing/inbox", {
      params: { organizationId: account.organizationId },
    });
    expect(response.ok(), "The invited account can load its real sharing invitation").toBe(true);
    const { data } = z
      .object({ data: z.array(z.object({ id: z.string(), conversationId: z.string() })) })
      .parse(await response.json());
    const invitation = data.find((item) => item.conversationId === channel.id);
    expect(invitation, "The audited collaboration invitation exists").toBeDefined();
    return `/accept-sharing/${invitation!.id}`;
  }
  if (route.fixture === "reset") {
    const response = await account.request.post("/api/auth/request-password-reset", {
      data: {
        email: account.email,
        redirectTo: `${process.env.PLAYWRIGHT_BASE_URL}/reset-password`,
      },
    });
    expect(response.ok(), "The reset token is issued by the real auth API").toBe(true);
    const link = await new Mailpit(account.request).link(
      account.email,
      "Reset your Substrate password",
      "/api/auth/reset-password",
    );
    // Resolve the real email link through the API before measuring the renderer.
    const resolved = await account.request.get(link);
    const destination = new URL(resolved.url());
    expect(destination.pathname).toBe("/reset-password");
    expect(destination.searchParams.get("token")).toBeTruthy();
    return `${destination.pathname}${destination.search}`;
  }
  return route.path;
}

for (const viewport of [
  { name: "mobile", width: 390, height: 844 },
  { name: "desktop", width: 1440, height: 900 },
]) {
  test.describe(`layout shift audit ${viewport.name}`, () => {
    test.use({
      viewport: { width: viewport.width, height: viewport.height },
      hasTouch: viewport.name === "mobile",
      isMobile: viewport.name === "mobile",
    });
    for (const route of routes) {
      test(`${route.path} cold load and safe interaction`, async ({
        account,
        actors,
        client,
        page: publicPage,
      }, testInfo) => {
        test.setTimeout(120_000);
        const coverage: AuditCoverage = {
          route: route.path,
          readiness: false,
          interaction: "not reached",
          complete: false,
          error: null,
        };
        const page = route.public ? publicPage : (await client(account)).page;
        const audit = await startLayoutShiftAudit(page);
        try {
          if (!route.public && !route.standalone) {
            const apps = await account.request.patch("/api/v1/organizations/apps", {
              data: {
                organizationId: account.organizationId,
                enabledApps: [
                  "messages",
                  "contacts",
                  "interactions",
                  "agents",
                  "tasks",
                  "crm",
                  "calendar",
                  "tables",
                  "interfaces",
                ],
              },
            });
            expect(apps.ok(), "All optional apps are enabled for the audit owner").toBe(true);
            await createCrm(account, { action: "createContact", displayName: searchName });
          }
          const path = await tokenPath(route, account, actors.sender);
          const target = new URL(path, process.env.PLAYWRIGHT_BASE_URL);
          if (!route.public && !route.standalone)
            target.searchParams.set("workspaceId", account.organizationId);
          const response = await page.goto(target.toString(), {
            timeout: 60_000,
            waitUntil: "domcontentloaded",
          });
          expect(response?.ok(), "The page document loads successfully").toBe(true);
          await expect(page).toHaveURL(
            (url) => url.pathname.replace(/\/$/, "") === target.pathname.replace(/\/$/, ""),
            { timeout: 45_000 },
          );
          await expect(
            route.ready?.(page) ??
              page.getByRole("heading", { name: route.heading!, exact: true }).first(),
          ).toBeVisible({ timeout: 45_000 });
          await audit.settle();
          await expect(
            page.getByRole("heading", {
              name: /couldn.t load|unavailable|something went wrong|not found|isn.t available/i,
            }),
            "A loading error or inaccessible invitation is not successful route coverage",
          ).toHaveCount(0);
          coverage.readiness = true;
          await audit.mark("post-load");
          if (!route.public && !route.standalone) {
            coverage.interaction = "workspace search, results and Channels tab";
            await audit.mark("interaction: search and tab");
            await searchInteraction(page);
            await audit.settle();
            await audit.mark("interaction: close search");
            await page.keyboard.press("Escape");
            await expect(
              page.getByRole("region", { name: "Workspace search", exact: true }),
            ).toBeHidden();
          } else if (route.fixture === "sharing") {
            coverage.interaction = "toggle history acknowledgement without accepting";
            await audit.mark("interaction: acknowledgement");
            await page.getByRole("checkbox").check();
            await expect(page.getByRole("checkbox")).toBeChecked();
            await page.getByRole("checkbox").uncheck();
          } else {
            const input =
              route.fixture === "reset"
                ? page.getByLabel("New password", { exact: true })
                : page.getByRole("textbox").first();
            if (await input.isVisible()) {
              coverage.interaction = "edit form draft without submitting";
              await audit.mark("interaction: form draft");
              await input.fill(route.path === "/signup" ? "Layout audit" : account.email);
              await expect(input).not.toHaveValue("");
            } else {
              coverage.interaction = "keyboard focus only; no safe stateful control on this view";
              await audit.mark("interaction: keyboard focus");
              await page.keyboard.press("Tab");
            }
          }
          await audit.settle();
          coverage.complete = true;
        } catch (error) {
          coverage.error = error instanceof Error ? error.message : String(error);
          throw error;
        } finally {
          await audit.attach(testInfo, coverage);
        }
      });
    }
  });
}

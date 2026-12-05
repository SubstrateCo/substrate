import { coreAppIds } from "@substrate/contracts/apps";

import { result } from "../../../../server/integration/test-support/api";
import { createCrm, readCrm } from "../../../../server/integration/test-support/crm";
import { test } from "../../test-support/workspace-fixtures";
import { atEachViewport, phoneAndDesktop } from "../viewports";
import { expect, type APIResponse, type Page } from "@playwright/test";

async function holdResponse(page: Page, matches: (url: URL) => boolean) {
  const ready = Promise.withResolvers<APIResponse>();
  const release = Promise.withResolvers<void>();
  const errors: string[] = [];
  await page.route(matches, async (route) => {
    try {
      const response = await route.fetch({ timeout: 30_000 });
      ready.resolve(response);
      await release.promise;
      await route.fulfill({ response });
    } catch (error) {
      // A realtime refresh can cancel an older held request.
      errors.push(error instanceof Error ? error.message : String(error));
    }
  });
  return {
    ready: ready.promise,
    errors,
    async close() {
      release.resolve();
      await page.unrouteAll({ behavior: "wait" });
    },
  };
}

function holdTimeline(page: Page, entityId: string, mode: "participants" | "linked") {
  return holdResponse(
    page,
    (url) =>
      url.pathname === "/api/v1/crm/timeline" &&
      url.searchParams.get("entityId") === entityId &&
      url.searchParams.get("mode") === mode &&
      !url.searchParams.has("beforeEntityId"),
  );
}

async function painted(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
  });
}

test("company body waits for its real initial attachments", async ({
  account,
  client,
}, testInfo) => {
  // Seed every viewport's company before any page opens, so none arrives live.
  const companies = new Map<number, { entityId: string }>();
  for (const viewport of phoneAndDesktop)
    companies.set(
      viewport.width,
      await createCrm(account, {
        action: "createCompany",
        name: `Attachment readiness customer at ${viewport.width}px`,
      }),
    );
  await atEachViewport("record timeline", async (viewport) => {
    const name = `Attachment readiness customer at ${viewport.width}px`;
    const company = companies.get(viewport.width)!;
    const { page } = await client(account);
    await page.setViewportSize(viewport);
    const held = await holdResponse(
      page,
      (url) => url.pathname === `/api/v1/files/attachments/records/${company.entityId}`,
    );
    const sheet = page.getByRole("dialog", { name: "Company", exact: true });
    try {
      await page.goto(
        `/contacts?section=companies&workspaceId=${account.organizationId}&recordId=${company.entityId}`,
        {
          waitUntil: "domcontentloaded",
        },
      );
      expect(
        await result<unknown[]>(await held.ready),
        "The real record has no attachments",
      ).toEqual([]);
      await expect(
        sheet.getByRole("status", { name: "Loading companies", exact: true }),
      ).toBeVisible();
      for (const heading of [name, "Attachments", "Discussion"]) {
        await expect(sheet.getByRole("heading", { name: heading, exact: true })).toHaveCount(0);
      }
      await page.waitForTimeout(700);
      await expect(
        sheet.getByRole("status", { name: "Loading companies", exact: true }),
      ).toBeVisible();
    } finally {
      await held.close();
      await testInfo.attach("held-attachment-errors", {
        body: JSON.stringify(held.errors),
        contentType: "application/json",
      });
    }
    await expect(sheet.getByRole("heading", { name, exact: true })).toBeVisible();
    await expect(
      sheet.getByRole("status", { name: "Loading attachments", exact: true }),
    ).toHaveCount(0);
    await expect(sheet.getByText(/Drop files here, or choose Attach files/)).toBeVisible();
    const discussion = sheet.getByRole("heading", { name: "Discussion", exact: true });
    await expect(discussion).toBeAttached();
    await painted(page);
    const first = await discussion.boundingBox();
    await page.waitForTimeout(700);
    const settled = await discussion.boundingBox();
    expect(first).not.toBeNull();
    expect(settled).not.toBeNull();
    await testInfo.attach("attachments-discussion-geometry", {
      body: JSON.stringify({ viewport, first, settled }, null, 2),
      contentType: "application/json",
    });
    expect(
      Math.abs(first!.y - settled!.y),
      "The empty attachment note does not move Discussion",
    ).toBeLessThanOrEqual(1);
  });
});

for (const kind of ["company", "deal"] as const) {
  test(`${kind} waits for its real ${kind === "company" ? "empty" : "populated"} timeline`, async ({
    account,
    client,
  }, testInfo) => {
    const enabled = await account.request.patch("/api/v1/organizations/apps", {
      data: {
        organizationId: account.organizationId,
        enabledApps: [...coreAppIds, "tasks", "crm"],
      },
    });
    expect(enabled.ok()).toBe(true);
    // Seed every viewport's records before any page opens, so none arrive live.
    const seeds = new Map<
      number,
      { entityId: string; summary: string | undefined; interactionId: string | undefined }
    >();
    for (const viewport of phoneAndDesktop) {
      const suffix = ` at ${viewport.width}px`;
      const company = await createCrm(account, {
        action: "createCompany",
        name: `Timeline layout customer${suffix}`,
      });
      let entityId = company.entityId;
      let summary: string | undefined;
      let interactionId: string | undefined;
      if (kind === "deal") {
        const stages = await result<{ id: string }[]>(await readCrm(account, "pipeline"));
        const deal = await createCrm(account, {
          action: "createDeal",
          title: `Timeline layout deal${suffix}`,
          companyEntityId: company.entityId,
          stageId: stages[0]!.id,
        });
        entityId = deal.entityId;
        const contact = await createCrm(account, {
          action: "createContact",
          displayName: `Timeline participant${suffix}`,
        });
        summary = `Confirmed the rollout budget${suffix}.`;
        const interaction = await createCrm(account, {
          action: "createInteraction",
          participants: [contact.entityId],
          kind: "call",
          occurredAt: new Date().toISOString(),
          summary,
        });
        interactionId = interaction.entityId;
        await result(
          await account.request.post("/api/v1/context/record-links", {
            data: {
              organizationId: account.organizationId,
              entityId,
              otherEntityId: interactionId,
            },
          }),
        );
      }
      seeds.set(viewport.width, { entityId, summary, interactionId });
    }
    await atEachViewport("record timeline", async (viewport) => {
      const suffix = ` at ${viewport.width}px`;
      const { entityId, summary, interactionId } = seeds.get(viewport.width)!;
      const { page } = await client(account);
      await page.setViewportSize(viewport);
      const held = await holdTimeline(
        page,
        entityId,
        kind === "company" ? "participants" : "linked",
      );
      const sheet = page.getByRole("dialog", {
        name: kind === "company" ? "Company" : "Deal",
        exact: true,
      });
      const name =
        kind === "company" ? `Timeline layout customer${suffix}` : `Timeline layout deal${suffix}`;
      try {
        await page.goto(
          `${kind === "company" ? "/contacts?section=companies" : "/crm?section=deals"}&workspaceId=${account.organizationId}&recordId=${entityId}`,
          { waitUntil: "domcontentloaded" },
        );
        const rows = await result<{ entityId: string }[]>(await held.ready);
        if (kind === "company") expect(rows, "The real company timeline is empty").toEqual([]);
        else expect(rows.map((row) => row.entityId)).toContain(interactionId);
        const loading = sheet.getByRole("status", {
          name: `Loading ${kind === "company" ? "companies" : "deals"}`,
          exact: true,
        });
        await expect(loading).toBeVisible();
        await expect(sheet.getByRole("heading", { name, exact: true })).toHaveCount(0);
        await expect(sheet.getByRole("heading", { name: "Attachments", exact: true })).toHaveCount(
          0,
        );
        // The loading state must still hold 700 ms into the held request, so no timeout
        // fallback shows a partial body.
        await page.waitForTimeout(700);
        await expect(loading).toBeVisible();
      } finally {
        await held.close();
        await testInfo.attach("held-timeline-errors", {
          body: JSON.stringify(held.errors),
          contentType: "application/json",
        });
      }
      await expect(sheet.getByRole("heading", { name, exact: true })).toBeVisible();
      const timeline = sheet.getByRole("region", {
        name: "Customer interaction timeline",
        exact: true,
      });
      if (summary)
        await expect(
          timeline.getByRole("link", { name: `Open interaction: ${summary}`, exact: true }),
        ).toBeVisible();
      else
        await expect(
          timeline.getByText("No interactions in this view", { exact: true }),
        ).toBeVisible();
      await expect(
        sheet.getByRole("status", { name: "Loading customer interactions", exact: true }),
      ).toHaveCount(0);
      const attachments = sheet.getByRole("heading", { name: "Attachments", exact: true });
      await expect(attachments).toBeAttached();
      await painted(page);
      const first = await attachments.boundingBox();
      await page.waitForTimeout(700);
      const settled = await attachments.boundingBox();
      expect(first).not.toBeNull();
      expect(settled).not.toBeNull();
      await testInfo.attach("timeline-attachments-geometry", {
        body: JSON.stringify({ viewport, first, settled }, null, 2),
        contentType: "application/json",
      });
      expect(
        Math.abs(first!.y - settled!.y),
        "Attachments stay in their first content-frame position",
      ).toBeLessThanOrEqual(1);
    });
  });
}

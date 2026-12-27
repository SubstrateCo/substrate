import {
  createContactRecord,
  writeContactRecord,
} from "../../../../server/integration/test-support/contacts";
import { visit } from "../../test-support/fixtures";
import { requestsOf } from "../../test-support/measurement/request-measurement";
import { test } from "../../test-support/workspace-fixtures";
import { expect } from "@playwright/test";

for (const intent of [false, true]) {
  test(`record sheet ${intent ? "intent reuses resolver and detail reads" : "cold opening retains its required reads"}`, async ({
    account,
    client,
  }) => {
    const contact = await createContactRecord(account, {
      action: "createContact",
      displayName: "Prefetch contact",
    });
    const company = await createContactRecord(account, {
      action: "createCompany",
      name: "Prefetch company",
    });
    expect(
      (
        await writeContactRecord(account, {
          action: "setAffiliation",
          contactEntityId: contact.entityId,
          companyEntityId: company.entityId,
          isPrimary: true,
        })
      ).ok(),
    ).toBe(true);
    const user = await client(account);
    const { page } = user;
    const measured = requestsOf(user);
    await visit(user, undefined, "/contacts", { recordId: contact.entityId });
    const contactSheet = page.getByRole("dialog", { name: "Contact", exact: true });
    const target = contactSheet
      .getByRole("link", { name: "Prefetch company", exact: true })
      .first();
    await expect(target).toBeVisible();
    await measured.take("setup");
    if (intent) {
      await Promise.all([
        page.waitForResponse(
          (response) =>
            new URL(response.url()).pathname === "/api/v1/contacts/company" && response.ok(),
        ),
        target.hover(),
      ]);
    }
    const beforeClick = await measured.take("intent");
    await target.evaluate((element) => {
      element.addEventListener("click", () => performance.mark("record-open-click"), {
        once: true,
      });
      const observer = new MutationObserver(() => {
        const heading = [...document.querySelectorAll('[role="dialog"] :is(h1,h2,h3)')].find(
          (node) => node.textContent === "Prefetch company" && node.getClientRects().length > 0,
        );
        if (!heading) return;
        performance.mark("record-open-ready");
        observer.disconnect();
      });
      observer.observe(document.body, { childList: true, subtree: true });
    });
    const start = Date.now();
    await target.click();
    const sheet = page.getByRole("dialog", { name: "Company", exact: true });
    await expect(
      sheet.getByRole("heading", { name: "Prefetch company", exact: true }),
    ).toBeVisible();
    const openingMs = Date.now() - start;
    const readyMs = await page.evaluate(
      () =>
        performance.measure("record-opening", "record-open-click", "record-open-ready").duration,
    );
    const afterClick = await measured.take("opening");
    await test.info().attach("record-opening-summary", {
      contentType: "application/json",
      body: JSON.stringify({ intent, openingMs, readyMs, beforeClick, afterClick }),
    });
    const resolver = "POST /api/v1/context/record-labels";
    const detail = "GET /api/v1/contacts/company";
    if (intent) {
      expect(beforeClick).toEqual([detail, resolver]);
      expect(afterClick).not.toContain(resolver);
      expect(afterClick).not.toContain(detail);
    } else {
      expect(beforeClick).toEqual([]);
      expect(afterClick.filter((path) => path === resolver || path === detail)).toEqual([
        detail,
        resolver,
      ]);
    }
    const companyFields = "GET /api/v1/objects/field-availability?objectKey=company";
    expect(afterClick.filter((path) => path.includes("/field-availability"))).toEqual([
      companyFields,
    ]);
    expect(beforeClick.length + afterClick.filter((path) => path !== companyFields).length).toBe(
      10,
    );
    // Opening must still load section data; prefetch never mounts hidden detail views.
    expect(afterClick).toContain("GET /api/v1/context/related");
    await sheet.getByRole("button", { name: "Close company", exact: true }).click();
    await expect(
      contactSheet.getByRole("heading", { name: "Prefetch contact", exact: true }),
    ).toBeVisible();
    await measured.take("return");
    await target.click();
    await expect(
      sheet.getByRole("heading", { name: "Prefetch company", exact: true }),
    ).toBeVisible();
    // Private field access and relations are rechecked after the sheet unmounts.
    expect(await measured.take("warm-revisit")).toEqual([
      companyFields,
      "GET /api/v1/objects/relations",
    ]);
  });
}

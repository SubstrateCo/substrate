import { concurrently, rejected, result } from "../test-support/api";
import { createCrm, readCrm } from "../test-support/crm";
import { appOrigin } from "../test-support/environment";
import { test } from "../test-support/fixtures";
import { provisionWorkspaceSession } from "../test-support/organizations";
import { expect } from "@playwright/test";
import { randomUUID } from "node:crypto";

test("a new organization uses contacts and interactions with no optional app enabled", async ({
  actors: { owner: sharedOwner },
}) => {
  const suffix = randomUUID();
  const { id } = await provisionWorkspaceSession(
    sharedOwner.request,
    `Core contacts ${suffix}`,
    `core-contacts-${suffix}`,
    { enableOptionalApps: false },
  );
  const owner = { ...sharedOwner, organizationId: id };
  const organizationId = id;
  const post = (path: string, data: Record<string, string | boolean | Record<string, string>>) =>
    owner.request.post(path, { headers: { origin: appOrigin }, data: { organizationId, ...data } });
  try {
    expect(
      await result(
        await owner.request.get("/api/v1/organizations/apps", { params: { organizationId } }),
      ),
    ).toEqual({
      organizationId,
      enabledApps: ["messages", "contacts", "interactions", "agents", "files"],
    });

    const contact = await createCrm(owner, { action: "createContact", displayName: "Ada Park" });
    await createCrm(owner, {
      action: "addIdentifier",
      contactEntityId: contact.entityId,
      type: "email",
      value: "ada@example.com",
    });
    await createCrm(owner, {
      action: "updateContact",
      entityId: contact.entityId,
      notes: "Prefers email",
    });
    const interaction = await createCrm(owner, {
      action: "createInteraction",
      participants: [contact.entityId],
      kind: "call",
      occurredAt: "2026-11-12T12:00:00.000Z",
      summary: "Intro call",
    });

    await concurrently(
      async () =>
        expect(
          await result(await readCrm(owner, "contact", { entityId: contact.entityId })),
        ).toMatchObject({ profile: { displayName: "Ada Park", notes: "Prefers email" } }),
      async () =>
        expect(await result(await readCrm(owner, "contacts"))).toMatchObject([
          { contact: { entityId: contact.entityId } },
        ]),
      async () =>
        expect(
          await result(
            await owner.request.get("/api/v1/contacts/candidates", {
              params: { organizationId, type: "email", value: "ada@example.com" },
            }),
          ),
        ).toMatchObject([{ entityId: contact.entityId }]),
      async () => {
        const activity = await result<{ items: { action: string }[] }>(
          await owner.request.get("/api/v1/context/activity", {
            params: { organizationId, entityId: contact.entityId },
          }),
        );
        expect(activity.items.map((item) => item.action)).toContain("created");
      },
      async () =>
        expect(
          await result(await readCrm(owner, "interactions", { contactEntityId: contact.entityId })),
        ).toMatchObject([{ entityId: interaction.entityId, summary: "Intro call" }]),
      async () =>
        expect(
          (
            await owner.request.get("/api/v1/context/interactions/record", {
              params: { organizationId, entityId: interaction.entityId },
            })
          ).ok(),
        ).toBe(true),
    );

    const channel = await result<{ id: string }>(
      await post("/api/v1/messaging/conversations", { kind: "channel", name: "Leads" }),
    );
    const message = await result<{ id: string }>(
      await post("/api/v1/messaging/messages", {
        conversationId: channel.id,
        body: "New lead: Ben Ode",
      }),
    );
    const lead = await result<{ entityId: string; entityType: string }>(
      await post("/api/v1/contacts/from-message", {
        messageId: message.id,
        requestId: randomUUID(),
        consentToRecordAudience: true,
        fields: { displayName: "Ben Ode" },
      }),
    );
    expect(lead.entityType).toBe("contact");
    expect(
      await result(await readCrm(owner, "contact", { entityId: lead.entityId })),
    ).toMatchObject({
      profile: { displayName: "Ben Ode" },
    });

    // Companies are core; deals belong to the CRM app, which this organization has off.
    const company = await result<{ entityId: string }>(
      await post("/api/v1/contacts/companies/mutations", { action: "createCompany", name: "Co" }),
    );
    expect(
      await result(await readCrm(owner, "company", { entityId: company.entityId })),
    ).toMatchObject({ company: { name: "Co" } });
    await rejected(await readCrm(owner, "pipeline"));
  } finally {
    const activated = await sharedOwner.request.post("/api/auth/organization/set-active", {
      headers: { origin: appOrigin },
      data: { organizationId: sharedOwner.organizationId },
    });
    expect(activated.ok()).toBe(true);
  }
});

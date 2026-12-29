import { billingView } from "@substrate/contracts/billing";

import { setOrganizationBilling } from "../test-support/billing";
import { appOrigin } from "../test-support/environment";
import { test, type Actor } from "../test-support/fixtures";
import { provisionWorkspaceSession } from "../test-support/organizations";
import { expect } from "@playwright/test";
import { randomUUID } from "node:crypto";

/** A new workspace that no API request has resolved yet, so no server has cached it. */
async function freshWorkspace(actor: Actor) {
  const suffix = randomUUID();
  const { id } = await provisionWorkspaceSession(
    actor.request,
    `Billing ${suffix}`,
    `billing-${suffix}`,
  );
  return id;
}

async function restoreActive(actor: Actor) {
  const activated = await actor.request.post("/api/auth/organization/set-active", {
    headers: { origin: appOrigin },
    data: { organizationId: actor.organizationId },
  });
  expect(activated.ok()).toBe(true);
}

test("a locked workspace answers 402 to workspace routes and still shows its billing", async ({
  actors: { outsider },
}) => {
  try {
    const organizationId = await freshWorkspace(outsider);
    setOrganizationBilling(organizationId, "locked");
    const params = { organizationId };
    const current = await outsider.request.get("/api/v1/organizations/current", { params });
    expect(current.status()).toBe(402);
    expect((await current.json()).error.code).toBe("BILLING_REQUIRED");
    const billing = await outsider.request.get("/api/v1/billing", { params });
    expect(billing.status()).toBe(200);
    expect(billingView.parse((await billing.json()).data)).toMatchObject({
      state: "locked",
      owner: true,
      seats: 1,
    });
  } finally {
    await restoreActive(outsider);
  }
});

test("a complimentary workspace is open", async ({ actors: { outsider } }) => {
  try {
    const organizationId = await freshWorkspace(outsider);
    setOrganizationBilling(organizationId, "complimentary");
    const params = { organizationId };
    expect((await outsider.request.get("/api/v1/organizations/current", { params })).status()).toBe(
      200,
    );
    const billing = await outsider.request.get("/api/v1/billing", { params });
    expect(billingView.parse((await billing.json()).data).state).toBe("complimentary");
  } finally {
    await restoreActive(outsider);
  }
});

test("a new workspace starts a 14-day trial that every member can read and only the owner pays", async ({
  actors: { owner, member, outsider },
}) => {
  const params = { organizationId: owner.organizationId };
  expect((await member.request.get("/api/v1/organizations/current", { params })).status()).toBe(
    200,
  );
  const read = async (actor: Actor) => {
    const response = await actor.request.get("/api/v1/billing", { params });
    expect(response.status()).toBe(200);
    return billingView.parse((await response.json()).data);
  };
  const [asOwner, asMember] = await Promise.all([read(owner), read(member)]);
  expect(asOwner).toMatchObject({
    state: "trial",
    billingSetUp: false,
    owner: true,
    seats: 2,
    lockedAt: null,
  });
  expect(asMember).toMatchObject({ state: "trial", billingSetUp: false, owner: false, seats: 2 });
  const daysLeft =
    (Date.parse(asOwner.trialEndsAt!) - Date.parse(asOwner.serverNow)) / (24 * 60 * 60_000);
  expect(daysLeft).toBeGreaterThan(13);
  expect(daysLeft).toBeLessThanOrEqual(14);
  // Billing is organization scoped like every workspace route.
  expect((await outsider.request.get("/api/v1/billing", { params })).status()).toBe(403);
});

test("only the owner opens a payment page, also while the workspace is locked", async ({
  actors: { owner, member, outsider },
}) => {
  const open = (actor: Actor, organizationId: string) =>
    actor.request.post("/api/v1/billing/session", {
      headers: { origin: appOrigin },
      data: { organizationId, returnURL: "https://attacker.example" },
    });
  const asMember = await open(member, owner.organizationId);
  expect(asMember.status()).toBe(403);
  expect((await asMember.json()).error.code).toBe("FORBIDDEN");
  try {
    const organizationId = await freshWorkspace(outsider);
    setOrganizationBilling(organizationId, "locked");
    // The lock does not stop the owner. This server has no Stripe keys: the expected failure.
    const locked = await open(outsider, organizationId);
    expect(locked.status()).toBe(409);
    expect((await locked.json()).error).toMatchObject({
      code: "CONFLICT",
      userMessage: "Payments are not set up on this server.",
    });
  } finally {
    await restoreActive(outsider);
  }
});

test("only the owner deletes a workspace, also while it is locked", async ({
  actors: { owner, member, outsider },
}) => {
  const remove = (actor: Actor, organizationId: string) =>
    actor.request.post("/api/auth/organization/delete", {
      headers: { origin: appOrigin },
      data: { organizationId },
    });
  expect((await remove(member, owner.organizationId)).status()).toBe(403);
  try {
    const organizationId = await freshWorkspace(outsider);
    setOrganizationBilling(organizationId, "locked");
    expect((await remove(outsider, organizationId)).status()).toBe(200);
    const listed = await outsider.request.get("/api/auth/organization/list");
    expect(
      (await listed.json()).map((organization: { id: string }) => organization.id),
    ).not.toContain(organizationId);
  } finally {
    await restoreActive(outsider);
  }
});

test("the Stripe webhook needs a signature and answers without a session or origin", async ({
  request,
}) => {
  const body = JSON.stringify({ id: "evt_1", type: "invoice.paid", data: { object: {} } });
  const unsigned = await request.post("/api/webhooks/stripe", { data: body });
  expect(unsigned.status()).toBe(400);
  // Signed or not, a server without Stripe keys accepts no event.
  const signed = await request.post("/api/webhooks/stripe", {
    data: body,
    headers: { "stripe-signature": "t=1,v1=0000" },
  });
  expect(signed.status()).toBe(404);
});

import { billingNoteMaxLength } from "@substrate/contracts/billing";
import type { OperatorIdentity, OperatorOrganizationDetail } from "@substrate/contracts/operator";

import { setOrganizationBilling } from "../test-support/billing";
import { appOrigin } from "../test-support/environment";
import { setOperatorRole, test } from "./fixtures";
import { expect, type APIRequestContext, type APIResponse } from "@playwright/test";

const root = "/api/v1/operator";
const organizationPath = (id: string) => `${root}/organizations/${id}`;
const headers = { origin: appOrigin };

async function detail(request: APIRequestContext, id: string) {
  const response = await request.get(organizationPath(id));
  expect(response.status(), await response.text()).toBe(200);
  const body: { data: OperatorOrganizationDetail } = await response.json();
  return body.data;
}

async function forbidden(response: APIResponse) {
  expect(response.status()).toBe(403);
  expect((await response.json()).error.code).toBe("FORBIDDEN");
}

test("operator APIs require a session, including billing mutations", async ({ request }) => {
  for (const path of [
    `${root}/me`,
    `${root}/organizations?query=private`,
    organizationPath("private"),
  ]) {
    const response = await request.get(path);
    expect(response.status()).toBe(401);
  }
  for (const action of ["comp", "uncomp"]) {
    const response = await request.post(`${organizationPath("private")}/${action}`, {
      headers,
      data: {
        expectedUserId: "not-signed-in",
        ...(action === "comp" ? { until: null, note: "Unauthorized" } : { note: "Unauthorized" }),
      },
    });
    expect(response.status()).toBe(401);
  }
});

test("an organization admin is not a platform operator", async ({
  actors: { owner, member },
  workspace,
}) => {
  const [target] = await workspace(owner, member);
  const members = await owner.request.get("/api/auth/organization/list-members", {
    params: { organizationId: target.organizationId },
  });
  expect(members.status()).toBe(200);
  const body: { members: { id: string; user: { email: string } }[] } = await members.json();
  const membership = body.members.find((row) => row.user.email === member.email);
  expect(membership).toBeDefined();
  const promoted = await owner.request.post("/api/auth/organization/update-member-role", {
    headers,
    data: { organizationId: target.organizationId, memberId: membership!.id, role: "admin" },
  });
  expect(promoted.status()).toBe(200);
  const session = await member.request.get("/api/auth/get-session");
  expect(session.status()).toBe(200);
  const { user }: { user: { id: string } } = await session.json();
  await forbidden(await member.request.get(`${root}/me`));
  await forbidden(
    await member.request.get(`${root}/organizations`, { params: { query: target.organizationId } }),
  );
  await forbidden(await member.request.get(organizationPath(target.organizationId)));
  for (const action of ["comp", "uncomp"]) {
    await forbidden(
      await member.request.post(`${organizationPath(target.organizationId)}/${action}`, {
        headers,
        data: {
          expectedUserId: user.id,
          ...(action === "comp"
            ? { until: null, note: "Admin attempt" }
            : { note: "Admin attempt" }),
        },
      }),
    );
  }
});

test("revoking the operator role denies the existing authenticated session immediately", async ({
  operator,
  actors: { owner },
  workspace,
}) => {
  const [target] = await workspace(owner);
  await detail(operator.request, target.organizationId);
  setOperatorRole(operator.email, "user");
  await forbidden(await operator.request.get(`${root}/me`));
  await forbidden(await operator.request.get(organizationPath(target.organizationId)));
  for (const action of ["comp", "uncomp"]) {
    await forbidden(
      await operator.request.post(`${organizationPath(target.organizationId)}/${action}`, {
        headers,
        data: {
          expectedUserId: operator.id,
          ...(action === "comp"
            ? { until: null, note: "Stale session" }
            : { note: "Stale session" }),
        },
      }),
    );
  }
});

test("billing writes reject a switched operator account and an omitted expected account", async ({
  operator,
  operatorAccount,
  actors: { owner },
  workspace,
}) => {
  const other = await operatorAccount();
  expect(other.id).not.toBe(operator.id);
  const [target] = await workspace(owner);
  const path = organizationPath(target.organizationId);
  for (const action of ["comp", "uncomp"]) {
    if (action === "uncomp") {
      const granted = await other.request.post(`${path}/comp`, {
        headers,
        data: { expectedUserId: other.id, until: null, note: "Grant before account switch" },
      });
      expect(granted.status()).toBe(200);
    }
    const before = await detail(other.request, target.organizationId);
    const data =
      action === "comp" ? { until: null, note: "Switched account" } : { note: "Switched account" };
    await forbidden(
      await other.request.post(`${path}/${action}`, {
        headers,
        data: { expectedUserId: operator.id, ...data },
      }),
    );
    expect(await detail(other.request, target.organizationId)).toEqual(before);

    const omitted = await other.request.post(`${path}/${action}`, { headers, data });
    expect(omitted.status()).toBe(400);
    expect(await detail(other.request, target.organizationId)).toEqual(before);
  }
});

test.describe("second-factor admission", () => {
  test.use({ operatorMfa: false });

  test("operators can discover enrollment state but cannot read or change billing before MFA", async ({
    operator,
    actors: { owner },
    workspace,
  }) => {
    const [target] = await workspace(owner);
    const me = await operator.request.get(`${root}/me`);
    expect(me.status()).toBe(200);
    const identity: { data: OperatorIdentity } = await me.json();
    expect(identity.data).toMatchObject({
      role: "operator",
      twoFactorEnabled: false,
      mfaVerified: false,
    });
    await forbidden(await operator.request.get(organizationPath(target.organizationId)));
    await forbidden(
      await operator.request.post(`${organizationPath(target.organizationId)}/comp`, {
        headers,
        data: { expectedUserId: operator.id, until: null, note: "No second factor" },
      }),
    );
    await operator.verifyMfa();
    await detail(operator.request, target.organizationId);
    const signedOut = await operator.request.post("/api/auth/sign-out", { headers });
    expect(signedOut.status()).toBe(200);
    const signedIn = await operator.request.post("/api/auth/sign-in/email", {
      headers,
      data: { email: operator.email, password: operator.password },
    });
    expect(signedIn.status()).toBe(200);
    expect(await signedIn.json()).toMatchObject({ twoFactorRedirect: true });
    expect((await operator.request.get(organizationPath(target.organizationId))).status()).toBe(
      401,
    );
    await operator.verifyMfa();
    await detail(operator.request, target.organizationId);
  });
});

test("comp and uncomp require a trusted mutation origin and leave no audit on rejection", async ({
  operator,
  actors: { owner },
  workspace,
}) => {
  const [target] = await workspace(owner);
  for (const origin of [undefined, "https://attacker.example"]) {
    for (const action of ["comp", "uncomp"]) {
      await forbidden(
        await operator.request.post(`${organizationPath(target.organizationId)}/${action}`, {
          headers: origin ? { origin } : {},
          data: {
            expectedUserId: operator.id,
            ...(action === "comp"
              ? { until: null, note: "Wrong origin" }
              : { note: "Wrong origin" }),
          },
        }),
      );
    }
  }
  const unchanged = await detail(operator.request, target.organizationId);
  expect(unchanged.billing.complimentary).toBe(false);
  expect(unchanged.history).toEqual([]);
});

test("malformed dates and missing, blank, or oversized reasons cannot change billing", async ({
  operator,
  actors: { owner },
  workspace,
}) => {
  const [target] = await workspace(owner);
  const path = organizationPath(target.organizationId);
  for (const data of [
    { until: "not-a-date", note: "Invalid" },
    { until: "2099-02-30T12:00:00Z", note: "Invalid" },
    { until: "2099-01-01", note: "Invalid" },
    { until: "2000-01-01T00:00:00Z", note: "Expired" },
    { until: null },
    { until: null, note: " \n\t " },
    { until: null, note: "x".repeat(billingNoteMaxLength + 1) },
    { until: null, note: "Forged actor", operatorUserId: "someone-else" },
  ]) {
    const response = await operator.request.post(`${path}/comp`, {
      headers,
      data: { expectedUserId: operator.id, ...data },
    });
    expect(response.status(), JSON.stringify(data)).toBe(400);
  }
  for (const data of [{}, { note: " " }, { note: "x".repeat(billingNoteMaxLength + 1) }]) {
    const response = await operator.request.post(`${path}/uncomp`, {
      headers,
      data: { expectedUserId: operator.id, ...data },
    });
    expect(response.status()).toBe(400);
  }
  const unchanged = await detail(operator.request, target.organizationId);
  expect(unchanged.billing.complimentary).toBe(false);
  expect(unchanged.history).toEqual([]);
});

test("an operator with no memberships can comp a locked workspace and uncomp starts a fresh 14-day trial", async ({
  operator,
  actors: { owner },
  workspace,
}) => {
  const [target] = await workspace(owner);
  setOrganizationBilling(target.organizationId, "locked");
  const memberships = await operator.request.get("/api/auth/organization/list");
  expect(memberships.status()).toBe(200);
  expect(await memberships.json()).toEqual([]);
  const path = organizationPath(target.organizationId);
  expect((await detail(operator.request, target.organizationId)).billing.state).toBe("locked");
  const lookup = await operator.request.get(`${root}/organizations`, {
    params: { query: target.organizationId },
  });
  expect(lookup.status()).toBe(200);
  expect((await lookup.json()).data.organizations).toContainEqual(
    expect.objectContaining({ id: target.organizationId }),
  );

  const until = new Date(Date.now() + 30 * 24 * 60 * 60_000).toISOString();
  const comp = await operator.request.post(`${path}/comp`, {
    headers,
    data: { expectedUserId: operator.id, until, note: "  Customer support grant  " },
  });
  expect(comp.status()).toBe(200);
  const granted = await detail(operator.request, target.organizationId);
  expect(granted.billing).toMatchObject({
    state: "complimentary",
    complimentary: true,
    complimentaryUntil: until,
    complimentaryNote: "Customer support grant",
    lockedAt: null,
  });
  expect(granted.history).toEqual([
    expect.objectContaining({
      operatorEmail: operator.email,
      action: "comp",
      reason: "Customer support grant",
    }),
  ]);

  const before = Date.now();
  const uncomp = await operator.request.post(`${path}/uncomp`, {
    headers,
    data: { expectedUserId: operator.id, note: "Grant ended" },
  });
  expect(uncomp.status()).toBe(200);
  const after = Date.now();
  const removed = await detail(operator.request, target.organizationId);
  expect(removed.billing).toMatchObject({
    state: "trial",
    complimentary: false,
    complimentaryUntil: null,
    lockedAt: null,
  });
  const trialEnd = Date.parse(removed.billing.trialEndsAt!);
  const trialDuration = 14 * 24 * 60 * 60_000;
  expect(trialEnd).toBeGreaterThanOrEqual(before + trialDuration);
  expect(trialEnd).toBeLessThanOrEqual(after + trialDuration);
  expect(removed.history).toHaveLength(2);
  expect(removed.history).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ action: "comp", reason: "Customer support grant" }),
      expect.objectContaining({
        operatorEmail: operator.email,
        action: "uncomp",
        reason: "Grant ended",
      }),
    ]),
  );
});

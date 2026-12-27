import { AccessDeniedError } from "@substrate/database";

import type { ScopeDependencies } from "../../shared/scope/scope";
import { appFixture, createClientApp, createTestScopes, scopeFixture } from "../../test-support";
import { expect, test } from "bun:test";

test("device catalog and enabled apps read only the delegated organization and enforce epoch/revocation", async () => {
  const installationId = crypto.randomUUID();
  const deviceId = crypto.randomUUID();
  let revoked = false;
  const calls: string[] = [];
  const dependencies = appFixture();
  // SAFETY: this boundary test invokes only the catalog replacement below.
  const emptyDevice = {} as Awaited<
    ReturnType<ScopeDependencies["repositories"]["forDeviceSession"]>
  >;
  dependencies.scopes = createTestScopes({
    api: { getSession: async () => null, getActiveMemberRole: async () => ({ role: "owner" }) },
    repositories: {
      authenticateDevice: async () => {
        if (revoked) throw new AccessDeniedError();
        // SAFETY: only authenticated principal fields used by scope resolution are relevant here.
        return { id: deviceId, userId: "owner", installationId, runtimeEpoch: 1 } as Awaited<
          ReturnType<NonNullable<ScopeDependencies["repositories"]["authenticateDevice"]>>
        >;
      },
      forDeviceSession: async (identity) => {
        calls.push(identity.organizationId);
        if (identity.organizationId !== "granted") throw new AccessDeniedError();
        return {
          ...emptyDevice,
          catalog: async () => ({
            agents: [],
            organizations: [{ id: "granted", name: "Granted" }],
            runSettings: [],
          }),
        };
      },
      forSession: async (identity) => {
        if (identity.organizationId !== "granted") throw new AccessDeniedError();
        const base = scopeFixture().repositories;
        return {
          ...base,
          organizations: {
            ...base.organizations,
            apps: async () => ({ organizationId: "granted", enabledApps: [] }),
          },
        };
      },
    },
  });
  const app = createClientApp(dependencies);
  for (const route of ["agents/host/catalog", "organizations/host/apps"]) {
    const read = (org: string, epoch = 1) =>
      app.request(`/api/v1/${route}?organizationId=${org}`, {
        headers: {
          authorization: `Bearer sda_${"a".repeat(43)}`,
          "X-Substrate-Runtime-Epoch": String(epoch),
        },
      });
    expect((await read("granted")).status).toBe(200);
    expect((await read("other")).status).toBe(404);
    const before = calls.length;
    expect((await read("granted", 2)).status).toBe(403);
    expect(calls.length).toBe(before);
    revoked = true;
    expect((await read("granted")).status).toBe(404);
    revoked = false;
  }
});

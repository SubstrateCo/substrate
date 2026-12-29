import type { RealtimeHint } from "@substrate/contracts/realtime";
import { organizationApps, organizationBilling } from "@substrate/database/schema";
import type { Database } from "@substrate/database/trusted";

import { environment } from "../environment";
import { MailDeliveryError } from "../mail/errors";
import type { MailService } from "../mail/service";
import type { RateLimiter } from "../shared/rate-limit/types";
import { withSecurityContext } from "../shared/security/events";
import { ServiceError } from "../shared/service-result";
import { createAuthPublisher } from "./realtime/publisher";
import { createAuth } from "./server";
import { APIError } from "better-auth/api";
import { expect, spyOn, test } from "bun:test";
import { Effect } from "effect";

async function fixture(
  mail: Partial<MailService> = {},
  rateLimiter: RateLimiter = {
    consume: async () => ({ allowed: true, retryAfterSeconds: 0 }),
  },
  // SAFETY: Most hook tests never execute database operations; write tests provide a database stub.
  db = {} as Database,
) {
  const hints: RealtimeHint[] = [];
  const invitationChanges: { organizationId: string; email: string }[] = [];
  const purged: string[] = [];
  const publish = async <T>(committed: { result: T; hints: RealtimeHint[] }) => {
    hints.push(...committed.hints);
    return committed.result;
  };
  const unexpectedMail = () =>
    Effect.fail(new MailDeliveryError({ cause: new Error("Hook tests must not send mail.") }));
  const auth = createAuth({
    blockedEmailDomains: ["mailinator.com", "gmail.tmpeml.com"],
    rateLimiter,
    analytics: { identifyUser: () => {}, identifyOrganization: () => {} },
    db,
    mail: {
      resetPassword: unexpectedMail,
      passwordChanged: () => Effect.void,
      verifyEmail: unexpectedMail,
      organizationInvitation: unexpectedMail,
      sharingInvitation: unexpectedMail,
      ...mail,
    },
    publish,
    invalidateDevice: () => {},
    realtime: {
      ...createAuthPublisher(db, publish),
      publishInvitationChange: async ({ invitation }) => {
        invitationChanges.push(invitation);
      },
    },
    calendarSync: { trigger: () => {} },
    organizationPurge: {
      purge: async (organizationId) => {
        purged.push(organizationId);
        return { objectsRemoved: true };
      },
    },
  });
  const context = await auth.$context;
  return {
    options: auth.options,
    context,
    hints,
    invitationChanges,
    purged,
    handler: auth.handler,
  };
}

test("new accounts reject blocked email domains but allow mainstream and work email", async () => {
  const { options } = await fixture();
  const before = options.databaseHooks.user.create.before;
  const user = {
    id: "new-user",
    name: "Alice",
    email: "alice@mailinator.com",
    emailVerified: false,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  for (const email of [
    "alice@mailinator.com",
    "Alice@MAIL.Mailinator.Com",
    "alice@gmail.tmpeml.com",
  ]) {
    expect(before({ ...user, email })).rejects.toMatchObject({
      status: "FORBIDDEN",
      body: { code: "EMAIL_DOMAIN_NOT_ALLOWED" },
    });
  }
  for (const email of ["alice@gmail.com", "alice@yahoo.com", "alice@company.test"]) {
    expect(await before({ ...user, email })).toMatchObject({ data: { email } });
  }
});

test("the signup blocklist does not reject profile updates for existing users", async () => {
  const { options } = await fixture();
  expect(
    await options.databaseHooks.user.update.before({
      name: "Alice",
      email: "alice@mailinator.com",
    }),
  ).toMatchObject({
    data: { name: "Alice", email: "alice@mailinator.com" },
  });
});

test("auth admission failure returns native 503 without touching the database", async () => {
  const { handler } = await fixture(
    {},
    {
      consume: async () => {
        throw new ServiceError("SERVICE_UNAVAILABLE", "Rate limiting is unavailable.");
      },
    },
  );
  const response = await handler(new Request(`${environment.apiURL}/api/auth/ok`));
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({
    message: "Sign-in is temporarily unavailable. Try again shortly.",
  });
});

test("auth quota exhaustion preserves its native 429 response and cooldown", async () => {
  const { handler } = await fixture(
    {},
    {
      consume: async () => ({ allowed: false, retryAfterSeconds: 17 }),
    },
  );
  const response = await handler(new Request(`${environment.apiURL}/api/auth/ok`));
  expect(response.status).toBe(429);
  expect(response.headers.get("X-Retry-After")).toBe("17");
});

test.each(["resetPassword", "verifyEmail"] as const)(
  "%s email failures are logged without rejecting the auth callback",
  async (kind) => {
    const failure = new Error("SMTP unavailable");
    const send = () => Effect.fail(new MailDeliveryError({ cause: failure }));
    const { options } = await fixture({ [kind]: send });
    const report = spyOn(console, "error").mockImplementation(() => {});
    try {
      const input = {
        user: {
          id: "alice",
          name: "Alice",
          email: "alice@example.test",
          emailVerified: false,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        url: "https://api.example.test/auth?token=secret",
        token: "secret",
      };
      const callback =
        kind === "resetPassword"
          ? options.emailAndPassword.sendResetPassword
          : options.emailVerification.sendVerificationEmail;
      const result = await callback(input);
      expect(result).toBeUndefined();
      expect(report.mock.calls).toEqual([
        [
          kind === "resetPassword" ? "Password reset email failed" : "Verification email failed",
          "MailDeliveryError",
        ],
      ]);
    } finally {
      report.mockRestore();
    }
  },
);

test("an invitation email failure is logged and does not turn the saved invitation into an API error", async () => {
  const { options, context, invitationChanges } = await fixture();
  const plugin = options.plugins.find((plugin) => plugin.id === "organization");
  if (!plugin) throw new Error("Organization plugin missing");
  expect(plugin.options.organizationHooks).not.toHaveProperty("afterCreateInvitation");
  const request = new Request("https://api.example.test/api/auth/organization/invite-member");
  const invitation = {
    id: "invitation",
    organizationId: "org",
    email: "alice@example.test",
    status: "pending" as const,
    role: "member",
    inviterId: "owner",
    expiresAt: new Date(),
    createdAt: new Date(),
  };
  const report = spyOn(console, "error").mockImplementation(() => {});
  try {
    await plugin.options.sendInvitationEmail(
      {
        ...invitation,
        invitation,
        organization: { id: "org", name: "Workspace", slug: "workspace", createdAt: new Date() },
        inviter: {
          id: "membership",
          organizationId: "org",
          userId: "owner",
          role: "owner",
          createdAt: new Date(),
          user: {
            id: "owner",
            name: "Owner",
            email: "owner@example.test",
            emailVerified: true,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        },
      },
      request,
    );
    const input = {
      headers: new Headers(),
      request,
      path: "/organization/invite-member",
      context: { ...context, returned: invitation },
    };
    const result = await options.hooks.after(input);
    expect(result).toBeUndefined();
    expect(report.mock.calls).toEqual([["Invitation email failed", "MailDeliveryError"]]);
    expect(invitationChanges).toEqual([{ organizationId: "org", email: "alice@example.test" }]);
  } finally {
    report.mockRestore();
  }
});

test("password reset publishes a valid user hint instead of a bulk-update count", async () => {
  const sent: string[] = [];
  const { options, hints } = await fixture({
    passwordChanged: (to) => Effect.sync(() => void sent.push(to)),
  });
  const after = options.databaseHooks.account.update.after;
  await after(1);
  expect(hints).toEqual([]);

  await options.emailAndPassword.onPasswordReset({
    user: {
      id: "alice",
      name: "Alice",
      email: "alice@example.test",
      emailVerified: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  });
  expect(hints).toEqual([{ audience: ["user", "alice"], domain: "session" }]);
  expect(sent).toEqual(["alice@example.test"]);
});

test("password changes require revoking other sessions even when the client opts out", async () => {
  const { options, context } = await fixture();
  const body = {
    currentPassword: "old-password",
    newPassword: "new-password",
    revokeOtherSessions: false,
  };
  const input = {
    path: "/change-password",
    context,
    headers: new Headers({ origin: environment.trustedOrigins[0]! }),
  };
  Object.assign(input, { body });
  await options.hooks.before(input);
  expect(body.revokeOtherSessions).toBe(true);
});

test("only successful password changes send a security email and refresh the owner's sessions", async () => {
  const sent: string[] = [];
  const { options, context, hints } = await fixture({
    passwordChanged: (to) => Effect.sync(() => void sent.push(to)),
  });
  const after = (returned: APIError | { user: { id: string; email: string }; token: string }) => {
    const input = {
      path: "/change-password",
      context: { ...context, returned },
      headers: new Headers(),
    };
    return options.hooks.after(input);
  };
  await after(new APIError("BAD_REQUEST", { message: "Invalid password" }));
  expect(sent).toEqual([]);
  expect(hints).toEqual([]);
  await after({ user: { id: "alice", email: "alice@example.test" }, token: "new-session" });
  expect(sent).toEqual(["alice@example.test"]);
  expect(hints).toEqual([{ audience: ["user", "alice"], domain: "session" }]);
});

test("password-change email failure does not fail a completed password change or expose secrets", async () => {
  const { options, context, hints } = await fixture({
    passwordChanged: () =>
      Effect.fail(new MailDeliveryError({ cause: new Error("SMTP unavailable") })),
  });
  const report = spyOn(console, "error").mockImplementation(() => {});
  try {
    const input = {
      path: "/change-password",
      context: {
        ...context,
        returned: { user: { id: "alice", email: "alice@example.test" }, token: "secret-session" },
      },
      headers: new Headers(),
    };
    await options.hooks.after(input);
    expect(report.mock.calls).toEqual([["Password change email failed", "MailDeliveryError"]]);
    expect(hints).toEqual([{ audience: ["user", "alice"], domain: "session" }]);
  } finally {
    report.mockRestore();
  }
});

test("account row updates still notify their owner and empty results do not publish", async () => {
  const { options, hints } = await fixture();
  const after = options.databaseHooks.account.update.after;
  const account = { id: "credential", userId: "alice" };
  await after(account);
  expect(hints).toEqual([{ audience: ["user", "alice"], domain: "session" }]);

  hints.length = 0;
  await after(0);
  await after(null);
  expect(hints).toEqual([]);
});

test("completed session and account hooks log safe facts and preserve realtime hints", async () => {
  const { options, hints } = await fixture();
  const lines: string[] = [];
  await withSecurityContext(
    { requestId: "auth-hooks" },
    async () => {
      const now = new Date();
      const session = {
        id: "session-a",
        userId: "alice",
        token: "private-session-token",
        createdAt: now,
        updatedAt: now,
        expiresAt: now,
      };
      const account = {
        id: "account-a",
        userId: "alice",
        providerId: "google",
        accountId: "provider-account",
        createdAt: now,
        updatedAt: now,
        accessToken: "private-access-token",
      };
      await options.databaseHooks.session.create.after(session);
      await options.databaseHooks.session.delete.after(session);
      await options.databaseHooks.account.create.after(account);
      await options.databaseHooks.account.delete.after(account);
    },
    (line) => lines.push(line),
  );
  const events = lines.map((line) => JSON.parse(line));
  expect(events.map(({ event }) => event)).toEqual([
    "auth.session_created",
    "auth.session_revoked",
    "auth.account_linked",
    "auth.account_unlinked",
  ]);
  expect(hints).toEqual(
    Array.from({ length: 4 }, () => ({ audience: ["user", "alice"], domain: "session" })),
  );
  expect(lines.join("\n")).not.toContain("private-");
});

test("a failed trial setup is logged and never fails creating the organization", async () => {
  let appsInitialized = false;
  let billingAttempts = 0;
  const failure = new Error("controlled billing failure");
  failure.name = "BillingSetupError";
  // SAFETY: This hook only inserts app defaults and the billing row.
  // oxlint-disable-next-line deslop/no-chained-type-assertions -- This hook-only stub implements the two insert builders, not the full Drizzle database.
  const db = {
    insert: (table: typeof organizationApps | typeof organizationBilling) => ({
      values: () => ({
        onConflictDoNothing: async () => {
          if (table === organizationApps) appsInitialized = true;
          else if (table === organizationBilling) {
            billingAttempts++;
            throw failure;
          } else throw new Error("Unexpected insert");
        },
      }),
    }),
  } as unknown as Database;
  const { options } = await fixture({}, undefined, db);
  const plugin = options.plugins.find((plugin) => plugin.id === "organization");
  const create = plugin?.options.organizationHooks?.afterCreateOrganization;
  if (!create) throw new Error("Organization creation hook missing");
  const report = spyOn(console, "error").mockImplementation(() => {});
  try {
    // SAFETY: the hook reads only the organization's and creator's ids.
    await create({ organization: { id: "org-a" }, user: { id: "alice" } } as never);
    expect(appsInitialized).toBe(true);
    expect(billingAttempts).toBe(1);
    expect(report.mock.calls).toEqual([["Organization billing setup failed", "BillingSetupError"]]);
  } finally {
    report.mockRestore();
  }
});

test("deleting an organization runs the purge before Better Auth's own delete", async () => {
  const { options, purged } = await fixture();
  const plugin = options.plugins.find((plugin) => plugin.id === "organization");
  const before = plugin?.options.organizationHooks?.beforeDeleteOrganization;
  // SAFETY: the hook reads only the organization's id.
  await before?.({ organization: { id: "org-a" }, user: { id: "alice" } } as never);
  expect(purged).toEqual(["org-a"]);
});

test("configured invite after hook does not publish failed or malformed results", async () => {
  const { options, context, invitationChanges } = await fixture();
  for (const returned of [
    new APIError("FORBIDDEN", { message: "Not allowed" }),
    { organizationId: "org", email: "alice@example.test" },
    null,
  ]) {
    const input = {
      headers: new Headers(),
      path: "/organization/invite-member",
      context: { ...context, returned },
    };
    await options.hooks.after(input);
  }
  expect(invitationChanges).toEqual([]);
});

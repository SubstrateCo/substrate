import type { RealtimeHint } from "@substrate/contracts/realtime";
import type { Database } from "@substrate/database/trusted";

import { environment } from "../environment";
import type { MailService } from "../mail/service";
import type { RateLimiter } from "../shared/rate-limit/types";
import { ServiceError } from "../shared/service-result";
import { createFreemailPolicy } from "./freemail/policy";
import { createAuthPublisher } from "./realtime/publisher";
import { createAuth } from "./server";
import { APIError } from "better-auth/api";
import { expect, spyOn, test } from "bun:test";
import { doesNotReject, rejects } from "node:assert/strict";

async function fixture(
  mail: Partial<MailService> = {},
  blockedDomains: string[] = [],
  rateLimiter: RateLimiter = {
    consume: async () => ({ allowed: true, retryAfterSeconds: 0 }),
  },
) {
  const freemail = createFreemailPolicy();
  freemail.replace(blockedDomains);
  const hints: RealtimeHint[] = [];
  const invitationChanges: { organizationId: string; email: string }[] = [];
  const purged: string[] = [];
  // SAFETY: Only configured hooks run; this fixture never executes database operations.
  const db = {} as Database;
  const publish = async <T>(committed: { result: T; hints: RealtimeHint[] }) => {
    hints.push(...committed.hints);
    return committed.result;
  };
  const unexpectedMail = async () => {
    throw new Error("Hook tests must not send mail.");
  };
  const auth = createAuth({
    rateLimiter,
    analytics: { identifyUser: () => {}, identifyOrganization: () => {} },
    db,
    mail: {
      resetPassword: unexpectedMail,
      verifyEmail: unexpectedMail,
      organizationInvitation: unexpectedMail,
      sharingInvitation: unexpectedMail,
      ...mail,
    },
    publish,
    realtime: {
      ...createAuthPublisher(db, publish),
      publishInvitationChange: async ({ invitation }) => {
        invitationChanges.push(invitation);
      },
    },
    calendarSync: { trigger: () => {} },
    checkEmailDomain: freemail.check,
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

test("auth admission failure returns native 503 without touching the database", async () => {
  const { handler } = await fixture({}, [], {
    consume: async () => {
      throw new ServiceError("SERVICE_UNAVAILABLE", "Rate limiting is unavailable.");
    },
  });
  const response = await handler(new Request(`${environment.apiURL}/api/auth/ok`));
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({
    message: "Sign-in is temporarily unavailable. Try again shortly.",
  });
});

test("auth quota exhaustion preserves its native 429 response and cooldown", async () => {
  const { handler } = await fixture({}, [], {
    consume: async () => ({ allowed: false, retryAfterSeconds: 17 }),
  });
  const response = await handler(new Request(`${environment.apiURL}/api/auth/ok`));
  expect(response.status).toBe(429);
  expect(response.headers.get("X-Retry-After")).toBe("17");
});

test.each(["resetPassword", "verifyEmail"] as const)(
  "%s email failures are logged without rejecting the auth callback",
  async (kind) => {
    const failure = new Error("SMTP unavailable");
    const send = async () => {
      throw failure;
    };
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
          "Error",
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
    expect(report.mock.calls).toEqual([["Invitation email failed", "Error"]]);
    expect(invitationChanges).toEqual([{ organizationId: "org", email: "alice@example.test" }]);
  } finally {
    report.mockRestore();
  }
});

test("password reset publishes a valid user hint instead of a bulk-update count", async () => {
  const { options, hints } = await fixture();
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

test("organization owners use member provisioning", async () => {
  const { options } = await fixture();
  const plugin = options.plugins.find((plugin) => plugin.id === "organization");
  const hooks = plugin?.options.organizationHooks;
  expect(hooks).toMatchObject({
    afterAddMember: expect.any(Function),
    afterAcceptInvitation: expect.any(Function),
  });
});

test("a failed trial setup is logged and never fails creating the organization", async () => {
  const { options } = await fixture();
  const plugin = options.plugins.find((plugin) => plugin.id === "organization");
  const create = plugin?.options.organizationHooks?.afterCreateOrganization;
  const report = spyOn(console, "error").mockImplementation(() => {});
  try {
    // The fixture's database runs nothing, so the billing write fails.
    // SAFETY: the hook reads only the organization's and creator's ids.
    await create?.({ organization: { id: "org-a" }, user: { id: "alice" } } as never);
    expect(report).toHaveBeenCalledWith("Organization billing setup failed", "TypeError");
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

test("configured invite after hook publishes once without a duplicate creation hook", async () => {
  const { options, context, invitationChanges } = await fixture();
  const plugin = options.plugins.find((plugin) => plugin.id === "organization");
  expect(plugin?.options.organizationHooks).not.toHaveProperty("afterCreateInvitation");
  const input = {
    headers: new Headers(),
    path: "/organization/invite-member",
    context: {
      ...context,
      returned: {
        id: "invitation",
        organizationId: "org",
        email: "alice@example.test",
        status: "pending",
      },
    },
  };
  await options.hooks.after(input);
  expect(invitationChanges).toEqual([{ organizationId: "org", email: "alice@example.test" }]);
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

test("user creation blocks listed domains for password and provider signups", async () => {
  const { options } = await fixture({}, ["blocked.test"]);
  const before = options.databaseHooks.user.create.before;
  const user = {
    id: "new-user",
    name: "  New   User  ",
    email: "new@mail.blocked.test",
    emailVerified: false,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  await rejects(before(user), {
    status: "FORBIDDEN",
    body: {
      code: "EMAIL_DOMAIN_NOT_ALLOWED",
      message: "Use an email address from an allowed domain.",
    },
  });
  expect(await before({ ...user, email: "new@company.test" })).toMatchObject({
    data: { email: "new@company.test", name: "New   User" },
  });
});

test("email changes cannot bypass the domain policy; other profile edits still work", async () => {
  const { options } = await fixture({}, ["blocked.test"]);
  const before = options.databaseHooks.user.update.before;
  await rejects(before({ email: "new@blocked.test" }), {
    status: "FORBIDDEN",
  });
  expect(await before({ name: "Alice" })).toMatchObject({ data: { name: "Alice" } });
});

test.each([false, true])(
  "invitation creation/resend=%s checks the domain before creating or reusing an invitation",
  async (resend) => {
    const { handler } = await fixture({}, ["blocked.test"]);
    const result = await handler(
      new Request(new URL("/api/auth/organization/invite-member", environment.apiURL), {
        method: "POST",
        headers: { "content-type": "application/json", origin: environment.webURL },
        body: JSON.stringify({ email: "alice@blocked.test", role: "member", resend }),
      }),
    );
    expect(result.status).toBe(403);
    expect(await result.json()).toMatchObject({
      code: "EMAIL_DOMAIN_NOT_ALLOWED",
    });
  },
);

test("organization invitation acceptance enforces the saved domain policy", async () => {
  const { options } = await fixture({}, ["blocked.test"]);
  const plugin = options.plugins.find((plugin) => plugin.id === "organization");
  const hooks = plugin!.options.organizationHooks;
  for (const email of ["alice@blocked.test", "alice@company.test"]) {
    const user = {
      id: "alice",
      name: "Alice",
      email,
      emailVerified: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const organization = { id: "org", name: "Workspace", slug: "workspace", createdAt: new Date() };
    const invitation = {
      id: "invite",
      email,
      organizationId: "org",
      inviterId: "owner",
      role: "member",
      status: "pending" as const,
      expiresAt: new Date(),
      createdAt: new Date(),
    };
    const accept = hooks.beforeAcceptInvitation({ invitation, user, organization });
    if (email === "alice@blocked.test") {
      await rejects(accept, { status: "FORBIDDEN" });
    } else {
      await doesNotReject(accept);
    }
  }
});

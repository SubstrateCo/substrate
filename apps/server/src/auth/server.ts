import { ac, roles } from "@substrate/contracts/auth/permissions";
import { calendarProviders } from "@substrate/contracts/calendar";
import { managedPicture } from "@substrate/contracts/files/pictures";
import {
  getRememberedOrganization,
  rememberOrganization,
} from "@substrate/database/authentication";
import { resumeRelinkedCalendars } from "@substrate/database/calendar";
import { clearMembershipSharing } from "@substrate/database/messaging";
import * as schema from "@substrate/database/schema";
import {
  ensureHumanActor,
  ensureOrganizationBilling,
  initializeNotificationPreviews,
} from "@substrate/database/trusted";
import { createStorageRepository } from "@substrate/database/trusted";
import { clearOperatorMfa, verifyOperatorMfa } from "@substrate/database/trusted";
import type { Database } from "@substrate/database/trusted";

import { environment } from "../environment";
import type { Analytics } from "../integrations/posthog/analytics";
import type { MailService } from "../mail/service";
import type { CommittedPublisher } from "../shared/committed";
import { isTrustedOrigin } from "../shared/origin/check";
import type { RateLimiter } from "../shared/rate-limit/types";
import type { OrganizationPurgeService } from "../v1/organizations/purge-service";
import { fastHashPassword, fastVerifyPassword, isFastE2eAuthEnabled } from "./fast-test-password";
import { createFreemailPolicy } from "./freemail/policy";
import {
  calendarSocialProviders,
  checkGoogleGrantForStorage,
  googleRedirectLink,
  isCalendarProviderSignIn,
  requestedProvider,
} from "./google/calendar-accounts";
import { createOperatorMfaRecorder } from "./operator-mfa";
import { operatorAccess, operatorRoles } from "./operator-permissions";
import { createOrganizationLifecycle } from "./organizations/lifecycle";
import {
  organizationBody,
  organizationResult,
  rememberedOrganization,
  rethrowInvitationLookupError,
} from "./organizations/policy";
import {
  authorizePictureMutation,
  readPictureMutation,
  protectUserPicture,
} from "./picture-policy";
import { authAdmissionHandler, authIpOptions, authRateLimit } from "./rate-limit";
import type { createAuthPublisher } from "./realtime/publisher";
import { normalizeUserName } from "./user-name";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { electron } from "@better-auth/electron";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { admin, organization, twoFactor } from "better-auth/plugins";
import { Effect } from "effect";
import { z } from "zod";

const accountOwner = z.object({ userId: z.string() });
const calendarAccountRow = z.object({ id: z.string(), providerId: z.enum(calendarProviders) });
const passwordChangeResult = z.object({ user: z.object({ id: z.string(), email: z.string() }) });

export function createAuth(deps: {
  blockedEmailDomains: string[];
  analytics: Pick<Analytics, "identifyUser" | "identifyOrganization">;
  db: Database;
  mail: MailService;
  publish: CommittedPublisher;
  realtime: ReturnType<typeof createAuthPublisher>;
  calendarSync: { trigger: () => void };
  /** Stripe provisioning runs after the billing row exists, outside the creation request. */
  organizationPurge: Pick<OrganizationPurgeService, "purge">;
  rateLimiter: RateLimiter;
}) {
  const { db, mail, publish: publishCommitted } = deps;
  const emailPolicy = createFreemailPolicy();
  emailPolicy.replace(deps.blockedEmailDomains);
  const recordOperatorMfa = createOperatorMfaRecorder((token) => verifyOperatorMfa(db, token));
  const {
    publishSessionChange,
    publishProfileChange,
    publishMembershipChange,
    publishInvitationChange,
    publishOrganizationChange,
    publishOrganizationDeletion,
  } = deps.realtime;
  const passwordChanged = async (user: { id: string; email: string }) => {
    await publishSessionChange({ userId: user.id });
    try {
      await Effect.runPromise(mail.passwordChanged(user.email));
    } catch (error) {
      // The password has changed already. A failed notice must not invite a retry with the old one.
      console.error(
        "Password change email failed",
        error instanceof Error ? error.name : "Unknown error",
      );
    }
  };
  const provisionMember = async (input: {
    organization: { id: string };
    user: { id: string; name: string };
  }) => {
    await publishCommitted(await clearMembershipSharing(db, input.user.id, input.organization.id));
    await ensureHumanActor(db, {
      organizationId: input.organization.id,
      userId: input.user.id,
    });
    await publishMembershipChange(input);
  };

  const handleOrganizationLifecycle = createOrganizationLifecycle({
    clearMembershipSharing: async (userId, organizationId) => {
      await publishCommitted(await clearMembershipSharing(db, userId, organizationId));
    },
    publishMembershipChange,
    publishInvitationChange,
  });

  const auth = betterAuth({
    appName: "Substrate",
    baseURL: environment.apiURL,
    trustedOrigins: environment.trustedOrigins,
    secret: environment.authSecret,
    database: drizzleAdapter(db, { provider: "pg", schema }),
    rateLimit: authRateLimit(deps.rateLimiter),
    advanced: { ipAddress: authIpOptions },
    session: { cookieCache: { enabled: true, maxAge: 60 } },
    socialProviders: calendarSocialProviders(environment.calendarProviders),
    account: {
      // Calendar refresh tokens are encrypted with BETTER_AUTH_SECRET; getAccessToken decrypts them.
      encryptOAuthTokens: true,
      accountLinking: {
        allowDifferentEmails: true,
        // An OAuth sign-in never attaches a provider account to a user by matching email.
        disableImplicitLinking: true,
      },
    },
    emailAndPassword: {
      enabled: true,
      disableSignUp: false,
      requireEmailVerification: true,
      revokeSessionsOnPasswordReset: true,
      password: isFastE2eAuthEnabled(environment.databaseURL)
        ? { hash: fastHashPassword, verify: fastVerifyPassword }
        : undefined,
      sendResetPassword: async ({ user, url }) => {
        try {
          await Effect.runPromise(mail.resetPassword(user.email, url));
        } catch (error) {
          console.error(
            "Password reset email failed",
            error instanceof Error ? error.name : "Unknown error",
          );
        }
      },
      onPasswordReset: async ({ user }) => {
        await passwordChanged(user);
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      sendVerificationEmail: async ({ user, url }) => {
        try {
          await Effect.runPromise(mail.verifyEmail(user.email, url));
        } catch (error) {
          console.error(
            "Verification email failed",
            error instanceof Error ? error.name : "Unknown error",
          );
        }
      },
    },
    user: {
      additionalFields: {
        lastOrganizationId: { type: "string", required: false, input: false },
      },
    },
    databaseHooks: {
      user: {
        create: {
          after: async (user) => {
            deps.analytics.identifyUser(user);
            await initializeNotificationPreviews(deps.db, user.id);
          },
          before: async (user) => {
            emailPolicy.check(user.email);
            return { data: protectUserPicture(normalizeUserName(user), true) };
          },
        },
        update: {
          before: async (user) => {
            return { data: protectUserPicture(normalizeUserName(user)) };
          },
          after: publishProfileChange,
        },
      },
      session: {
        create: {
          before: async (session) => {
            // No authenticated session exists yet, so the organization APIs cannot be used here.
            const activeOrganizationId = await getRememberedOrganization(db, session.userId);
            return { data: { ...session, activeOrganizationId } };
          },
          after: publishSessionChange,
        },
        update: { after: publishSessionChange },
        delete: { after: publishSessionChange },
      },
      account: {
        create: { before: checkGoogleGrantForStorage, after: publishSessionChange },
        update: {
          before: checkGoogleGrantForStorage,
          // Bulk password updates return a count; onPasswordReset supplies their owner.
          after: async (account: { userId: string } | number | null) => {
            const owner = accountOwner.safeParse(account);
            if (owner.success) await publishSessionChange(owner.data);
            // A relink stores the new grant here; calendars stopped for lost access sync again.
            const calendarAccount = calendarAccountRow.safeParse(account);
            if (!calendarAccount.success) return;
            const { resumed } = await publishCommitted(
              await resumeRelinkedCalendars(db, { credentialAccountId: calendarAccount.data.id }),
            );
            // The first sync shows whether Google shares the calendars again.
            if (resumed) deps.calendarSync.trigger();
          },
        },
        delete: { after: publishSessionChange },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === "/change-password") {
          if (!isTrustedOrigin(ctx.headers?.get("origin"), environment.trustedOrigins))
            throw new APIError("FORBIDDEN", { message: "Invalid request origin." });
          if (ctx.body) ctx.body.revokeOtherSessions = true;
        }
        if (ctx.path === "/two-factor/enable" || ctx.path === "/two-factor/disable") {
          const current = await getSessionFromCtx(ctx, { disableCookieCache: true });
          if (current) await clearOperatorMfa(db, current.user.id);
        }
        const { provider } = requestedProvider.parse(ctx.body);
        if (isCalendarProviderSignIn(ctx.path, provider))
          throw new APIError("FORBIDDEN", {
            message: "Calendar accounts cannot be used to sign in.",
          });
        if (
          ctx.path === "/link-social" &&
          provider === "google" &&
          !googleRedirectLink.safeParse(ctx.body).success
        )
          throw new APIError("BAD_REQUEST", {
            message: "Link a Google calendar using its supported permissions.",
          });
        const mutation = readPictureMutation({ path: ctx.path, body: ctx.body ?? {} });
        if (!mutation) return;
        const origin = ctx.headers?.get("origin");
        if (!isTrustedOrigin(origin, environment.trustedOrigins))
          throw new APIError("FORBIDDEN", { message: "Invalid request origin." });
        const session = await getSessionFromCtx(ctx);
        await authorizePictureMutation(mutation, session, createStorageRepository(db));
      }),
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.path === "/change-password") {
          const changed = passwordChangeResult.safeParse(ctx.context.returned);
          if (changed.success) await passwordChanged(changed.data.user);
        }
        if (
          ctx.path === "/two-factor/verify-totp" ||
          ctx.path === "/two-factor/verify-backup-code"
        ) {
          await recordOperatorMfa({
            returned: ctx.context.returned,
            newSession: ctx.context.newSession,
          });
        }
        if (ctx.context.returned instanceof APIError)
          rethrowInvitationLookupError(ctx.path, ctx.context.returned);
        await handleOrganizationLifecycle({
          path: ctx.path,
          body: ctx.body,
          returned: ctx.context.returned,
          session: ctx.context.session ?? null,
        });
        const body = organizationBody.safeParse(ctx.body ?? {});
        const result = organizationResult.safeParse(ctx.context.returned);
        if (!body.success || !result.success) return;
        const organizationId = rememberedOrganization(ctx.path, body.data, result.data);
        if (organizationId === undefined) return;
        const session = await getSessionFromCtx(ctx);
        if (!session) return;
        await rememberOrganization(db, session.user.id, organizationId);
      }),
    },
    plugins: [
      admin({
        ac: operatorAccess,
        roles: operatorRoles,
        adminRoles: ["operator"],
        defaultRole: "user",
      }),
      twoFactor({ issuer: "Substrate" }),
      electron(),
      organization({
        ac,
        roles,
        creatorRole: "owner",
        allowUserToCreateOrganization: (user) => user.emailVerified,
        requireEmailVerificationOnInvitation: true,
        organizationHooks: {
          beforeCreateOrganization: async ({ organization }) => {
            if (organization.logo != null)
              throw new APIError("BAD_REQUEST", {
                message: "Upload a picture after creating your organization.",
              });
          },
          // Every new organization starts a 14-day trial on its billing row alone; the owner sets up
          // billing in Stripe Checkout. If this hook fails, access still derives the same trial
          // from the organization's creation; the billing read repairs its missing row.
          afterCreateOrganization: async ({ organization, user }) => {
            deps.analytics.identifyOrganization(organization, user.id);
            try {
              await ensureOrganizationBilling(db, organization.id);
            } catch (error) {
              console.error(
                "Organization billing setup failed",
                error instanceof Error ? error.name : "Unknown error",
              );
            }
          },
          beforeUpdateOrganization: async ({ organization }) => {
            if (
              organization.logo !== undefined &&
              !managedPicture.safeParse(organization.logo).success
            )
              throw new APIError("BAD_REQUEST", {
                message: "Use an uploaded picture URL or null.",
              });
          },
          afterAddMember: provisionMember,
          afterAcceptInvitation: async (input) => {
            await provisionMember(input);
            await publishInvitationChange(input);
          },
          afterRemoveMember: async (input) => {
            await publishCommitted(
              await clearMembershipSharing(db, input.user.id, input.organization.id),
            );
            await publishMembershipChange(input);
          },
          afterUpdateMemberRole: publishMembershipChange,
          afterUpdateOrganization: publishOrganizationChange,
          // The purge deletes every row and object; Better Auth's own delete then finds nothing.
          beforeDeleteOrganization: async ({ organization }) => {
            await deps.organizationPurge.purge(organization.id);
          },
          afterDeleteOrganization: publishOrganizationDeletion,
          afterRejectInvitation: publishInvitationChange,
          afterCancelInvitation: publishInvitationChange,
        },
        sendInvitationEmail: async ({ id, email, organization }, request) => {
          try {
            await Effect.runPromise(
              mail.organizationInvitation(
                email,
                { id, organizationName: organization.name },
                request,
              ),
            );
          } catch (error) {
            console.error(
              "Invitation email failed",
              error instanceof Error ? error.name : "Unknown error",
            );
          }
        },
      }),
    ],
  });
  return { ...auth, handler: authAdmissionHandler(auth.handler) };
}
export type Auth = ReturnType<typeof createAuth>;

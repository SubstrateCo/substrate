import { ac, roles } from "@substrate/contracts/auth/permissions";
import { calendarProviders } from "@substrate/contracts/calendar";
import {
  externalKeyPrefix,
  externalKeyStartLength,
  externalMcpAssistantId,
} from "@substrate/contracts/external-assistants";
import { managedPicture } from "@substrate/contracts/files/pictures";
import { processMembershipChange } from "@substrate/database";
import {
  getRememberedOrganization,
  rememberOrganization,
} from "@substrate/database/authentication";
import { resumeRelinkedCalendars } from "@substrate/database/calendar";
import { ensureExternalOAuthResource } from "@substrate/database/external-assistants";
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
import {
  apiKeyRateLimit,
  disabledAuthPaths,
  assistantClaim,
  authorizationResources,
  oauthScopes,
  requestedAssistant,
} from "./external-access";
import { fastHashPassword, fastVerifyPassword, isFastE2eAuthEnabled } from "./fast-test-password";
import { createFreemailPolicy } from "./freemail/policy";
import {
  calendarSocialProviders,
  checkGoogleGrantForStorage,
  googleRedirectLink,
  isCalendarProviderSignIn,
  requestedProvider,
} from "./google/calendar-accounts";
import { createMetadataFetch } from "./metadata-fetch";
import { oauthPagePaths } from "./oauth-pages";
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
import {
  authAccountChanged,
  authIdentity,
  authLibraryLog,
  authMfaVerified,
  authMembershipChanged,
  authOperationFailure,
  authPasswordChanged,
  authRequestAccepted,
  authSessionChanged,
  authSignInCompleted,
  authUserCreated,
  authUserUpdated,
} from "./security-events";
import { normalizeUserName } from "./user-name";
import { apiKey } from "@better-auth/api-key";
import { cimd } from "@better-auth/cimd";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { electron } from "@better-auth/electron";
import {
  getOAuthProviderState,
  oauthProvider,
  type ClientMetadataResourceFetch,
} from "@better-auth/oauth-provider";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { admin, jwt, organization, twoFactor } from "better-auth/plugins";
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
  /** How Client ID Metadata Documents are fetched. Tests serve their own documents. */
  fetchClientMetadata?: ClientMetadataResourceFetch;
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
    await publishCommitted(
      await processMembershipChange(db, "membership.created", input.user.id, input.organization.id),
    );
    await ensureHumanActor(db, {
      organizationId: input.organization.id,
      userId: input.user.id,
    });
    await publishMembershipChange(input);
  };

  const handleOrganizationLifecycle = createOrganizationLifecycle({
    membershipDeleted: async (userId, organizationId) => {
      await publishCommitted(
        await processMembershipChange(db, "membership.deleted", userId, organizationId),
      );
    },
    publishMembershipChange,
    publishInvitationChange,
  });

  const auth = betterAuth({
    appName: "Substrate",
    logger: { level: "warn", log: authLibraryLog },
    baseURL: environment.apiURL,
    trustedOrigins: environment.trustedOrigins,
    secret: environment.authSecret,
    disabledPaths: disabledAuthPaths,
    database: drizzleAdapter(db, { provider: "pg", schema }),
    rateLimit: authRateLimit(deps.rateLimiter),
    advanced: { ipAddress: authIpOptions },
    // Bans and session revocation must also stop Better Auth's own account/organization endpoints.
    session: { cookieCache: { enabled: false } },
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
        authPasswordChanged("auth.password_reset", user.id);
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
            authUserCreated(user);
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
          after: async (user, ctx) => {
            authUserUpdated(user, ctx?.path);
            await publishProfileChange(user);
          },
        },
      },
      session: {
        create: {
          before: async (session) => {
            // No authenticated session exists yet, so the organization APIs cannot be used here.
            const activeOrganizationId = await getRememberedOrganization(db, session.userId);
            return { data: { ...session, activeOrganizationId } };
          },
          after: async (session) => {
            authSessionChanged("auth.session_created", session);
            await publishSessionChange(session);
          },
        },
        update: { after: publishSessionChange },
        delete: {
          after: async (session) => {
            authSessionChanged("auth.session_revoked", session);
            await publishSessionChange(session);
          },
        },
      },
      account: {
        create: {
          before: checkGoogleGrantForStorage,
          after: async (account) => {
            authAccountChanged("auth.account_linked", account);
            await publishSessionChange(account);
          },
        },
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
        delete: {
          after: async (account) => {
            authAccountChanged("auth.account_unlinked", account);
            await publishSessionChange(account);
          },
        },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        // The provider refuses a resource it has no row for before anyone signs in, so a missing
        // row of an assistant's MCP URL is repaired here, ahead of it.
        for (const resource of authorizationResources(ctx) ?? []) {
          const assistantId = externalMcpAssistantId(environment.apiURL, resource);
          if (assistantId)
            await ensureExternalOAuthResource(db, { assistantId, identifier: resource });
        }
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
        authIdentity(ctx.context.newSession ?? ctx.context.session);
        authOperationFailure(ctx.path, ctx.context.returned);
        authRequestAccepted(ctx.path, ctx.context.returned);
        authMfaVerified(ctx.path, ctx.context.returned);
        authSignInCompleted(ctx.path, ctx.context.returned);
        if (ctx.path === "/change-password") {
          const changed = passwordChangeResult.safeParse(ctx.context.returned);
          if (changed.success) {
            authPasswordChanged("auth.password_changed", changed.data.user.id);
            await passwordChanged(changed.data.user);
          }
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
          afterAddMember: async (input) => {
            authMembershipChanged("member_added", input);
            await provisionMember(input);
          },
          afterAcceptInvitation: async (input) => {
            authMembershipChanged("member_added", input);
            await provisionMember(input);
            await publishInvitationChange(input);
          },
          afterRemoveMember: async (input) => {
            authMembershipChanged("member_removed", input);
            await publishCommitted(
              await processMembershipChange(
                db,
                "membership.deleted",
                input.user.id,
                input.organization.id,
              ),
            );
            await publishMembershipChange(input);
          },
          afterUpdateMemberRole: async (input) => {
            authMembershipChanged("member_role_updated", input);
            await publishMembershipChange(input);
          },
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
      // Signs OAuth access and ID tokens and publishes their keys at /jwks. Sessions get no JWT.
      jwt({ disableSettingJwtHeader: true }),
      // External assistant keys. A key never stands in for a session. `start` keeps the part of
      // the key that the owner's settings show.
      apiKey({
        defaultPrefix: externalKeyPrefix,
        startingCharactersConfig: { shouldStore: true, charactersLength: externalKeyStartLength },
        enableMetadata: true,
        enableSessionForAPIKeys: false,
        rateLimit: apiKeyRateLimit,
      }),
      // Each assistant's MCP URL is a resource. Who may get a token for it is decided at consent:
      // the server's consent route accepts only the assistant's owner, and the provider asks again
      // for a resource the stored consent does not name. Per-client links cannot gate it: the
      // provider checks them when a new client first authorizes, before the client has a row to
      // link, so every new client would be refused. Links are still written at consent.
      oauthProvider({
        scopes: oauthScopes,
        // API pages that hand the signed request to the web app intact (`oauth-pages.ts`).
        loginPage: `${environment.apiURL}${oauthPagePaths.signIn}`,
        consentPage: `${environment.apiURL}${oauthPagePaths.consent}`,
        grantTypes: ["authorization_code", "refresh_token"],
        accessTokenExpiresIn: 15 * 60,
        refreshTokenReuseInterval: 30,
        allowDynamicClientRegistration: false,
        enforcePerClientResources: false,
        // Consent is kept per assistant: its reference is the assistant the request's resource
        // names, so one client (one ChatGPT account) keeps a separate consent, refresh tokens and
        // access tokens for each assistant it connects. The provider keeps the request for the
        // current call in `getOAuthProviderState` before it asks for the reference, at authorize
        // and at consent alike. No page follows sign-in: `shouldRedirect` is always false.
        postLogin: {
          page: `${environment.apiURL}${oauthPagePaths.consent}`,
          shouldRedirect: () => false,
          consentReferenceId: async () =>
            requestedAssistant((await getOAuthProviderState())?.query, environment.apiURL),
        },
        // The reference rides in each access token, so the MCP endpoint can check that the token
        // was granted for the assistant whose URL it calls.
        customAccessTokenClaims: ({ referenceId }) => ({ [assistantClaim]: referenceId ?? null }),
      }),
      cimd({ fetchClientMetadataResource: deps.fetchClientMetadata ?? createMetadataFetch() }),
    ],
  });
  return { ...auth, handler: authAdmissionHandler(auth.handler) };
}
export type Auth = ReturnType<typeof createAuth>;

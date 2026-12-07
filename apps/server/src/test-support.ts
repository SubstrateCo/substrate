import type { Database } from "@substrate/database/trusted";

import type { AppDependencies } from "./app";
import { sessionFixture } from "./auth/test-support";
import { createServices } from "./services";
import { createScopes, type ScopeDependencies } from "./shared/scope/scope";
import type { UserScope, WorkspaceScope } from "./shared/scope/types";
import { serverSecretBox } from "./shared/secret-box";
import type { ObjectStorage } from "./storage/types";
import { createCalendarProviders } from "./v1/calendar/providers";
import type { ImageCodec } from "./v1/files/images/codec";

export function scopeFixture(): WorkspaceScope & UserScope {
  const session = sessionFixture({ organizationId: "org" });
  return {
    session,
    userId: session.user.id,
    organizationId: "org",
    // SAFETY: Tests replace every repository method they call. Boundary-only cases never use these sentinels.
    owner: {} as UserScope["owner"],
    // SAFETY: Tests replace every repository method they call. Boundary-only cases never use these sentinels.
    repositories: {} as WorkspaceScope["repositories"],
  };
}

export function createTestScopes(
  overrides: Omit<Partial<ScopeDependencies>, "repositories"> & {
    repositories?: Partial<ScopeDependencies["repositories"]>;
  } = {},
) {
  const scope = scopeFixture();
  const { repositories, ...dependencies } = overrides;
  return createScopes({
    api: {
      getSession: async () => scope.session,
      getActiveMemberRole: async () => ({ role: "owner" }),
    },
    repositories: {
      forVerifiedOwner: () => scope.owner,
      // SAFETY: Boundary-only tests never call device writes.
      forOwnerDevices: () =>
        ({}) as ReturnType<ScopeDependencies["repositories"]["forOwnerDevices"]>,
      forSession: async () => scope.repositories,
      // SAFETY: Boundary-only tests never call native repository methods.
      forDeviceSession: async () =>
        ({}) as Awaited<ReturnType<ScopeDependencies["repositories"]["forDeviceSession"]>>,
      ...repositories,
    },
    ...dependencies,
  });
}

export function createTestServices() {
  return createServices({
    // SAFETY: Construction does no I/O. Tests replace services or repositories before calling them.
    db: {} as Database,
    // SAFETY: Construction does no I/O. Tests replace services or repositories before calling them.
    storage: {} as ObjectStorage,
    // SAFETY: Construction does no I/O. Tests replace services or repositories before calling them.
    images: {} as ImageCodec,
    publish: async (committed) => committed.result,
    apiURL: "http://localhost:3001",
    issueExternalKey: async () => {
      throw new Error("Tests that issue assistant keys must provide their own issuer.");
    },
    externalOAuth: {
      verifyAccessToken: async () => ({ refused: "invalid_token" }),
      verifySignedQuery: async () => false,
      usedSignedQuery: async () => false,
      claimSignedQuery: async () => true,
      consent: async () => {
        throw new Error("Tests that consent must provide their own auth instance.");
      },
    },
    secretBox: serverSecretBox("test-secret-with-at-least-32-characters"),
    sendWake: async () => {
      throw new Error("Tests that send wakes must provide their own sender.");
    },
    postWake: async () => {
      throw new Error("Tests that verify event callbacks must provide their own poster.");
    },
    desktop: { desktopScheme: "substrate-dev", webURL: "http://localhost:3000" },
    calendar: {
      providers: createCalendarProviders(
        { google: undefined, microsoft: undefined },
        {
          api: {
            getAccessToken: async () => {
              throw new Error("Tests that reach provider tokens must provide their own fake.");
            },
          },
        },
      ),
      triggerSync: () => {},
    },
    googleLink: {
      create: async () => {
        throw new Error("Tests that create link tickets must provide their own fake.");
      },
      start: async () => null,
    },
    // Unroutable: a test that searches without its own fake can never reach skills.sh.
    skillCatalogURL: "http://skills-catalog.invalid",
    // Unit tests never look up or fetch a linked page.
    fetchLinkTitles: false,
  });
}

export function appFixture(): AppDependencies {
  return {
    auth: { handler: async () => new Response(null, { status: 404 }) },
    services: createTestServices(),
    scopes: createTestScopes(),
    trustedOrigins: ["http://localhost:3000"],
  };
}

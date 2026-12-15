import { apiProtocol, apiProtocolHeader } from "@substrate/contracts/compatibility";

import { provisionVerifiedAccount } from "./auth";
import { testClientHeaders } from "./client-ip";
import { appOrigin } from "./environment";
import { image } from "./files";
import { Mailpit } from "./mailpit";
import { provisionWorkspaceSession, type WorkspaceAccount } from "./organizations";
import { expect, test as base, type APIRequestContext } from "@playwright/test";
import { randomUUID } from "node:crypto";

const origin = appOrigin;

export type Actor = WorkspaceAccount & { name: string };

export type Actors = { owner: Actor; member: Actor; outsider: Actor; recipient: Actor };

async function activate(actor: Actor, organizationId: string) {
  const response = await actor.request.post("/api/auth/organization/set-active", {
    headers: { origin },
    data: { organizationId },
  });
  expect(response.ok(), `${actor.name} activates the fixture workspace`).toBe(true);
}

async function logo(owner: Actor) {
  const response = await owner.request.get("/api/auth/organization/get-full-organization", {
    params: { organizationId: owner.organizationId },
  });
  expect(response.ok()).toBe(true);
  const organization: { logo?: string | null } = await response.json();
  return organization.logo ?? null;
}

async function join(owner: Actor, member: Actor, organizationId: string) {
  const invited = await owner.request.post("/api/auth/organization/invite-member", {
    headers: { origin },
    data: { organizationId, email: member.email, role: "member" },
  });
  expect(invited.ok(), "The fixture invitation is sent").toBe(true);
  const invitation: { id: string } = await invited.json();
  const accepted = await member.request.post("/api/auth/organization/accept-invitation", {
    headers: { origin },
    data: { invitationId: invitation.id },
  });
  expect(accepted.ok(), "The fixture invitation is accepted").toBe(true);
  await activate(member, organizationId);
}

export const test = base.extend<
  {
    /** Set with `test.use` in specs that change the owner's avatar or the shared workspace logo. */
    restoresOwnerPictures: boolean;
    actors: Actors;
    account: Actor;
    workspace: {
      (owner: Actor): Promise<[Actor]>;
      (owner: Actor, member: Actor): Promise<[Actor, Actor]>;
    };
  },
  { apiURL: string; workerActors: Actors }
>({
  // The integration start script runs several API servers and lists them here; otherwise every
  // worker uses the configured base URL.
  apiURL: [
    // oxlint-disable-next-line no-empty-pattern -- Playwright requires an object pattern for the fixtures argument, and this fixture depends on none.
    async ({}, use, workerInfo) => {
      const servers = process.env.INTEGRATION_API_URLS?.split(",") ?? [origin];
      await use(servers[workerInfo.parallelIndex % servers.length]!);
    },
    { scope: "worker" },
  ],
  baseURL: async ({ apiURL }, use) => use(apiURL),
  extraHTTPHeaders: { ...testClientHeaders(), [apiProtocolHeader]: String(apiProtocol) },

  account: async ({ playwright, apiURL }, use) => {
    const request = await playwright.request.newContext({
      baseURL: apiURL,
      extraHTTPHeaders: { ...testClientHeaders(), [apiProtocolHeader]: String(apiProtocol) },
    });
    const suffix = randomUUID();
    const name = "Independent owner";
    const email = `owner-${suffix}@example.test`;
    try {
      await provisionVerifiedAccount({ request }, new Mailpit(request), {
        name,
        email,
        password: `Integration-${suffix}!`,
      });
      const organization = await provisionWorkspaceSession(request, name, `owner-${suffix}`);
      await use({ request, name, email, organizationId: organization.id });
    } finally {
      await request.dispose();
    }
  },

  workerActors: [
    async ({ playwright, apiURL }, use) => {
      const contexts: APIRequestContext[] = [];
      const account = async (name: string, ownsWorkspace: boolean): Promise<Actor> => {
        const request = await playwright.request.newContext({
          baseURL: apiURL,
          extraHTTPHeaders: { ...testClientHeaders(), [apiProtocolHeader]: String(apiProtocol) },
        });
        contexts.push(request);
        const suffix = randomUUID();
        const email = `${name}-${suffix}@example.test`;
        await provisionVerifiedAccount({ request }, new Mailpit(request), {
          name,
          email,
          password: `Integration-${suffix}!`,
        });
        const organization = ownsWorkspace
          ? await provisionWorkspaceSession(request, name, `${name}-${suffix}`)
          : undefined;
        return { request, name, email, organizationId: organization?.id ?? "" };
      };
      try {
        const [owner, member, outsider, recipient] = await Promise.all([
          account("owner", true),
          account("member", false),
          account("outsider", true),
          account("recipient", true),
        ]);
        await join(owner, member, owner.organizationId);
        member.organizationId = owner.organizationId;
        await use({ owner, member, outsider, recipient });
      } finally {
        await Promise.all(contexts.map((context) => context.dispose()));
      }
    },
    { scope: "worker", timeout: 60_000 },
  ],

  restoresOwnerPictures: [false, { option: true }],

  actors: async ({ workerActors, restoresOwnerPictures }, use) => {
    if (!restoresOwnerPictures) return use(workerActors);
    const { owner } = workerActors;
    const [beforeImage, beforeLogo] = await Promise.all([image(owner), logo(owner)]);
    const before = { image: beforeImage, logo: beforeLogo };
    await use(workerActors);
    const [afterImage, afterLogo] = await Promise.all([image(owner), logo(owner)]);
    if (afterImage !== before.image) {
      const restored = await owner.request.post("/api/auth/update-user", {
        headers: { origin },
        data: { image: before.image },
      });
      expect(restored.ok(), "The owner's avatar is restored").toBe(true);
    }
    if (afterLogo !== before.logo) {
      const restored = await owner.request.post("/api/auth/organization/update", {
        headers: { origin },
        data: { organizationId: owner.organizationId, data: { logo: before.logo } },
      });
      expect(restored.ok(), "The owner's workspace logo is restored").toBe(true);
    }
  },

  workspace: async ({ actors }, use) => {
    // Restore each signed-in account to its worker workspace. A scoped actor from an earlier
    // call carries the temporary workspace id, so it cannot name the one to restore.
    const home = new Map(Object.values(actors).map((actor) => [actor.request, actor]));
    const switched = new Set<Actor>();
    function create(owner: Actor): Promise<[Actor]>;
    function create(owner: Actor, member: Actor): Promise<[Actor, Actor]>;
    async function create(owner: Actor, member?: Actor): Promise<[Actor] | [Actor, Actor]> {
      const suffix = randomUUID();
      switched.add(home.get(owner.request) ?? owner);
      const { id } = await provisionWorkspaceSession(
        owner.request,
        `Workspace ${suffix}`,
        `workspace-${suffix}`,
      );
      const scopedOwner = { ...owner, organizationId: id };
      if (!member) return [scopedOwner];
      switched.add(home.get(member.request) ?? member);
      await join(owner, member, id);
      return [scopedOwner, { ...member, organizationId: id }];
    }
    try {
      await use(create);
    } finally {
      await Promise.all([...switched].map((actor) => activate(actor, actor.organizationId)));
    }
  },
});

import { apiProtocol, apiProtocolHeader } from "@substrate/contracts/compatibility";

import { provisionVerifiedAccount } from "./auth";
import { testClientHeaders } from "./client-ip";
import { appOrigin } from "./environment";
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
    actors: Actors;
    account: Actor;
    workspace: {
      (owner: Actor): Promise<[Actor]>;
      (owner: Actor, member: Actor): Promise<[Actor, Actor]>;
    };
  },
  { apiURL: string }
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

  // Keep each test's write quota and account state independent of worker scheduling.
  actors: [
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
    { timeout: 60_000 },
  ],

  // oxlint-disable-next-line no-empty-pattern -- Playwright requires an object pattern for fixtures.
  workspace: async ({}, use) => {
    function create(owner: Actor): Promise<[Actor]>;
    function create(owner: Actor, member: Actor): Promise<[Actor, Actor]>;
    async function create(owner: Actor, member?: Actor): Promise<[Actor] | [Actor, Actor]> {
      const suffix = randomUUID();
      const { id } = await provisionWorkspaceSession(
        owner.request,
        `Workspace ${suffix}`,
        `workspace-${suffix}`,
      );
      const scopedOwner = { ...owner, organizationId: id };
      if (!member) return [scopedOwner];
      await join(owner, member, id);
      return [scopedOwner, { ...member, organizationId: id }];
    }
    await use(create);
  },
});

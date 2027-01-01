import type { connectionInviteInput } from "@substrate/contracts/connections";
import type { contextEntity, contextSourceTask } from "@substrate/contracts/context/input";
import type { conversationInput, messageInput } from "@substrate/contracts/messaging/input";
import type { sharingOrganizationInput } from "@substrate/contracts/messaging/sharing";
import { realtimeMessage, type RealtimeEvent } from "@substrate/contracts/realtime";
import type { ServiceResult } from "@substrate/contracts/result";
import type { TasksWrite } from "@substrate/contracts/tasks/input";

import { provisionAuthRequest } from "../../../server/integration/test-support/auth";
import { testClientHeaders } from "../../../server/integration/test-support/client-ip";
import { createNetworkCapture } from "../../scripts/e2e-network-capture";
import { finishSpecTrace, recordTracedUrl, startSpecTrace } from "./dep-trace";
import { protocolRequest } from "./protocol-request";
import { expectTimeout } from "./timeouts";
import {
  expect,
  test as base,
  type APIRequestContext,
  type BrowserContext,
  type Page,
  type APIRequest,
  type ViewportSize,
} from "@playwright/test";
import { randomUUID } from "node:crypto";
import { z } from "zod";

// Playwright defines video as a mode string or an options object.
const videoMode = z.union([
  z.string(),
  z.object({ mode: z.string() }).transform(({ mode }) => mode),
]);

type StorageState = Awaited<ReturnType<APIRequestContext["storageState"]>>;
export interface Actor {
  request: APIRequestContext;
  name: string;
  email: string;
  password: string;
  organizationId: string;
  organizationName: string;
  state: StorageState;
}
export interface Client {
  page: Page;
  actor: Actor;
  events: RealtimeEvent[];
  waitForEvent: (
    since: number,
    match: (event: RealtimeEvent) => boolean,
    message: string,
  ) => Promise<void>;
}
type Actors = { sender: Actor; member: Actor };
interface ContextPool {
  take: (
    viewport: ViewportSize | null,
    device?: { hasTouch?: boolean; isMobile?: boolean },
  ) => Promise<{ context: BrowserContext; reused: boolean }>;
  release: (contexts: BrowserContext[]) => void;
}

const changedContexts = new WeakSet<BrowserContext>();

export function isolateContext(page: Page) {
  changedContexts.add(page.context());
}

const trustedOrigin = () => ({
  origin: process.env.PLAYWRIGHT_BASE_URL!,
  ...testClientHeaders(),
});

async function newProtocolRequest({ request }: { request: APIRequest }) {
  return protocolRequest(
    await request.newContext({
      baseURL: process.env.PLAYWRIGHT_API_URL,
      extraHTTPHeaders: trustedOrigin(),
    }),
  );
}

export async function inviteMember(
  actor: Actor,
  email: string,
  headers?: Record<string, string>,
): Promise<{ id: string }> {
  const response = await actor.request.post("/api/auth/organization/invite-member", {
    headers,
    data: { organizationId: actor.organizationId, email, role: "member" },
  });
  expect(response.ok(), "invitation fixture succeeds").toBe(true);
  return response.json();
}

async function provisionActor(
  request: APIRequestContext,
  name: string,
  {
    workspace = true,
    joinOrganizationId,
    joinOrganizationName,
  }: { workspace?: boolean; joinOrganizationId?: string; joinOrganizationName?: string } = {},
): Promise<Actor> {
  const id = randomUUID();
  const email = `e2e-${id}@example.test`;
  const password = `E2E-${id}!`;
  const response = await request.post("/api/e2e/seed/actor", {
    data: {
      name,
      email,
      password,
      workspace: workspace ? { name, slug: `e2e-${id}`, enableOptionalApps: true } : undefined,
      joinOrganizationId,
    },
  });
  expect(
    response.ok(),
    `E2E actor seed failed (${response.status()}): ${await response.text()}`,
  ).toBe(true);
  const result: ServiceResult<{
    userId: string;
    organizationId: string;
    organizationName: string;
  }> = await response.json();
  if (!result.success) throw new Error(result.error.message);
  const seeded = result.data;
  return {
    request,
    name,
    email,
    password,
    organizationId: seeded.organizationId,
    organizationName: seeded.organizationName || joinOrganizationName || "",
    state: await request.storageState(),
  };
}

export const test = base.extend<
  {
    depTrace: void;
    network: ReturnType<typeof createNetworkCapture>;
    client: (actor: Actor) => Promise<Client>;
    account: Actor;
    historyActors: Actors;
    freshSession: (actor: Actor) => Promise<Actor>;
    workspaceIdentity: Actor;
    partnerAccount: Actor;
    actors: Actors;
  },
  { contextPool: ContextPool }
>({
  network: [
    // oxlint-disable-next-line no-empty-pattern -- Playwright requires an object pattern for auto fixtures.
    async ({}, use, testInfo) => {
      const network = createNetworkCapture(testInfo);
      try {
        await use(network);
      } finally {
        await network.finish();
      }
    },
    { auto: true },
  ],
  context: async ({ context, network }, use) => {
    const capture =
      process.env.E2E_CAPTURE_NETWORK === "1" ? await network.start({ context }) : undefined;
    try {
      await use(context);
    } finally {
      await capture?.save();
    }
  },
  depTrace: [
    // oxlint-disable-next-line no-empty-pattern -- Playwright requires an object pattern for auto fixtures.
    async ({}, use, testInfo) => {
      startSpecTrace();
      try {
        await use();
      } finally {
        const trace = finishSpecTrace();
        if (trace) {
          await testInfo.attach("e2e-deps", {
            contentType: "application/json",
            body: JSON.stringify(trace),
          });
        }
      }
    },
    { auto: true },
  ],
  actors: [
    async ({ playwright }, use, workerInfo) => {
      const requests: APIRequestContext[] = [];
      const newRequest = async () => {
        const request = await newProtocolRequest(playwright);
        requests.push(request);
        return request;
      };
      try {
        const [senderRequest, memberRequest] = await Promise.all([newRequest(), newRequest()]);
        const sender = await provisionActor(
          senderRequest,
          `E2E sender ${workerInfo.parallelIndex}`,
          { workspace: true },
        );
        const member = await provisionActor(
          memberRequest,
          `E2E member ${workerInfo.parallelIndex}`,
          {
            workspace: false,
            joinOrganizationId: sender.organizationId,
            joinOrganizationName: sender.organizationName,
          },
        );
        await use({ sender, member });
      } finally {
        await Promise.all(requests.map((request) => request.dispose()));
      }
    },
    { timeout: 30_000 },
  ],

  // Only cross-workspace tests need another owner, with cookies independent of `account`.
  partnerAccount: async ({ playwright }, use, testInfo) => {
    const request = await newProtocolRequest(playwright);
    try {
      await use(await provisionActor(request, `E2E partner ${testInfo.parallelIndex}`));
    } finally {
      await request.dispose();
    }
  },

  workspaceIdentity: [
    async ({ playwright }, use, workerInfo) => {
      const request = await newProtocolRequest(playwright);
      try {
        await use(
          await provisionActor(request, `Workspace owner ${workerInfo.parallelIndex}`, {
            workspace: false,
          }),
        );
      } finally {
        await request.dispose();
      }
    },
    { timeout: 30_000 },
  ],

  request: async ({ playwright }, use) => {
    const request = await newProtocolRequest(playwright);
    await use(request);
    await request.dispose();
  },

  account: async ({ request }, use) => {
    await use(await provisionActor(request, `Account ${randomUUID()}`));
  },

  // Long histories need two independent writers and must not exhaust the shared worker's budget.
  historyActors: async ({ account, playwright }, use) => {
    const request = await newProtocolRequest(playwright);
    try {
      const member = await provisionActor(request, "History member", {
        workspace: false,
        joinOrganizationId: account.organizationId,
        joinOrganizationName: account.organizationName,
      });
      await use({ sender: account, member });
    } finally {
      await request.dispose();
    }
  },

  freshSession: async ({ playwright }, use) => {
    const requests: APIRequestContext[] = [];
    try {
      await use(async (actor) => {
        const request = await newProtocolRequest(playwright);
        requests.push(request);
        const signedIn = await provisionAuthRequest(() =>
          request.post("/api/auth/sign-in/email", {
            data: { email: actor.email, password: actor.password },
          }),
        );
        expect(signedIn.ok(), "The actor signs in to a new session").toBe(true);
        const activated = await request.post("/api/auth/organization/set-active", {
          data: { organizationId: actor.organizationId },
        });
        expect(activated.ok(), "The new session opens the actor's workspace").toBe(true);
        return { ...actor, request, state: await request.storageState() };
      });
    } finally {
      await Promise.all(requests.map((request) => request.dispose()));
    }
  },

  contextPool: [
    async ({ browser }, use) => {
      const idle = new Map<string, BrowserContext[]>();
      const pools = new WeakMap<BrowserContext, BrowserContext[]>();
      await use({
        take: async (viewport, device) => {
          const key = JSON.stringify({ viewport, ...device });
          let pool = idle.get(key);
          if (!pool) idle.set(key, (pool = []));
          const existing = pool.pop();
          const context =
            existing ??
            (await browser.newContext({
              // Fault-injection routes must not be bypassed by a worker's network requests.
              serviceWorkers: "block",
              baseURL: process.env.PLAYWRIGHT_BASE_URL,
              viewport,
              ...device,
            }));
          if (!existing && process.env.E2E_TRACE_DIR) {
            context.on("page", (p) => {
              p.on("request", (req) => recordTracedUrl(req.url()));
            });
          }
          pools.set(context, pool);
          return { context, reused: existing !== undefined };
        },
        release: (contexts) => {
          for (const context of contexts) pools.get(context)!.push(context);
        },
      });
      await Promise.all([...idle.values()].flat().map((context) => context.close()));
    },
    { scope: "worker" },
  ],

  client: async (
    { browser, viewport, hasTouch, isMobile, video, reducedMotion, contextPool, network },
    use,
    testInfo,
  ) => {
    const taken: BrowserContext[] = [];
    const recorded: BrowserContext[] = [];
    const pages: Page[] = [];
    const recordings: Page[] = [];
    const captures: Awaited<ReturnType<typeof network.start>>[] = [];
    try {
      await use(async (actor) => {
        const record = videoMode.parse(video) !== "off";
        let context: BrowserContext;
        let reused = false;
        if (record) {
          context = await browser.newContext({
            serviceWorkers: "block",
            baseURL: process.env.PLAYWRIGHT_BASE_URL,
            viewport,
            hasTouch,
            isMobile,
            storageState: actor.state,
            recordVideo: { dir: testInfo.outputPath("videos"), size: viewport ?? undefined },
          });
          if (process.env.E2E_TRACE_DIR) {
            context.on("page", (p) => {
              p.on("request", (req) => recordTracedUrl(req.url()));
            });
          }
          recorded.push(context);
        } else {
          ({ context, reused } = await contextPool.take(viewport, { hasTouch, isMobile }));
          taken.push(context);
          if (reused) await context.clearCookies();
          await context.addCookies(actor.state.cookies);
        }
        if (process.env.E2E_CAPTURE_NETWORK === "1") {
          captures.push(await network.start({ context }));
        }
        const page = await context.newPage();
        pages.push(page);
        if (reused) {
          // Reused contexts must not carry saved drafts or staged shares into another test.
          const storage = await context.newCDPSession(page);
          try {
            await storage.send("Storage.clearDataForOrigin", {
              origin: process.env.PLAYWRIGHT_BASE_URL!,
              storageTypes: "indexeddb,local_storage,cache_storage",
            });
          } finally {
            await storage.detach();
          }
        }
        if (reducedMotion) await page.emulateMedia({ reducedMotion });
        if (record) recordings.push(page);
        await page.addInitScript(() => {
          try {
            if (sessionStorage.getItem("e2e-storage-cleared")) return;
            localStorage.clear();
            sessionStorage.setItem("e2e-storage-cleared", "true");
          } catch {
            // Pages without an origin, such as about:blank, have no storage.
          }
        });
        const events: RealtimeEvent[] = [];
        const listeners = new Set<() => void>();
        page.on("websocket", (socket) => {
          if (new URL(socket.url()).pathname !== "/api/v1/realtime") return;
          socket.on("framereceived", ({ payload }) => {
            const message = realtimeMessage.parse(JSON.parse(payload.toString()));
            // Only the connection reads the heartbeat; specs wait for events.
            if (message.type === "heartbeat") return;
            events.push(message);
            for (const listener of listeners) listener();
          });
        });
        const waitForEvent: Client["waitForEvent"] = async (since, match, message) => {
          const found = () => events.slice(since).some(match);
          if (!found()) {
            const { promise, resolve } = Promise.withResolvers<void>();
            const listener = () => {
              if (found()) resolve();
            };
            listeners.add(listener);
            const deadline = setTimeout(resolve, expectTimeout);
            try {
              await promise;
            } finally {
              clearTimeout(deadline);
              listeners.delete(listener);
            }
          }
          expect(found(), message).toBe(true);
        };
        return { page, actor, events, waitForEvent };
      });
    } finally {
      try {
        await Promise.all(captures.map((capture) => capture.save()));
      } finally {
        await Promise.all(pages.map((page) => page.close()));
        const changed = taken.filter(
          (context) => changedContexts.has(context) || context.pages().length > 0,
        );
        contextPool.release(taken.filter((context) => !changed.includes(context)));
        await Promise.all([...changed, ...recorded].map((context) => context.close()));
        for (const [index, page] of recordings.entries()) {
          const path = await page.video()?.path();
          if (path)
            await testInfo.attach(`workflow-${index + 1}`, { path, contentType: "video/webm" });
        }
      }
    }
  },
});

export async function visit(
  client: Client,
  conversationId?: string,
  pathname = "/messages",
  params: Record<string, string | undefined> = {},
) {
  const search = new URLSearchParams({ workspaceId: client.actor.organizationId });
  for (const [key, value] of Object.entries({ conversationId, ...params }))
    if (value) search.set(key, value);
  const since = client.events.length;
  await client.page.goto(`${pathname}?${search}`);
  await client.waitForEvent(
    since,
    (event) => event.type === "ready",
    "The real authenticated WebSocket completes its ready handshake",
  );
  await expect
    .poll(
      () =>
        client.page
          .getByText(
            /Reconnecting to live updates|Live updates disconnected|some data failed to refresh/,
          )
          .count(),
      { message: "Live updates finish refreshing the initial page", intervals: [50] },
    )
    .toBe(0);
}

type MessagingInput =
  | Omit<z.input<typeof conversationInput>, "organizationId">
  | Omit<z.input<typeof messageInput>, "organizationId">;

export async function post<T>(
  actor: Actor,
  path:
    | "messaging/conversations"
    | "messaging/messages"
    | "tasks/mutations"
    | "context/discussion"
    | "context/source-tasks"
    | "connections/invite"
    | "messaging/sharing/organization",
  data:
    | MessagingInput
    | TasksWrite
    | Omit<z.input<typeof connectionInviteInput>, "organizationId">
    | Omit<z.input<typeof sharingOrganizationInput>, "organizationId">
    | z.input<typeof contextSourceTask>
    | z.input<typeof contextEntity>,
) {
  const response = await actor.request.post(`/api/v1/${path}`, {
    data: { organizationId: actor.organizationId, ...data },
  });
  expect(response.ok(), `${path} fixture succeeds (HTTP ${response.status()})`).toBe(true);
  const result: ServiceResult<T> = await response.json();
  if (!result.success) throw new Error(result.error.message);
  return result.data;
}

/**
 * A private channel with the given workspace members. Each partner joins through their own
 * organization, which the fixture connects and shares the channel with, as admins do in the app.
 */
export async function conversation(actor: Actor, emails: string[] = [], partners: Actor[] = []) {
  const partnerEmails = new Set(partners.map((partner) => partner.email));
  const created = await post<{ id: string; name: string }>(actor, "messaging/conversations", {
    kind: "channel",
    name: `e2e-${randomUUID()}`,
    private: true,
    emails: emails.filter((email) => !partnerEmails.has(email)),
  });
  for (const partner of partners) await sharePartnerChannel(actor, partner, created.id);
  return created;
}

/** Connects the two organizations, then shares the channel and adds the partner. */
async function sharePartnerChannel(host: Actor, partner: Actor, conversationId: string) {
  const invitation = await post<{ id: string }>(host, "connections/invite", {
    email: partner.email,
  });
  const accepted = await partner.request.post("/api/v1/messaging/sharing/accept", {
    data: { invitationId: invitation.id, organizationId: partner.organizationId },
  });
  expect(accepted.ok(), "connection fixture succeeds").toBe(true);
  const shared = await host.request.post("/api/v1/messaging/sharing/organization", {
    data: {
      organizationId: host.organizationId,
      conversationId,
      partnerOrganizationId: partner.organizationId,
    },
  });
  if (!shared.ok()) {
    expect(shared.status()).toBe(400);
    expect(await shared.json()).toMatchObject({
      success: false,
      error: {
        code: "INVALID_INPUT",
        message: "This channel is already shared with this organization.",
      },
    });
  }
  const added = await host.request.post("/api/v1/messaging/members", {
    data: { organizationId: host.organizationId, conversationId, emails: [partner.email] },
  });
  expect(added.ok(), "partner member fixture succeeds").toBe(true);
}

export async function send(page: Page, body: string, label: string | RegExp = /^Message /) {
  const editor = page.getByRole("textbox", { name: label });
  await editor.fill(body);
  await editor.press("Enter");
}

export function conversationButton(page: Page, name: string) {
  return page
    .getByRole("complementary", { name: "Conversations", exact: true })
    .getByRole("link")
    .filter({ has: page.getByText(name, { exact: true }) });
}

export async function expectChange(
  client: Client,
  since: number,
  domain: string,
  conversationId?: string,
) {
  await client.waitForEvent(
    since,
    (event) =>
      event.type === "change" &&
      event.domain === domain &&
      event.organizationId === client.actor.organizationId &&
      (!conversationId || event.conversationId === conversationId),
    `A real ${domain} WebSocket event reaches the recipient's organization`,
  );
}

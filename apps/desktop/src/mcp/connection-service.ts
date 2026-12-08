import type { AgentWorkStore } from "@substrate/client-storage/agent-work";
import { oauthStateKey } from "@substrate/client-storage/agent-work";
import type { HarnessCatalog } from "@substrate/contracts/agents";
import {
  harnessIdSchema,
  mcpCatalog,
  mcpCatalogEntry,
  mcpConnectionSchema,
  mcpCredentialRequestSchema,
  mcpSecretScope,
  oauthClientSecretKey,
  type McpConnection,
  type McpConnectionTest,
  type McpConnectionView,
  type McpCredentialRequest,
  type McpCredentials,
} from "@substrate/contracts/harness-runtime";
import type { rendererMcpSchemas } from "@substrate/contracts/harness/ipc";

import { requireHomedHere } from "../harness/controller/local-configuration.ts";
import { probeConnection, type ProbeResult, type ProbeTarget } from "./connection-probe.ts";
import {
  accessToken,
  readOAuthState,
  signIn,
  SignInFailed,
  SignInRequired,
  signInState,
  type LoopbackCallback,
  type OAuthConnection,
  type OAuthState,
} from "./oauth.ts";
import { iconDataUri, pickIcon, type IconFetch } from "./server-icon.ts";
import type { SecretCipher } from "./vault.ts";
import type { FetchLike } from "@modelcontextprotocol/sdk/shared/transport.js";
import { setTimeout } from "node:timers/promises";
import type { z } from "zod";

type ConnectionStore = AgentWorkStore["mcpConnections"];
type Input<K extends keyof typeof rendererMcpSchemas> = z.output<(typeof rendererMcpSchemas)[K]>;

class McpConnectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "McpConnectionError";
  }
}

/** A readable ID from a name, unique among the organization's connections. */
export function connectionId(name: string, taken: ReadonlySet<string>) {
  const base =
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^[-_]+|-+$/g, "")
      .slice(0, 100) || "server";
  const free = (id: string) => !taken.has(id) && id !== "substrate";
  if (free(base)) return base;
  for (let index = 2; ; index++) if (free(`${base}-${index}`)) return `${base}-${index}`;
}

/** How long a save or sign-in waits for the server's icon. */
const iconWaitMs = 8_000;

/** Where the connection points. A new target needs a new icon. */
const target = (connection: McpConnection) =>
  connection.transport === "stdio" ? connection.command : connection.url;

/** A catalog connection on the provider's free tier: no key and no sign-in. */
const freeTier = (connection: McpConnection) =>
  connection.transport !== "stdio" &&
  connection.auth.type === "none" &&
  !connection.secretHeaders.length &&
  mcpCatalogEntry(connection.catalogId)?.auth.some((auth) => auth.type === "none");

/** The SDK reports the HTTP status only in the error text. */
const rateLimited = (message: string) => /\b429\b|too many requests|rate.?limit/i.test(message);

const remoteOAuth = (connection: McpConnection) =>
  connection.transport !== "stdio" && connection.auth.type === "oauth"
    ? { url: connection.url, auth: connection.auth }
    : undefined;

/**
 * The owner's MCP connections on this desktop. Secret values are encrypted with the vault
 * before they reach the database, are decrypted only here, and leave main only toward the
 * harness worker when a session uses them.
 */
export function createMcpConnectionService(options: {
  organization: () => Promise<{ organizationId: string; catalog: () => Promise<HarnessCatalog> }>;
  store: (organizationId: string) => Promise<ConnectionStore>;
  cipher: SecretCipher;
  openBrowser: (url: string) => void;
  now?: () => number;
  fetch?: FetchLike;
  probe?: (target: ProbeTarget) => Promise<ProbeResult>;
  /** Downloads a server's icon. */
  fetchIcon?: IconFetch;
  listen?: (port: number) => Promise<LoopbackCallback>;
}) {
  const now = options.now ?? (() => Date.now());
  const probe = options.probe ?? probeConnection;
  const signIns = new Map<string, AbortController>();
  /** Catalog logos downloaded in this run, by catalog ID. A failed one is tried again later. */
  const catalogLogos = new Map<string, string>();
  /** OAuth state changes run one at a time per connection, so refreshes don't race. */
  const locks = new Map<string, Promise<unknown>>();
  function locked<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = locks.get(key) ?? Promise.resolve();
    const result = previous.then(task, task);
    const settled = result.catch(() => {});
    locks.set(key, settled);
    void settled.then(() => {
      if (locks.get(key) === settled) locks.delete(key);
    });
    return result;
  }

  async function scope() {
    const { organizationId, catalog } = await options.organization();
    return { organizationId, catalog, store: await options.store(organizationId) };
  }

  async function required(store: ConnectionStore, organizationId: string, id: string) {
    const found = await store.get(organizationId, id);
    if (!found) throw new McpConnectionError("This connection no longer exists.");
    return found.connection;
  }

  function storedOAuthState(secrets: Record<string, string>): OAuthState {
    const sealed = secrets[oauthStateKey];
    return sealed ? readOAuthState(options.cipher.decrypt(sealed)) : {};
  }

  async function oauthConnection(
    store: ConnectionStore,
    organizationId: string,
    connection: McpConnection,
  ): Promise<OAuthConnection> {
    const oauth = remoteOAuth(connection);
    if (!oauth) throw new McpConnectionError(`${connection.name} doesn't use OAuth sign-in.`);
    const secrets = await store.secrets(organizationId, connection.id);
    const sealedSecret = secrets[oauthClientSecretKey];
    return {
      serverUrl: oauth.url,
      auth: oauth.auth,
      clientSecret: sealedSecret ? options.cipher.decrypt(sealedSecret) : undefined,
      state: storedOAuthState(secrets),
      now,
      fetch: options.fetch,
    };
  }

  const saveOAuthState = (
    store: ConnectionStore,
    organizationId: string,
    id: string,
    state: OAuthState,
  ) =>
    store.setOAuthState(organizationId, id, options.cipher.encrypt(JSON.stringify(state)), now());

  /** Secret headers and environment, with a current OAuth token. */
  async function resolve(
    store: ConnectionStore,
    organizationId: string,
    connection: McpConnection,
    refresh: boolean,
  ): Promise<McpCredentials> {
    const secrets = await store.secrets(organizationId, connection.id);
    const open = (name: string) =>
      Object.hasOwn(secrets, name) ? options.cipher.decrypt(secrets[name]) : undefined;
    const pick = (names: string[]) =>
      Object.fromEntries(
        names.flatMap((name) => {
          const value = open(name);
          return value === undefined ? [] : [[name, value]];
        }),
      );
    if (connection.transport === "stdio")
      return { status: "ready", headers: {}, environment: pick(connection.secretEnvironment) };
    const headers = pick(connection.secretHeaders);
    if (connection.auth.type !== "oauth") return { status: "ready", headers, environment: {} };
    return locked(`${organizationId}/${connection.id}`, async () => {
      const oauth = await oauthConnection(store, organizationId, connection);
      const before = JSON.stringify(oauth.state);
      try {
        const token = await accessToken(oauth, refresh);
        return {
          status: "ready" as const,
          headers: { ...headers, Authorization: `Bearer ${token}` },
          environment: {},
        };
      } catch (error) {
        if (error instanceof SignInRequired) return { status: "sign-in-required" as const };
        throw error;
      } finally {
        if (JSON.stringify(oauth.state) !== before)
          await saveOAuthState(store, organizationId, connection.id, oauth.state);
      }
    });
  }

  function view(
    stored: Awaited<ReturnType<ConnectionStore["list"]>>[number],
    secrets: Record<string, string>,
  ): McpConnectionView {
    const { connection } = stored;
    return {
      connection,
      storedSecrets: stored.secrets.filter((name) => name !== oauthStateKey),
      signIn: remoteOAuth(connection)
        ? signInState(storedOAuthState(secrets), now())
        : "not-required",
      agentIds: stored.agentIds,
      icon: stored.icon,
      updatedAt: stored.updatedAt,
    };
  }

  /** Connects with the connection's current credentials, and keeps the icon it names. */
  async function connect(
    store: ConnectionStore,
    organizationId: string,
    connection: McpConnection,
  ): Promise<ProbeResult> {
    const credentials = await resolve(store, organizationId, connection, false).catch(
      () => undefined,
    );
    if (!credentials)
      return {
        test: {
          status: "failed",
          message: "Substrate could not refresh the sign-in. Sign in again.",
        },
        icons: [],
      };
    if (credentials.status === "sign-in-required")
      return {
        test: { status: "sign-in-required", message: "Sign in to use this connection." },
        icons: [],
      };
    const result = await probe(
      connection.transport === "stdio"
        ? {
            transport: "stdio",
            command: connection.command,
            args: connection.args,
            environment: { ...connection.environment, ...credentials.environment },
          }
        : {
            transport: connection.transport,
            url: connection.url,
            headers: { ...connection.headers, ...credentials.headers },
          },
    );
    if (result.test.status === "failed" && freeTier(connection) && rateLimited(result.test.message))
      return {
        test: {
          status: "failed",
          message:
            "The free tier's rate limit was reached. Try again later, or sign in or add an API key for higher limits.",
        },
        icons: [],
      };
    if (result.test.status === "connected") {
      const icon = pickIcon(result.icons);
      // A local command can reach any host itself; a remote server names icons on its own origin.
      const origin = connection.transport === "stdio" ? undefined : new URL(connection.url).origin;
      const uri = icon && (await iconDataUri(icon, options.fetchIcon, origin));
      await store.setIcon(organizationId, connection.id, uri ?? null);
    }
    return result;
  }

  /** Best effort, and bounded: an icon never holds up a save or a sign-in for long. */
  async function refreshIcon(store: ConnectionStore, organizationId: string, id: string) {
    const found = await store.get(organizationId, id);
    if (!found) return;
    await Promise.race([
      connect(store, organizationId, found.connection).catch(() => undefined),
      setTimeout(iconWaitMs),
    ]);
  }

  return {
    /** Servers name their icon only after sign-in, so the catalog brings its own logos. */
    async catalogLogos(): Promise<Record<string, string>> {
      await Promise.all(
        mcpCatalog
          .filter((entry) => !catalogLogos.has(entry.id))
          .map(async (entry) => {
            const uri = await iconDataUri({ src: entry.logoUrl }, options.fetchIcon);
            if (uri) catalogLogos.set(entry.id, uri);
          }),
      );
      return Object.fromEntries(catalogLogos);
    },
    async list(): Promise<McpConnectionView[]> {
      const { organizationId, store } = await scope();
      const stored = await store.list(organizationId);
      return Promise.all(
        stored.map(async (entry) =>
          view(
            entry,
            remoteOAuth(entry.connection)
              ? await store.secrets(organizationId, entry.connection.id)
              : {},
          ),
        ),
      );
    },
    async save(input: Input<"save">) {
      const { organizationId, catalog, store } = await scope();
      if (input.agentId) requireHomedHere(await catalog(), input.agentId);
      const existing = await store.list(organizationId);
      const id =
        input.connection.id ??
        connectionId(input.connection.name, new Set(existing.map((entry) => entry.connection.id)));
      const connection = mcpConnectionSchema.parse({ ...input.connection, id });
      const before = existing.find((entry) => entry.connection.id === id)?.connection;
      const changes: Record<string, string | null> = {};
      for (const [name, value] of Object.entries(input.secrets ?? {}))
        changes[name] = value === null ? null : options.cipher.encrypt(value);
      // A sign-in belongs to one server and one client. Changing either needs a new sign-in.
      const oauth = remoteOAuth(connection);
      const previous = before && remoteOAuth(before);
      if (
        oauth &&
        previous &&
        (oauth.url !== previous.url || oauth.auth.clientId !== previous.auth.clientId)
      )
        changes[oauthStateKey] = null;
      // A secret never follows a connection to another origin: the owner enters it again.
      const moved = !!before && mcpSecretScope(before) !== mcpSecretScope(connection);
      await store.save(organizationId, connection, now(), changes, moved);
      if (input.agentId) await store.setAgent(organizationId, input.agentId, id, true, now());
      // A remote server can be asked for its icon at once. A local command runs only when the
      // owner tests it or a session starts it.
      if (before && target(before) !== target(connection))
        await store.setIcon(organizationId, id, null);
      if (connection.transport !== "stdio") await refreshIcon(store, organizationId, id);
      return { id };
    },
    async delete({ id }: Input<"delete">) {
      const { organizationId, store } = await scope();
      signIns.get(`${organizationId}/${id}`)?.abort();
      await locked(`${organizationId}/${id}`, () => store.delete(organizationId, id));
    },
    async setAgent({ agentId, connectionId: id, enabled }: Input<"setAgent">) {
      const { organizationId, catalog, store } = await scope();
      requireHomedHere(await catalog(), harnessIdSchema.parse(agentId));
      await store.setAgent(organizationId, agentId, id, enabled, now());
    },
    async test({ id }: Input<"test">): Promise<McpConnectionTest> {
      const { organizationId, store } = await scope();
      const connection = await required(store, organizationId, id);
      return (await connect(store, organizationId, connection)).test;
    },
    async signIn({ id }: Input<"signIn">) {
      const { organizationId, store } = await scope();
      const key = `${organizationId}/${id}`;
      signIns.get(key)?.abort();
      const controller = new AbortController();
      signIns.set(key, controller);
      try {
        await locked(key, async () => {
          const connection = await required(store, organizationId, id);
          const oauth = await oauthConnection(store, organizationId, connection);
          try {
            await signIn(oauth, {
              openBrowser: options.openBrowser,
              signal: controller.signal,
              listen: options.listen,
            });
          } catch (error) {
            if (error instanceof SignInFailed) throw new McpConnectionError(error.message);
            throw new McpConnectionError(
              `${connection.name} sign-in failed: ${error instanceof Error ? error.message : "unknown error"}`,
            );
          }
          await saveOAuthState(store, organizationId, id, oauth.state);
        });
      } finally {
        if (signIns.get(key) === controller) signIns.delete(key);
      }
      // Now the server answers, so it can name its icon.
      await refreshIcon(store, organizationId, id);
    },
    async cancelSignIn({ id }: Input<"cancelSignIn">) {
      const { organizationId } = await scope();
      signIns.get(`${organizationId}/${id}`)?.abort();
    },
    async signOut({ id }: Input<"signOut">) {
      const { organizationId, store } = await scope();
      await locked(`${organizationId}/${id}`, async () => {
        const connection = await required(store, organizationId, id);
        const oauth = await oauthConnection(store, organizationId, connection);
        // Keep the client registration; only the tokens end.
        await saveOAuthState(store, organizationId, id, { ...oauth.state, tokens: undefined });
      });
    },
    /** For the harness worker: the credentials of one connection, refreshed when asked. */
    async credentials(raw: McpCredentialRequest): Promise<McpCredentials> {
      const request = mcpCredentialRequestSchema.parse(raw);
      const store = await options.store(request.organizationId);
      const connection = await required(store, request.organizationId, request.connectionId);
      return resolve(store, request.organizationId, connection, request.refresh === true);
    },
  };
}

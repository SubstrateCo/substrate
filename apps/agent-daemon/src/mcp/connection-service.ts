import type { AgentWorkStore } from "@substrate/client-storage/agent-work";
import { oauthStateKey } from "@substrate/client-storage/agent-work";
import type { HarnessCatalog } from "@substrate/contracts/agents";
import {
  catalogTokenForUrl,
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
import { discoverAuth } from "./auth-discovery.ts";
import type { ProbeResult, ProbeTarget } from "./connection-probe.ts";
import { createConnectionWork } from "./connection-work.ts";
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
import { Effect } from "effect";
import { isDeepStrictEqual } from "node:util";
import type { z } from "zod";

type ConnectionStore = AgentWorkStore["mcpConnections"];
type ConnectionWork = ReturnType<typeof createConnectionWork>;
type Input<K extends keyof typeof rendererMcpSchemas> = z.output<(typeof rendererMcpSchemas)[K]>;

class McpConnectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "McpConnectionError";
  }
}

/** The store adds a suffix if this ID is taken. */
function connectionId(name: string) {
  const base =
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^[-_]+|-+$/g, "")
      .slice(0, 100) || "server";
  return base === "substrate" ? "substrate-2" : base;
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
  probe?: (target: ProbeTarget, signal?: AbortSignal) => Promise<ProbeResult>;
  /** Downloads a server's icon. */
  fetchIcon?: IconFetch;
  listen?: (port: number) => Promise<LoopbackCallback>;
  onChange?: (scope: {
    organizationId: string;
    connectionId: string;
    agentId?: string;
  }) => Promise<void>;
}) {
  const now = options.now ?? (() => Date.now());
  let work = createConnectionWork();
  /** Catalog logos downloaded in this run, by catalog ID. A failed one is tried again later. */
  const catalogLogos = new Map<string, string>();

  async function scope() {
    const owner = work;
    const { organizationId, catalog } = await options.organization();
    const store = await options.store(organizationId);
    owner.signal.throwIfAborted();
    return { organizationId, catalog, store, owner };
  }

  async function required(store: ConnectionStore, organizationId: string, id: string) {
    const found = await store.get(organizationId, id);
    if (!found) throw new McpConnectionError("This connection no longer exists.");
    return found.connection;
  }

  async function storedOAuthState(secrets: Record<string, string>): Promise<OAuthState> {
    const sealed = secrets[oauthStateKey];
    return sealed ? readOAuthState(await options.cipher.decrypt(sealed)) : {};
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
      clientSecret: sealedSecret ? await options.cipher.decrypt(sealedSecret) : undefined,
      state: await storedOAuthState(secrets),
      now,
      fetch: options.fetch,
    };
  }

  const saveOAuthState = async (
    store: ConnectionStore,
    organizationId: string,
    id: string,
    state: OAuthState,
    resetConnection = false,
  ) =>
    store.setOAuthState(
      organizationId,
      id,
      await options.cipher.encrypt(JSON.stringify(state)),
      now(),
      resetConnection,
    );

  function resolve(
    store: ConnectionStore,
    organizationId: string,
    id: string,
    refresh: boolean,
    owner: ConnectionWork,
    revision?: number,
    signal = owner.signal,
  ) {
    return owner.locked(`${organizationId}/${id}`, async () => {
      signal.throwIfAborted();
      const found = await store.get(organizationId, id);
      if (!found || (revision !== undefined && found.updatedAt !== revision))
        throw new McpConnectionError("This connection changed. Reopen the session.");
      const credentials = await readCredentials(
        store,
        organizationId,
        found.connection,
        refresh,
        signal,
      );
      signal.throwIfAborted();
      return { ...found, credentials };
    });
  }

  /** Secret headers and environment, with a current OAuth token. */
  async function readCredentials(
    store: ConnectionStore,
    organizationId: string,
    connection: McpConnection,
    refresh: boolean,
    signal: AbortSignal,
  ): Promise<McpCredentials> {
    const secrets = await store.secrets(organizationId, connection.id);
    signal.throwIfAborted();
    const pick = async (names: string[]) => {
      const values = new Map<string, string>();
      for (const name of names) {
        const sealed = Object.hasOwn(secrets, name) ? secrets[name] : undefined;
        if (sealed !== undefined) values.set(name, await options.cipher.decrypt(sealed));
      }
      signal.throwIfAborted();
      return Object.fromEntries(values);
    };
    if (connection.transport === "stdio")
      return {
        status: "ready",
        headers: {},
        environment: await pick(connection.secretEnvironment),
      };
    const headers = await pick(connection.secretHeaders);
    if (connection.auth.type !== "oauth") return { status: "ready", headers, environment: {} };
    const oauth = await oauthConnection(store, organizationId, connection);
    const before = JSON.stringify(oauth.state);
    try {
      const token = await accessToken(oauth, refresh, signal);
      signal.throwIfAborted();
      return {
        status: "ready" as const,
        headers: { ...headers, Authorization: `Bearer ${token}` },
        environment: {},
      };
    } catch (error) {
      if (error instanceof SignInRequired) return { status: "sign-in-required" as const };
      throw error;
    } finally {
      if (!signal.aborted && JSON.stringify(oauth.state) !== before)
        await saveOAuthState(store, organizationId, connection.id, oauth.state);
    }
  }

  async function view(
    stored: Awaited<ReturnType<ConnectionStore["list"]>>[number],
    secrets: Record<string, string>,
  ): Promise<McpConnectionView> {
    const { connection } = stored;
    return {
      connection,
      storedSecrets: stored.secrets.filter((name) => name !== oauthStateKey),
      signIn: await localSignIn(connection, secrets),
      agentIds: stored.agentIds,
      icon: stored.icon,
      updatedAt: stored.updatedAt,
    };
  }

  async function localSignIn(connection: McpConnection, secrets: Record<string, string>) {
    if (!remoteOAuth(connection)) return "not-required" as const;
    try {
      return signInState(await storedOAuthState(secrets), now());
    } catch {
      return "signed-out" as const;
    }
  }

  /** Connects with the connection's current credentials, and keeps the icon it names. */
  async function connect(
    store: ConnectionStore,
    organizationId: string,
    id: string,
    owner: ConnectionWork,
    signal = owner.signal,
    revision?: number,
  ): Promise<ProbeResult> {
    signal.throwIfAborted();
    const resolved = await resolve(store, organizationId, id, false, owner, revision, signal).catch(
      () => undefined,
    );
    if (!resolved)
      return {
        test: {
          status: "failed",
          message: "Substrate could not refresh the sign-in. Sign in again.",
        },
        icons: [],
      };
    const { connection, credentials } = resolved;
    if (credentials.status === "sign-in-required")
      return {
        test: { status: "sign-in-required", message: "Sign in to use this connection." },
        icons: [],
      };
    const probe = options.probe ?? (await import("./connection-probe.ts")).probeConnection;
    signal.throwIfAborted();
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
      signal,
    );
    signal.throwIfAborted();
    if (result.test.status === "failed" && freeTier(connection) && rateLimited(result.test.message))
      return {
        test: {
          status: "failed",
          message:
            "The free tier's rate limit was reached. Try again later, or sign in or add an API key for higher limits.",
        },
        icons: [],
      };
    if (result.test.status === "connected")
      await saveIcon(store, organizationId, id, resolved.updatedAt, result, signal);
    return result;
  }

  async function saveIcon(
    store: ConnectionStore,
    organizationId: string,
    id: string,
    revision: number,
    result: ProbeResult,
    signal: AbortSignal,
  ) {
    const icon = pickIcon(result.icons);
    const uri = icon && (await iconDataUri(icon, options.fetchIcon, signal));
    signal.throwIfAborted();
    if (icon && !uri) console.warn("MCP server icon download failed.", { id });
    await store.setIcon(organizationId, id, revision, uri ?? null);
  }

  /** Best effort, and bounded: an icon never holds up a save or a sign-in for long. */
  async function refreshIcon(
    store: ConnectionStore,
    organizationId: string,
    id: string,
    owner: ConnectionWork,
    saved?: { revision: number; checked?: ProbeResult },
  ) {
    if (owner.signal.aborted) return;
    const deadline = new AbortController();
    const signal = AbortSignal.any([owner.signal, deadline.signal]);
    const timer = setTimeout(() => deadline.abort(), iconWaitMs);
    try {
      const stopped = new Promise<void>((resolve) => {
        signal.addEventListener("abort", () => resolve(), { once: true });
      });
      const lookup = saved?.checked
        ? saveIcon(store, organizationId, id, saved.revision, saved.checked, signal)
        : connect(store, organizationId, id, owner, signal, saved?.revision);
      await Promise.race([stopped, lookup]).catch(() => undefined);
    } finally {
      clearTimeout(timer);
      deadline.abort();
    }
  }

  return {
    reset() {
      const previous = work;
      work = createConnectionWork();
      return previous.close();
    },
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
    async favicon({ id, revision }: Input<"favicon">) {
      const { organizationId, store, owner } = await scope();
      const row = await store.get(organizationId, id);
      if (!row || row.updatedAt !== revision || row.connection.transport === "stdio") return null;
      owner.signal.throwIfAborted();
      const { origin } = new URL(row.connection.url);
      // Resend only serves its favicon on the main site.
      const site = origin === "https://mcp.resend.com" ? "https://resend.com" : origin;
      const uri = await iconDataUri(
        { src: `${site}/favicon.ico` },
        options.fetchIcon,
        owner.signal,
      );
      if (!uri) console.warn("MCP favicon unavailable.", { id });
      return uri ?? null;
    },
    async list(): Promise<McpConnectionView[]> {
      const { organizationId, store } = await scope();
      const stored = await store.list(organizationId);
      return Promise.all(
        stored.map(async (entry) =>
          view(
            entry,
            remoteOAuth(entry.connection)
              ? await store.secrets(organizationId, entry.connection.id).catch(() => ({}))
              : {},
          ),
        ),
      );
    },
    async save(input: Input<"save">) {
      const { organizationId, catalog, store, owner } = await scope();
      if (input.agentId) requireHomedHere(await catalog(), input.agentId);
      const changes: Record<string, string | null> = {};
      for (const [name, value] of Object.entries(input.secrets ?? {}))
        changes[name] = value === null ? null : await options.cipher.encrypt(value);
      let checked: ProbeResult | undefined;
      let auth = input.connection.auth;
      if (input.discoverAuth) {
        const draft = mcpConnectionSchema.parse({
          ...input.connection,
          id: input.connection.id ?? "preview",
        });
        if (draft.transport === "stdio" || draft.auth.type !== "none")
          throw new McpConnectionError(
            "Automatic detection requires a remote server without OAuth configured.",
          );
        const token = catalogTokenForUrl(draft.url);
        const [header] = draft.secretHeaders;
        const credential = header && input.secrets?.[header];
        const verifying =
          header && credential && (header === "Authorization" || header === token?.header);
        if (
          draft.secretHeaders.length > 1 ||
          (header && !verifying) ||
          Object.keys(draft.headers).length
        )
          throw new McpConnectionError("Use automatic detection without custom headers.");
        const probe = options.probe ?? (await import("./connection-probe.ts")).probeConnection;
        checked = await probe(
          {
            transport: draft.transport,
            url: draft.url,
            headers: header && credential ? { [header]: credential } : {},
          },
          owner.signal,
        );
        if (checked.test.status === "failed")
          throw new McpConnectionError(
            "Could not connect. Check the URL or use Advanced settings to configure access.",
          );
        if (checked.test.status === "sign-in-required") {
          if (verifying)
            throw new McpConnectionError(
              "The server rejected those credentials. Check them and try again.",
            );
          const detected = await discoverAuth(
            draft.url,
            checked.challenge,
            owner.signal,
            options.fetch,
          );
          if (!detected)
            throw new McpConnectionError(
              "This server requires credentials. Open Advanced settings to add a header or choose OAuth.",
            );
          if (detected.credentialsRequired)
            return { credentialsRequired: detected.credentialsRequired };
          auth = { type: "oauth", scopes: detected.scopes };
          changes[oauthStateKey] = await options.cipher.encrypt(
            JSON.stringify({ discovery: detected.discovery }),
          );
        }
        owner.signal.throwIfAborted();
      }
      const create = input.connection.id === undefined;
      const base = input.connection.id ?? connectionId(input.connection.name);
      const draft = mcpConnectionSchema.parse({ ...input.connection, id: base, auth });
      const { connection, updatedAt } = await owner.locked(
        `${organizationId}/${base}`,
        async () => {
          const before = create ? undefined : (await store.get(organizationId, base))?.connection;
          const oauth = remoteOAuth(draft);
          const previous = before && remoteOAuth(before);
          if (
            oauth &&
            previous &&
            (oauth.url !== previous.url ||
              oauth.auth.clientId !== previous.auth.clientId ||
              !isDeepStrictEqual(oauth.auth.scopes ?? [], previous.auth.scopes ?? []))
          )
            changes[oauthStateKey] ??= null;
          return store.save(organizationId, draft, now(), changes, {
            create,
            agentId: input.agentId,
            replaceSecrets: !!before && mcpSecretScope(before) !== mcpSecretScope(draft),
            clearIcon: !!before && target(before) !== target(draft),
          });
        },
      );
      const { id } = connection;
      await options.onChange?.({ organizationId, connectionId: id });
      if (checked?.test.status === "sign-in-required") return { id, signInRequired: true };
      if (connection.transport !== "stdio")
        await refreshIcon(store, organizationId, id, owner, { revision: updatedAt, checked });
      return { id };
    },
    async delete({ id }: Input<"delete">) {
      const { organizationId, store, owner } = await scope();
      await owner.cancel(`${organizationId}/${id}`);
      await owner.locked(`${organizationId}/${id}`, () => store.delete(organizationId, id));
      await options.onChange?.({ organizationId, connectionId: id });
    },
    async setAgent({ agentId, connectionId: id, enabled }: Input<"setAgent">) {
      const { organizationId, catalog, store } = await scope();
      requireHomedHere(await catalog(), harnessIdSchema.parse(agentId));
      await store.setAgent(organizationId, agentId, id, enabled, now());
      await options.onChange?.({ organizationId, connectionId: id, agentId });
    },
    async test({ id }: Input<"test">): Promise<McpConnectionTest> {
      const { organizationId, store, owner } = await scope();
      return (await connect(store, organizationId, id, owner)).test;
    },
    async signIn({ id }: Input<"signIn">) {
      const { organizationId, store, owner } = await scope();
      const key = `${organizationId}/${id}`;
      try {
        await owner.signIn(
          key,
          Effect.gen(function* () {
            const connection = yield* Effect.promise(() => required(store, organizationId, id));
            const oauth = yield* Effect.promise(() =>
              oauthConnection(store, organizationId, connection),
            );
            yield* signIn(oauth, {
              openBrowser: options.openBrowser,
              listen: options.listen,
            });
            yield* Effect.uninterruptible(
              Effect.promise(() => saveOAuthState(store, organizationId, id, oauth.state, true)),
            );
          }),
        );
      } catch (error) {
        if (error instanceof SignInFailed || error instanceof SignInRequired)
          throw new McpConnectionError(error.message);
        throw error;
      }
      await options.onChange?.({ organizationId, connectionId: id });
      await refreshIcon(store, organizationId, id, owner);
    },
    async cancelSignIn({ id }: Input<"cancelSignIn">) {
      const { organizationId, owner } = await scope();
      await owner.cancel(`${organizationId}/${id}`);
    },
    async signOut({ id }: Input<"signOut">) {
      const { organizationId, store, owner } = await scope();
      await owner.cancel(`${organizationId}/${id}`);
      await owner.locked(`${organizationId}/${id}`, async () => {
        const connection = await required(store, organizationId, id);
        const oauth = await oauthConnection(store, organizationId, connection);
        await saveOAuthState(
          store,
          organizationId,
          id,
          { ...oauth.state, tokens: undefined },
          true,
        );
      });
      await options.onChange?.({ organizationId, connectionId: id });
    },
    /** For the harness worker: the credentials of one connection, refreshed when asked. */
    async credentials(raw: McpCredentialRequest): Promise<McpCredentials> {
      const request = mcpCredentialRequestSchema.parse(raw);
      const owner = work;
      const store = await options.store(request.organizationId);
      const result = await resolve(
        store,
        request.organizationId,
        request.connectionId,
        request.refresh === true,
        owner,
        request.revision,
      );
      return result.credentials;
    },
  };
}

import { createWorkspaceCacheTransport } from "./workspace-cache.ts";
import { assert, choice, host, test, type Choice } from "@anomaly/tear/mbt";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const backend = "https://cache.example.test";
const url = `${backend}/api/v1/messaging/messages?organizationId=org&conversationId=one`;
const body = '{"success":true,"data":[{"id":"private"}]}';
const etag = `"${createHash("sha256").update(body).digest("hex")}"`;
type Action =
  | { op: "read"; status: 200 | 304 }
  | { op: "clear" | "clear-other" | "reset" | "account" | "deliver" }
  | { op: "deny"; status: 401 | 403 | 404 };
type App = {
  directory: string;
  cache: ReturnType<typeof createWorkspaceCacheTransport>;
  identity: { account: number };
  pending?: { deliver: () => void; accepted: Promise<boolean>; invalidated: boolean };
};

// Keep the network reply open across rounds so a later decision can overtake it.
const transport = host({
  async open(): Promise<App> {
    const directory = await mkdtemp(join(tmpdir(), "workspace-revocation-"));
    const identity = { account: 0 };
    return {
      directory,
      identity,
      cache: createWorkspaceCacheTransport({
        directory,
        backend,
        cookie: () => `session=${identity.account}`,
      }),
    };
  },
  async act(app: App, action: Action) {
    if (action.op === "read" && !app.pending) {
      // A 304 must exercise real stored bytes, not an artificial missing-validator retry.
      if (action.status === 304) {
        await app.cache.fetch(
          url,
          {},
          async () => new Response(body, { headers: { etag, "content-type": "application/json" } }),
        );
      }
      const started = Promise.withResolvers<void>();
      const response = Promise.withResolvers<Response>();
      const accepted = app.cache
        .fetch(url, {}, (_value, init) => {
          if (action.status === 304) {
            assert(
              new Headers(init.headers).get("if-none-match") === etag,
              "stored-validator-sent",
            );
          }
          started.resolve();
          return response.promise;
        })
        .then(
          async (result) => result.ok && (await result.text()) === body,
          (error) => {
            started.reject(error);
            return false;
          },
        );
      app.pending = {
        deliver: () =>
          response.resolve(
            new Response(action.status === 304 ? null : body, {
              status: action.status,
              headers: { etag, "content-type": "application/json" },
            }),
          ),
        accepted,
        invalidated: false,
      };
      await started.promise;
    } else if (action.op === "deliver" && app.pending) {
      const pending = app.pending;
      app.pending = undefined;
      pending.deliver();
      const accepted = await pending.accepted;
      assert(accepted !== pending.invalidated, "only-current-read-delivered");
      if (pending.invalidated)
        assert((await app.cache.stats("org")).messaging === 0, "retired-read-never-persisted");
    } else if (app.pending && !app.pending.invalidated) {
      if (action.op === "clear") await app.cache.clear("org", "messaging");
      else if (action.op === "clear-other") {
        await app.cache.clear("other", "messaging");
        await app.cache.clear("org", "projects");
        return null;
      } else if (action.op === "reset") {
        await app.cache.reset();
        assert((await readdir(app.directory)).length === 0, "reset-purges-owned-files");
      } else if (action.op === "account") {
        app.identity.account++;
      } else if (action.op === "deny")
        await app.cache.fetch(url, {}, async () => new Response(null, { status: action.status }));
      else return null;
      app.pending.invalidated = true;
    }
    return null;
  },
  observe: (app: App) => ({
    pending: !!app.pending,
    invalidated: app.pending?.invalidated ?? false,
  }),
  async close(app: App) {
    app.pending?.deliver();
    await app.pending?.accepted;
    await app.cache.close();
    await rm(app.directory, { recursive: true, force: true });
  },
});

export default test<Action, Record<string, never>, { transport: typeof transport }>({
  id: "cache-revocation",
  maxSteps: 10,
  hosts: { transport },
  state: () => ({}),
  choices(w): Choice<Action>[] {
    const { pending, invalidated } = w.snapshots.transport;
    if (!pending)
      return [
        choice<Action>({ op: "read", status: 200 }),
        choice<Action>({ op: "read", status: 304 }),
      ];
    const deliver = choice<Action>({ op: "deliver" });
    return invalidated
      ? [deliver]
      : [
          deliver,
          choice<Action>({ op: "clear" }),
          choice<Action>({ op: "clear-other" }),
          choice<Action>({ op: "reset" }),
          choice<Action>({ op: "account" }),
          ...([401, 403, 404] as const).map((status) => choice<Action>({ op: "deny", status })),
        ];
  },
  act(w, action) {
    w.hosts.transport.send(action);
  },
});

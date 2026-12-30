import { DesktopSessionAuthority } from "./desktop-session-authority.ts";
import { assert, choice, host, test, type Choice } from "@anomaly/tear/mbt";

type Action = { op: "start" } | { op: "refresh" } | { op: "success" } | { op: "deny" };

interface App {
  authority: DesktopSessionAuthority;
  requests: ReturnType<typeof Promise.withResolvers<Response>>[];
  pending?: Promise<boolean>;
  startedAt: number;
}

function instance(): App {
  const requests: ReturnType<typeof Promise.withResolvers<Response>>[] = [];
  const authority = new DesktopSessionAuthority({
    backend: "https://api.example.com",
    fetchAPI: async (url) => {
      if (new URL(url).pathname === "/api/v1/agents/list") {
        const request = Promise.withResolvers<Response>();
        requests.push(request);
        return request.promise;
      }
      if (new URL(url).pathname === "/api/auth/get-session")
        return Response.json({
          user: { id: "user", emailVerified: true },
          session: { activeOrganizationId: "org" },
        });
      return Response.json({ role: "owner" });
    },
  });
  return { authority, requests, startedAt: 0 };
}

const authority = host({
  open: instance,
  async act(app: App, action: Action) {
    if (action.op === "start") {
      app.authority.invalidateCatalog();
      app.startedAt = app.authority.generation;
      app.pending = app.authority.catalog().then(
        () => true,
        () => false,
      );
    } else if (action.op === "refresh") {
      app.authority.invalidate();
      await app.authority.verify();
    } else {
      const generation = app.authority.generation;
      const identity = app.authority.identity;
      const stale = app.startedAt !== generation;
      app.requests
        .shift()!
        .resolve(
          action.op === "deny"
            ? new Response(null, { status: 403 })
            : Response.json({ success: true, data: { agents: [], runSettings: [] } }),
        );
      const accepted = await app.pending!;
      app.pending = undefined;
      if (stale) {
        assert(!accepted, "stale-catalog-rejected");
        assert(app.authority.generation === generation, "stale-catalog-preserves-generation");
        assert(app.authority.identity === identity, "stale-catalog-preserves-identity");
      }
    }
    return null;
  },
  observe: (app: App) => ({
    pending: app.pending !== undefined,
  }),
  async close(app: App) {
    for (const request of app.requests) request.resolve(new Response(null, { status: 503 }));
    await app.pending;
  },
});

export default test<Action, Record<string, never>, { authority: typeof authority }>({
  id: "desktop-session-catalog-generation",
  maxSteps: 10,
  hosts: { authority },
  state: () => ({}),
  choices(w): Choice<Action>[] {
    return [
      ...(w.snapshots.authority.pending
        ? [choice<Action>({ op: "success" }), choice<Action>({ op: "deny" })]
        : [choice<Action>({ op: "start" })]),
      choice<Action>({ op: "refresh" }),
    ];
  },
  act(w, action) {
    w.hosts.authority.send(action);
  },
});

import { ConflictError } from "../../errors";
import { freshDatabase } from "../../testing/database/database";
import { managedMcp } from "./repository";
import { managedMcpGrants } from "./schema";
import { assert, choice, host, test } from "@anomaly/tear/mbt";
import { eq } from "drizzle-orm";

type Action = "late-save" | "late-release" | "late-revoke" | "commit" | "disconnect";

async function open() {
  const { db, orgA } = await freshDatabase();
  const key = { organizationId: orgA, userId: "alice", connectionId: "calendar" };
  await managedMcp.create(db, {
    organizationId: orgA,
    userId: key.userId,
    id: key.connectionId,
    tier: "personal",
    name: "Calendar",
    auth: "oauth",
    endpoint: "https://example.com/mcp",
    oauth: {
      clientId: "calendar",
      authorizationUrl: "https://example.com/authorize",
      tokenUrl: "https://example.com/token",
      scopes: ["read"],
    },
    tools: [],
  });
  await managedMcp.saveGrant(db, { ...key, revision: 1, grantVersion: 0, encryptedGrant: "old" });
  const stale = { ...key, revision: 1, grantVersion: 1, leaseId: "stale" };
  const current = { ...stale, leaseId: "current" };
  assert(await managedMcp.claimGrantRefresh(db, stale), "first-claim");
  await db
    .update(managedMcpGrants)
    .set({ refreshLeaseExpiresAt: new Date(0) })
    .where(eq(managedMcpGrants.refreshLeaseId, stale.leaseId));
  assert(await managedMcp.claimGrantRefresh(db, current), "takeover");
  return { db, stale, current, disconnecting: false };
}

const grant = host({
  open,
  async act(state: Awaited<ReturnType<typeof open>>, action: Action) {
    const { db, stale, current } = state;
    if (action === "late-release") await managedMcp.releaseGrantRefresh(db, stale);
    else if (action === "late-revoke") await managedMcp.invalidateGrant(db, stale);
    else if (action === "disconnect") {
      state.disconnecting = true;
      await managedMcp.disconnect(db, current);
    } else {
      const lease = action === "commit" ? current : stale;
      try {
        await managedMcp.saveGrant(db, { ...lease, encryptedGrant: lease.leaseId });
        assert(action === "commit", "expired-writer-never-commits");
      } catch (error) {
        if (!(error instanceof ConflictError)) throw error;
        const row = await managedMcp.resolveCredential(db, current);
        assert(action === "late-save" || row.grantVersion > 1, "live-lease-can-commit");
      }
    }
    return null;
  },
  async observe({ db, disconnecting }: Awaited<ReturnType<typeof open>>) {
    const [row] = await db.select().from(managedMcpGrants);
    assert(disconnecting || row!.encryptedGrant !== null, "late-failure-preserves-consent");
    return { lease: row!.refreshLeaseId, value: row!.encryptedGrant, version: row!.version };
  },
});

export default test<Action, undefined, { grant: typeof grant }>({
  id: "managed-mcp-refresh-takeover",
  hosts: { grant },
  concurrency: 2,
  maxSteps: 5,
  choices() {
    return [
      choice<Action>("late-save"),
      choice<Action>("late-release"),
      choice<Action>("late-revoke"),
      choice<Action>("commit"),
      choice<Action>("disconnect"),
    ];
  },
  act(w, action) {
    w.hosts.grant.send(action);
  },
  check({ snapshots: { grant } }) {
    if (grant.version === 1)
      assert(grant.value === "old" && grant.lease === "current", "takeover-survives-late-work");
    else
      assert(
        grant.lease === null && (grant.value === null || grant.value === "current"),
        "only-successor-or-disconnect",
      );
  },
});

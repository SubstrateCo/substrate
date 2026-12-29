import type { InfrastructureAnalyticsEventProperties } from "../../packages/database/src/core/analytics";
import { SQL } from "bun";

// Railway deploys this file alone. Keep runtime dependencies limited to native Bun APIs.
type MeetingFetch = (url: string, init?: RequestInit) => Promise<Response>;
type UsageSample = MeetingUsageSnapshot["samples"][number];
const rowLimit = 10_000;
export interface MeetingUsageSnapshot {
  day: string;
  service: InfrastructureAnalyticsEventProperties["meeting_usage_recorded"]["service"];
  resourceId: string;
  samples: {
    subjectId: string;
    mediaType: string;
    egressBytes: number;
    ingressBytes: number;
  }[];
}

export function meetingUsageDay(day: string) {
  const start = new Date(`${day}T00:00:00.000Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
    !Number.isFinite(start.getTime()) ||
    start.toISOString().slice(0, 10) !== day
  )
    throw new Error("Use a valid UTC day as YYYY-MM-DD.");
  return {
    datetime_geq: start.toISOString(),
    datetime_lt: new Date(start.getTime() + 86_400_000).toISOString(),
  };
}

type TurnUsageFilter = ReturnType<typeof meetingUsageDay> & {
  keyId: string;
  customIdentifier?: string;
};

/* oxlint-disable deslop/no-unknown-parameters, deslop/no-unsafe-dictionary-type, deslop/no-runtime-typeof -- Cloudflare JSON parsing boundary in a single-file function without npm dependencies. */
function record(value: unknown): Record<string, unknown> {
  // External JSON must be checked before reading fields.
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Cloudflare meeting analytics failed.");
  // SAFETY: the object check above establishes an indexable JSON object; values stay unknown.
  return value as Record<string, unknown>;
}

function groups(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error("Cloudflare meeting analytics failed.");
  return value;
}

function sum(value: unknown) {
  const data = record(record(value).sum);
  const { egressBytes, ingressBytes } = data;
  const validEgress =
    typeof egressBytes === "number" && Number.isSafeInteger(egressBytes) && egressBytes >= 0;
  const validIngress =
    typeof ingressBytes === "number" && Number.isSafeInteger(ingressBytes) && ingressBytes >= 0;
  if (!validEgress || !validIngress) throw new Error("Cloudflare meeting analytics failed.");
  return { egressBytes, ingressBytes };
}

function total(value: unknown): UsageSample {
  const rows = groups(value);
  if (rows.length > 1) throw new Error("Cloudflare meeting analytics failed.");
  return {
    subjectId: "",
    mediaType: "",
    ...(rows.length ? sum(rows[0]) : { egressBytes: 0, ingressBytes: 0 }),
  };
}

function sessionSample(value: unknown): UsageSample {
  const dimensions = record(record(value).dimensions);
  if (
    typeof dimensions.sessionId !== "string" ||
    !dimensions.sessionId ||
    typeof dimensions.trackType !== "string"
  )
    throw new Error("Cloudflare meeting analytics failed.");
  return { subjectId: dimensions.sessionId, mediaType: dimensions.trackType, ...sum(value) };
}
/* oxlint-enable deslop/no-unknown-parameters, deslop/no-unsafe-dictionary-type, deslop/no-runtime-typeof */

export function createCloudflareMeetingAnalytics(
  config: { accountId: string; apiToken: string },
  request: MeetingFetch = fetch,
) {
  async function query(
    text: string,
    filters: TurnUsageFilter | (ReturnType<typeof meetingUsageDay> & { appId: string }),
  ) {
    const result = await request("https://api.cloudflare.com/client/v4/graphql", {
      method: "POST",
      headers: { Authorization: `Bearer ${config.apiToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        query: text,
        variables: { accountTag: config.accountId, filters },
      }),
      signal: AbortSignal.timeout(30_000),
      redirect: "error",
    });
    if (!result.ok) throw new Error("Cloudflare meeting analytics failed.");
    const body = record(await result.json());
    if (body.errors != null && groups(body.errors).length)
      throw new Error("Cloudflare meeting analytics failed.");
    const accounts = groups(record(record(body.data).viewer).accounts);
    if (accounts.length !== 1) throw new Error("Cloudflare meeting analytics failed.");
    return record(accounts[0]);
  }
  return {
    async sfu(day: string, appId: string): Promise<MeetingUsageSnapshot> {
      const filters = { ...meetingUsageDay(day), appId };
      const result = await query(
        `query MeetingSfuUsage($accountTag: string!, $filters: AccountCallsUsageAdaptiveGroupsFilter_InputObject!) {
          viewer { accounts(filter: {accountTag: $accountTag}) {
            total: callsUsageAdaptiveGroups(limit: 1, filter: $filters) {
              sum { egressBytes ingressBytes }
            }
            sessions: callsUsageAdaptiveGroups(limit: ${rowLimit}, filter: $filters) {
              dimensions { sessionId trackType }
              sum { egressBytes ingressBytes }
            }
          } }
        }`,
        filters,
      );
      const sessions = groups(result.sessions);
      if (sessions.length >= rowLimit)
        throw new Error(
          "Cloudflare meeting analytics row limit reached; refusing an incomplete day.",
        );
      return {
        day,
        service: "sfu",
        resourceId: appId,
        samples: [total(result.total), ...sessions.map(sessionSample)],
      };
    },
    async turn(
      day: string,
      keyId: string,
      organizationIds: string[],
      keepLease?: () => Promise<void>,
    ): Promise<MeetingUsageSnapshot> {
      const filters = { ...meetingUsageDay(day), keyId };
      const samples: MeetingUsageSnapshot["samples"] = [];
      // Cloudflare recommends separate per-customer aggregates to reduce adaptive sampling errors.
      for (const subjectId of ["", ...new Set(organizationIds.map((id) => `org:${id}`))]) {
        await keepLease?.();
        const customerFilters: TurnUsageFilter = { ...filters };
        if (subjectId) customerFilters.customIdentifier = subjectId;
        const result = await query(
          `query MeetingTurnUsage($accountTag: string!, $filters: AccountCallsTurnUsageAdaptiveGroupsFilter_InputObject!) {
            viewer { accounts(filter: {accountTag: $accountTag}) {
              usage: callsTurnUsageAdaptiveGroups(limit: 1, filter: $filters) {
                sum { egressBytes ingressBytes }
              }
            } }
          }`,
          customerFilters,
        );
        samples.push({ ...total(result.usage), subjectId });
      }
      return { day, service: "turn", resourceId: keyId, samples };
    },
  };
}

export interface MeetingUsageSource {
  accountId: string;
  appId: string;
  turnKeyId: string;
}
export interface MeetingUsageClaim extends MeetingUsageSource {
  day: string;
  leaseId: string;
}
export interface MeetingUsageStore {
  claim(
    this: void,
    source: MeetingUsageSource,
    throughDay: string,
    now: Date,
  ): Promise<MeetingUsageClaim | undefined>;
  context(
    this: void,
    appId: string,
    start: Date,
    end: Date,
  ): Promise<{
    sessions: { sessionId: string; organizationId: string }[];
    organizationIds: string[];
  }>;
  renew(this: void, claim: MeetingUsageClaim, now: Date): Promise<void>;
  finish(this: void, claim: MeetingUsageClaim, now: Date): Promise<void>;
  release(this: void, claim: MeetingUsageClaim): Promise<void>;
}

/** The function's only database access. SQL parameters never include interpolated identifiers. */
export function createMeetingUsageStore(sql: SQL): MeetingUsageStore {
  return {
    async claim(source, throughDay, now) {
      // Attribution is pruned by app. Never start a second cursor after a TURN key change.
      const readSource = async () => {
        const rows = await sql<{ matches: boolean; nextDay: string; leaseUntil: Date | null }[]>`
          SELECT account_id = ${source.accountId} AND turn_key_id = ${source.turnKeyId} AS matches,
            to_char(next_day, 'YYYY-MM-DD') AS "nextDay", lease_until AS "leaseUntil"
          FROM meeting_usage_sources WHERE app_id = ${source.appId} LIMIT 2`;
        if (rows.some((row) => !row.matches)) throw new Error("Meeting usage source conflict.");
        return rows.at(0);
      };
      const current = await readSource();
      if (current) {
        if (current.nextDay > throughDay || (current.leaseUntil && current.leaseUntil > now))
          return undefined;
      } else {
        // The primary key includes the TURN key. Serialize the app-wide absence check on bootstrap.
        try {
          await sql.begin(async (tx) => {
            await tx`SET TRANSACTION ISOLATION LEVEL SERIALIZABLE`;
            await tx`INSERT INTO meeting_usage_sources (account_id, app_id, turn_key_id, next_day)
              SELECT ${source.accountId}, ${source.appId}, ${source.turnKeyId},
                least(${throughDay}::date, (SELECT (created_at AT TIME ZONE 'UTC')::date
                  FROM meeting_usage_sessions WHERE app_id = ${source.appId} ORDER BY created_at LIMIT 1))
              WHERE NOT EXISTS (SELECT 1 FROM meeting_usage_sources WHERE app_id = ${source.appId})`;
          });
        } catch (error) {
          // A competing initializer may have committed while this transaction was open.
          if (!(await readSource())) throw error;
          return undefined;
        }
        await readSource();
      }
      const leaseId = crypto.randomUUID();
      const claimedRows = await sql<{ day: string }[]>`
        UPDATE meeting_usage_sources SET lease_id = ${leaseId}::uuid,
          lease_until = ${new Date(now.getTime() + 15 * 60_000)}
        WHERE account_id = ${source.accountId} AND app_id = ${source.appId}
          AND turn_key_id = ${source.turnKeyId} AND next_day <= ${throughDay}::date
          AND (lease_until IS NULL OR lease_until <= ${now})
        RETURNING to_char(next_day, 'YYYY-MM-DD') AS day`;
      const claimed = claimedRows.at(0);
      return claimed ? { ...source, day: claimed.day, leaseId } : undefined;
    },
    async context(appId, start, end) {
      const sessions = await sql<{ sessionId: string; organizationId: string }[]>`
        SELECT session_id AS "sessionId", organization_id AS "organizationId"
        FROM meeting_usage_sessions WHERE app_id = ${appId} AND created_at < ${end}
          AND (ended_at IS NULL OR ended_at > ${start}) LIMIT 10001`;
      if (sessions.length > rowLimit) throw new Error("Meeting usage attribution limit reached.");
      const organizations = await sql<{ id: string }[]>`SELECT id FROM organization`;
      return { sessions, organizationIds: organizations.map((o) => o.id) };
    },
    async renew(claim, now) {
      const renewed = await sql`
        UPDATE meeting_usage_sources SET lease_until = ${new Date(now.getTime() + 15 * 60_000)}
        WHERE account_id = ${claim.accountId} AND app_id = ${claim.appId}
          AND turn_key_id = ${claim.turnKeyId} AND next_day = ${claim.day}::date
          AND lease_id = ${claim.leaseId}::uuid AND lease_until > ${now}
        RETURNING next_day`;
      if (!renewed.length) throw new Error("Meeting usage lease expired.");
    },
    async finish(claim, now) {
      const end = new Date(meetingUsageDay(claim.day).datetime_lt);
      await sql.begin(async (tx) => {
        const finished = await tx`
          UPDATE meeting_usage_sources SET next_day = ${end.toISOString().slice(0, 10)}::date,
            lease_id = NULL, lease_until = NULL
          WHERE account_id = ${claim.accountId} AND app_id = ${claim.appId}
            AND turn_key_id = ${claim.turnKeyId} AND next_day = ${claim.day}::date
            AND lease_id = ${claim.leaseId}::uuid AND lease_until > ${now}
          RETURNING next_day`;
        if (!finished.length) throw new Error("Meeting usage lease expired.");
        await tx`DELETE FROM meeting_usage_sessions WHERE app_id = ${claim.appId} AND ended_at < ${end}`;
      });
    },
    async release(claim) {
      await sql`UPDATE meeting_usage_sources SET lease_id = NULL, lease_until = NULL
        WHERE account_id = ${claim.accountId} AND app_id = ${claim.appId}
          AND turn_key_id = ${claim.turnKeyId} AND lease_id = ${claim.leaseId}::uuid`;
    },
  };
}

/** Provider analytics are sampled. These are gross rate estimates, not allocated invoice charges. */
export function meetingUsageReport(
  sfu: MeetingUsageSnapshot,
  turn: MeetingUsageSnapshot | undefined,
  sessions: readonly { sessionId: string; organizationId: string }[],
) {
  const owners = new Map(sessions.map((s) => [s.sessionId, s.organizationId]));
  const organizations = new Map<
    string,
    {
      organizationId: string;
      sfuEgressBytes: number;
      sfuIngressBytes: number;
      audioEgressBytes: number;
      videoEgressBytes: number;
      otherEgressBytes: number;
      turnEgressBytes: number;
      turnIngressBytes: number;
    }
  >();
  function organization(id: string) {
    let row = organizations.get(id);
    if (!row) {
      row = {
        organizationId: id,
        sfuEgressBytes: 0,
        sfuIngressBytes: 0,
        audioEgressBytes: 0,
        videoEgressBytes: 0,
        otherEgressBytes: 0,
        turnEgressBytes: 0,
        turnIngressBytes: 0,
      };
      organizations.set(id, row);
    }
    return row;
  }
  let unmappedSfuEgressBytes = 0;
  for (const sample of sfu.samples.filter((s) => s.subjectId !== "")) {
    const owner = owners.get(sample.subjectId);
    if (!owner) {
      unmappedSfuEgressBytes += sample.egressBytes;
      continue;
    }
    const row = organization(owner);
    row.sfuEgressBytes += sample.egressBytes;
    row.sfuIngressBytes += sample.ingressBytes;
    if (sample.mediaType === "AUDIO") row.audioEgressBytes += sample.egressBytes;
    else if (sample.mediaType === "VIDEO") row.videoEgressBytes += sample.egressBytes;
    else row.otherEgressBytes += sample.egressBytes;
  }
  for (const sample of turn?.samples ?? []) {
    if (!sample.subjectId.startsWith("org:")) continue;
    const row = organization(sample.subjectId.slice(4));
    row.turnEgressBytes += sample.egressBytes;
    row.turnIngressBytes += sample.ingressBytes;
  }
  const rows = [...organizations.values()].sort((a, b) =>
    a.organizationId.localeCompare(b.organizationId),
  );
  const sfuTotal = sfu.samples.find((s) => s.subjectId === "")!.egressBytes;
  const turnTotal = turn?.samples.find((s) => s.subjectId === "")?.egressBytes;
  return {
    event: "meeting_usage",
    reportId: `${sfu.resourceId}:${turn?.resourceId ?? ""}:${sfu.day}`,
    day: sfu.day,
    cloudflareAppId: sfu.resourceId,
    cloudflareTurnKeyId: turn?.resourceId ?? null,
    basis: "cloudflare_adaptive_analytics",
    rateUsdPerGB: 0.05,
    costNote:
      "Separate gross estimates before the shared free allowance. SFU and TURN may overlap; do not add them. Not invoice charges.",
    sfuTotalEgressBytes: sfuTotal,
    turnTotalEgressBytes: turnTotal ?? null,
    unmappedSfuEgressBytes,
    sfuReconciliationGapBytes: sfuTotal - rows.reduce((n, r) => n + r.sfuEgressBytes, 0),
    turnReconciliationGapBytes:
      turnTotal === undefined ? null : turnTotal - rows.reduce((n, r) => n + r.turnEgressBytes, 0),
    organizations: rows.map((r) => ({
      ...r,
      estimatedSfuCostUsdBeforeAllowance: (r.sfuEgressBytes / 1_000_000_000) * 0.05,
      estimatedTurnCostUsdBeforeAllowance: turn ? (r.turnEgressBytes / 1_000_000_000) * 0.05 : null,
    })),
  };
}

type PostHogMeetingEvent = {
  [Name in keyof InfrastructureAnalyticsEventProperties]: {
    event: Name;
    distinct_id: string;
    timestamp: string;
    uuid: string;
    options: { process_person_profile: false; disable_skew_correction: true };
    properties: InfrastructureAnalyticsEventProperties[Name] & {
      $groups?: { organization: string };
    };
  };
}[keyof InfrastructureAnalyticsEventProperties];

function eventUuid(event: string, id: string) {
  const hex = new Bun.CryptoHasher("sha256").update(`${event}:${id}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export function postHogMeetingEvents(
  report: ReturnType<typeof meetingUsageReport>,
  accountId: string,
): PostHogMeetingEvent[] {
  const range = meetingUsageDay(report.day);
  const window = {
    report_id: report.reportId,
    usage_start: range.datetime_geq,
    usage_end: range.datetime_lt,
    usage_source: "cloudflare" as const,
    is_estimated: true as const,
  };
  const options = { process_person_profile: false, disable_skew_correction: true } as const;
  const events: PostHogMeetingEvent[] = [];
  for (const row of report.organizations) {
    for (const service of ["sfu", "turn"] as const) {
      if (service === "turn" && report.turnTotalEgressBytes === null) continue;
      const egress = service === "sfu" ? row.sfuEgressBytes : row.turnEgressBytes;
      const ingress = service === "sfu" ? row.sfuIngressBytes : row.turnIngressBytes;
      // A daily reconciliation event proves the job ran; idle orgs need no zero-usage events.
      if (!egress && !ingress) continue;
      events.push({
        event: "meeting_usage_recorded",
        distinct_id: `organization:${row.organizationId}`,
        timestamp: window.usage_start,
        uuid: eventUuid(
          "meeting_usage_recorded",
          `${accountId}:${report.reportId}:${row.organizationId}:${service}`,
        ),
        options,
        properties: {
          ...window,
          organization_id: row.organizationId,
          // Retain group metadata, but use organization_id for personless event breakdowns.
          $groups: { organization: row.organizationId },
          service,
          egress_bytes: egress,
          ingress_bytes: ingress,
          audio_egress_bytes: service === "sfu" ? row.audioEgressBytes : null,
          video_egress_bytes: service === "sfu" ? row.videoEgressBytes : null,
          other_egress_bytes: service === "sfu" ? row.otherEgressBytes : null,
          estimated_cost_usd_before_allowance: (egress / 1_000_000_000) * report.rateUsdPerGB,
          rate_usd_per_gb: report.rateUsdPerGB,
        },
      });
    }
  }
  events.push({
    event: "meeting_usage_reported",
    distinct_id: `cloudflare:${accountId}`,
    timestamp: window.usage_start,
    uuid: eventUuid("meeting_usage_reported", `${accountId}:${report.reportId}`),
    options,
    properties: {
      ...window,
      cloudflare_account_id: accountId,
      cloudflare_app_id: report.cloudflareAppId,
      cloudflare_turn_key_id: report.cloudflareTurnKeyId,
      sfu_total_egress_bytes: report.sfuTotalEgressBytes,
      turn_total_egress_bytes: report.turnTotalEgressBytes,
      unmapped_sfu_egress_bytes: report.unmappedSfuEgressBytes,
      sfu_reconciliation_gap_bytes: report.sfuReconciliationGapBytes,
      turn_reconciliation_gap_bytes: report.turnReconciliationGapBytes,
    },
  });
  return events;
}

/** The single-file function uses the capture API so acknowledgement failures cannot be swallowed. */
export function createPostHogMeetingPublisher(
  config: { apiKey: string; accountId: string },
  request: MeetingFetch = fetch,
) {
  return async (report: ReturnType<typeof meetingUsageReport>, keepLease?: () => Promise<void>) => {
    const events = postHogMeetingEvents(report, config.accountId);
    for (let offset = 0; offset < events.length; offset += 500) {
      await keepLease?.();
      const batch = events.slice(offset, offset + 500);
      const now = new Date().toISOString();
      const response = await request("https://us.i.posthog.com/i/v1/analytics/events", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          "Content-Type": "application/json",
          "User-Agent": "substrate-meeting-analytics/1.0.0",
          "PostHog-Sdk-Info": "substrate-meeting-analytics/1.0.0",
          "PostHog-Request-Id": crypto.randomUUID(),
          "PostHog-Attempt": "1",
          "PostHog-Request-Timestamp": now,
        },
        body: JSON.stringify({ created_at: now, batch }),
        signal: AbortSignal.timeout(30_000),
        redirect: "error",
      });
      if (!response.ok) throw new Error("PostHog meeting analytics failed.");
      try {
        const results = record(record(await response.json()).results);
        for (const event of batch) {
          const acknowledgement = record(results[event.uuid]);
          if (acknowledgement.result !== "ok" && acknowledgement.result !== "warning")
            throw new Error("PostHog meeting analytics failed.");
        }
      } catch {
        throw new Error("PostHog meeting analytics failed.");
      }
    }
  };
}

/** One cron execution. No timers or listeners; Railway owns scheduling and retries. */
export async function runMeetingUsage(
  source: MeetingUsageSource,
  store: MeetingUsageStore,
  analytics: ReturnType<typeof createCloudflareMeetingAnalytics>,
  options: {
    now?: () => number;
    send: ReturnType<typeof createPostHogMeetingPublisher>;
  },
) {
  const now = options.now ?? Date.now;
  const throughDay = new Date(Math.floor(now() / 86_400_000) * 86_400_000 - 2 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  let reports = 0;
  // Bound catch-up after downtime; the durable cursor resumes on the next execution.
  for (; reports < 7; reports++) {
    const started = now();
    const claim = await store.claim(source, throughDay, new Date(started));
    if (!claim) break;
    let renewAt = started + 5 * 60_000;
    const keepLease = async (force = false) => {
      const at = now();
      if (!force && at < renewAt) return;
      await store.renew(claim, new Date(at));
      renewAt = at + 5 * 60_000;
    };
    try {
      const range = meetingUsageDay(claim.day);
      const context = await store.context(
        source.appId,
        new Date(range.datetime_geq),
        new Date(range.datetime_lt),
      );
      const sfu = await analytics.sfu(claim.day, source.appId);
      const turn = source.turnKeyId
        ? await analytics.turn(claim.day, source.turnKeyId, context.organizationIds, keepLease)
        : undefined;
      // Checkpoint only after every event is acknowledged. Stable UUIDs cover a crash before finish.
      await keepLease(true);
      await options.send(meetingUsageReport(sfu, turn, context.sessions), keepLease);
      await store.finish(claim, new Date(now()));
    } catch (error) {
      await store.release(claim).catch(() => undefined);
      throw error;
    }
  }
  return { reports };
}

export function meetingUsageConfig(env: Record<string, string | undefined>) {
  for (const key of ["DATABASE_URL", "MIGRATION_DATABASE_URL", "RUNTIME_DATABASE_URL"])
    if (env[key]) throw new Error(`Remove ${key} from meeting analytics.`);
  const databaseURL = env.MEETING_ANALYTICS_DATABASE_URL;
  const accountId = env.CLOUDFLARE_ACCOUNT_ID;
  const apiToken = env.CLOUDFLARE_ANALYTICS_API_TOKEN;
  const posthogApiKey = env.POSTHOG_API_KEY?.trim();
  const appId = env.CLOUDFLARE_SFU_APP_ID;
  const missingSource = !databaseURL || !appId;
  const missingAnalytics = !accountId || !apiToken || !posthogApiKey;
  if (missingSource || missingAnalytics)
    throw new Error(
      "Set MEETING_ANALYTICS_DATABASE_URL, CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_ANALYTICS_API_TOKEN, CLOUDFLARE_SFU_APP_ID and POSTHOG_API_KEY on the function.",
    );
  const url = URL.parse(databaseURL);
  if (!url?.username || !url.hostname || !["postgres:", "postgresql:"].includes(url.protocol))
    throw new Error(
      "MEETING_ANALYTICS_DATABASE_URL: Set a PostgreSQL URL with the analytics role.",
    );
  return {
    databaseURL,
    apiToken,
    posthogApiKey,
    source: {
      accountId,
      appId,
      turnKeyId: env.CLOUDFLARE_TURN_KEY_ID ?? "",
    },
  };
}

// Check once per cron run, before claiming work. Table grants would also expose future columns.
export async function assertMeetingAnalyticsRole(sql: SQL) {
  const [role] = await sql`
    WITH required(rel, action, columns) AS (VALUES
      ('public.organization'::regclass, 'SELECT', ARRAY['id']),
      ('public.meeting_usage_sessions'::regclass, 'SELECT',
        ARRAY['session_id','organization_id','app_id','created_at','ended_at']),
      ('public.meeting_usage_sessions'::regclass, 'DELETE', ARRAY['']),
      ('public.meeting_usage_sources'::regclass, 'SELECT',
        ARRAY['account_id','app_id','turn_key_id','next_day','lease_id','lease_until']),
      ('public.meeting_usage_sources'::regclass, 'INSERT',
        ARRAY['account_id','app_id','turn_key_id','next_day']),
      ('public.meeting_usage_sources'::regclass, 'UPDATE', ARRAY['next_day','lease_id','lease_until'])
    ), expected AS (
      SELECT rel, action, unnest(columns) AS col FROM required
    ), schemas AS (
      SELECT oid, nspname FROM pg_catalog.pg_namespace
      WHERE nspname !~ '^pg_' AND nspname <> 'information_schema'
    ), privileges AS (
      SELECT c.oid AS rel, '' AS col, c.relacl AS acl FROM pg_catalog.pg_class c
      JOIN schemas s ON s.oid = c.relnamespace WHERE c.relacl IS NOT NULL
      UNION ALL
      SELECT c.oid, a.attname::text, a.attacl FROM pg_catalog.pg_attribute a
      JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
      JOIN schemas s ON s.oid = c.relnamespace WHERE a.attacl IS NOT NULL
    ), actual AS (
      SELECT rel, col, x.privilege_type AS action, x.grantee, x.is_grantable
      FROM privileges CROSS JOIN LATERAL aclexplode(acl) x
      WHERE x.grantee IN (0, current_user::regrole)
    )
    SELECT 1 FROM pg_catalog.pg_roles r
    WHERE r.rolname = current_user AND current_user = session_user AND r.rolcanlogin
      AND NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls)
      AND NOT EXISTS (SELECT FROM pg_catalog.pg_auth_members m WHERE r.oid IN (m.member, m.roleid))
      AND NOT EXISTS (SELECT FROM pg_catalog.pg_shdepend d
        WHERE d.refclassid = 'pg_authid'::regclass AND d.refobjid = r.oid AND d.deptype = 'o')
      AND NOT has_function_privilege('public.workspace_runtime_role()', 'EXECUTE')
      AND has_database_privilege(current_database(), 'CONNECT')
      AND NOT has_database_privilege(current_database(), 'CREATE, CONNECT WITH GRANT OPTION')
      AND has_schema_privilege('public', 'USAGE')
      AND NOT EXISTS (SELECT FROM schemas s WHERE has_schema_privilege(s.oid, 'CREATE')
        OR (s.nspname <> 'public' AND has_schema_privilege(s.oid, 'USAGE'))
        OR has_schema_privilege(s.oid, 'USAGE WITH GRANT OPTION'))
      AND NOT EXISTS (SELECT FROM pg_catalog.pg_proc p JOIN schemas s ON s.oid = p.pronamespace
        WHERE p.prosecdef AND has_function_privilege(p.oid, 'EXECUTE'))
      -- Statistics functions can be called directly even when both views are restricted.
      AND NOT EXISTS (
        SELECT FROM pg_catalog.pg_extension e JOIN pg_catalog.pg_depend d
          ON d.refclassid = 'pg_extension'::regclass AND d.refobjid = e.oid
        WHERE e.extname = 'pg_stat_statements' AND d.deptype = 'e'
          AND d.classid = 'pg_proc'::regclass AND has_function_privilege(d.objid, 'EXECUTE')
      )
      AND NOT EXISTS (
        SELECT FROM expected e FULL JOIN actual a USING (rel, col, action)
        WHERE e.rel IS NULL OR a.rel IS NULL OR a.grantee = 0 OR a.is_grantable
      )`;
  if (!role) throw new Error("Unsafe meeting analytics role.");
}

if (import.meta.main) {
  let sql: SQL | undefined;
  try {
    const config = meetingUsageConfig(process.env);
    sql = new SQL(config.databaseURL, { max: 1, connectionTimeout: 15 });
    await assertMeetingAnalyticsRole(sql);
    await runMeetingUsage(
      config.source,
      createMeetingUsageStore(sql),
      createCloudflareMeetingAnalytics({
        accountId: config.source.accountId,
        apiToken: config.apiToken,
      }),
      {
        send: createPostHogMeetingPublisher({
          apiKey: config.posthogApiKey,
          accountId: config.source.accountId,
        }),
      },
    );
  } catch {
    // Never log provider payloads, credentials, or database errors.
    console.error(
      "Meeting analytics failed. Check function variables and migrations; attribution retained for retry.",
    );
    process.exitCode = 1;
  } finally {
    await sql?.close();
  }
}

import { sql } from "drizzle-orm";

// Shared API operations only. Workspace-local tables and legacy probes are checked separately.
export const sharedTables = {
  SELECT: ["workspace_schemas"],
  "SELECT, INSERT": [
    "actors",
    "agent_turn_source_messages",
    "inbox_zero_configs",
    "interface_versions",
    "interfaces",
    "jwks",
    "labels",
    "messaging_channels",
    "oauth_client_resource",
    "object_extension_fields",
    "object_extension_schemas",
    "object_extension_values",
    "operator_billing_audit",
    "operator_flag_audit",
  ],
  "SELECT, INSERT, DELETE": [
    "discussion_agent_defaults",
    "entities",
    "entity_activity",
    "entity_attachments",
    "entity_labels",
    "entity_links",
    "inbox_zero_sources",
    "managed_mcp_oauth_states",
    "meeting_demands",
    "message_entity_references",
    "messaging_reactions",
    "messaging_read_exceptions",
    "messaging_sharing_events",
    "oauth_client_assertion",
    "oauth_resource",
    "object_extension_references",
    "storage_candidates",
  ],
  "SELECT, INSERT, UPDATE": [
    "agent_requests",
    "agent_sessions",
    "auth_freemail_list",
    "calendar_events",
    "calendars",
    "connection_invitations",
    "desktop_devices",
    "external_inbox_items",
    "managed_mcp_assignments",
    "managed_mcp_grants",
    "messaging_connections",
    "messaging_read_positions",
    "notification_preferences",
    "notification_workspace_preferences",
    "organization_apps",
    "organization_billing",
    "organization_connections",
    "organization_storage",
    "presence_account_preferences",
    "presence_preferences",
    "record_sidebar_scopes",
    "user_agents",
  ],
  "SELECT, INSERT, UPDATE, DELETE": [
    "access_requests",
    "account",
    "agent_object_bindings",
    "agent_pushes",
    "agent_routines",
    "agent_subscriptions",
    "agent_turns",
    "agent_work_items",
    "apikey",
    "calendar_event_attendees",
    "data_tables",
    "entity_grants",
    "external_assistants",
    "external_signal_urls",
    "external_wake_channels",
    "external_wake_deliveries",
    "feature_flags",
    "file_folders",
    "file_uploads",
    "idempotent_requests",
    "invitation",
    "library_files",
    "managed_mcp_connections",
    "meeting_calls",
    "meeting_connections",
    "meeting_endpoints",
    "meeting_rings",
    "meeting_tracks",
    "member",
    "member_feature_flags",
    "message_attachments",
    "messaging_conversations",
    "messaging_messages",
    "messaging_participants",
    "messaging_sidebar_sections",
    "messaging_thread_followers",
    "messaging_thread_read_positions",
    "notifications",
    "oauth_access_token",
    "oauth_client",
    "oauth_consent",
    "oauth_refresh_token",
    "object_variant_catalogs",
    "object_variant_records",
    "organization",
    "organization_feature_flags",
    "push_subscriptions",
    "realtime_outbox",
    "record_sidebar_items",
    "record_sidebar_sections",
    "session",
    "stored_files",
    "table_columns",
    "table_row_actors",
    "table_row_references",
    "table_rows",
    "two_factor",
    "user",
    "verification",
  ],
};

export const sharedColumns = [
  ["actors", "UPDATE", ["disabled_at"]],
  [
    "entities",
    "UPDATE",
    [
      "access_entity_id",
      "access_version",
      "workspace_level",
      "updated_at",
      "deleted_at",
      "title",
      "archived_at",
      "archived_by_actor_entity_id",
      "responsible_actor_entity_id",
    ],
  ],
  ["interfaces", "UPDATE", ["description", "current_version"]],
  ["inbox_zero_configs", "UPDATE", ["revision", "default_view"]],
  ["labels", "UPDATE", ["color"]],
  ["object_extension_schemas", "UPDATE", ["revision", "write_revision", "retired_field_ids"]],
  ["object_extension_fields", "UPDATE", ["definition"]],
  ["object_extension_values", "UPDATE", ["values", "version"]],
  ["meeting_usage_sessions", "INSERT", ["session_id", "app_id", "organization_id"]],
  ["meeting_usage_sessions", "UPDATE", ["ended_at"]],
  ["meeting_usage_sessions", "SELECT", ["session_id", "ended_at"]],
] as const;

const required = [
  ...Object.entries(sharedTables).map(([operations, tables]) => ({
    tables,
    operations: operations.split(", "),
    columns: [""],
  })),
  ...sharedColumns.map(([table, op, columns]) => ({ tables: [table], operations: [op], columns })),
];

const analyticsColumns = [
  ["organization", "SELECT", ["id"]],
  [
    "meeting_usage_sessions",
    "SELECT",
    ["session_id", "organization_id", "app_id", "created_at", "ended_at"],
  ],
  ["meeting_usage_sessions", "DELETE", [""]],
  [
    "meeting_usage_sources",
    "SELECT",
    ["account_id", "app_id", "turn_key_id", "next_day", "lease_id", "lease_until"],
  ],
  ["meeting_usage_sources", "INSERT", ["account_id", "app_id", "turn_key_id", "next_day"]],
  ["meeting_usage_sources", "UPDATE", ["next_day", "lease_id", "lease_until"]],
] as const;

const analytics = analyticsColumns.map(([tbl, op, columns]) => ({ tbl, op, columns }));

// Membership is prohibited. Match owner-issued grants by role, operation and column.
export function sharedAccess(collector: string | null, legacyTables: string[]) {
  return sql`NOT EXISTS (
  WITH collector AS (
    SELECT * FROM pg_catalog.pg_roles WHERE rolname::text = ${collector}
  ), statistics AS (
    SELECT d.classid, d.objid FROM pg_catalog.pg_depend d
    JOIN pg_catalog.pg_extension ext ON ext.oid = d.refobjid
    WHERE ext.extname = 'pg_stat_statements' AND d.refclassid = 'pg_extension'::regclass
      AND d.deptype = 'e'
  ), required AS (
    SELECT r.oid AS grantee, tbl, op, col FROM jsonb_to_recordset(${JSON.stringify(required)}::jsonb)
      AS x(tables text[], operations text[], columns text[]),
      unnest(x.tables) tbl, unnest(x.operations) op, unnest(x.columns) col
    UNION ALL
    SELECT a.oid, tbl, op, col FROM collector a,
      jsonb_to_recordset(${JSON.stringify(analytics)}::jsonb)
        AS x(tbl text, op text, columns text[]), unnest(x.columns) col
  ), relations AS (
    SELECT t.tbl, c.oid, c.relowner, c.relacl, c.relrowsecurity, c.relkind, c.relpersistence
    FROM (SELECT DISTINCT tbl FROM required UNION SELECT 'meeting_usage_sources') t
    LEFT JOIN pg_catalog.pg_class c ON c.relnamespace = 'public'::regnamespace AND c.relname = t.tbl
  ), grants AS (
    SELECT c.tbl, '' AS col, a.* FROM relations c, LATERAL aclexplode(c.relacl) a
    UNION ALL
    SELECT c.tbl, attr.attname::text, a.* FROM relations c
    JOIN pg_catalog.pg_attribute attr ON attr.attrelid = c.oid AND NOT attr.attisdropped,
      LATERAL aclexplode(attr.attacl) a
  )
  SELECT WHERE ${collector}::text IS NOT NULL AND NOT EXISTS (
    SELECT FROM collector a WHERE a.oid NOT IN (r.oid, w.relowner) AND a.rolcanlogin
      AND a.rolconnlimit <> 0 AND (a.rolvaliduntil IS NULL OR a.rolvaliduntil > now())
      AND NOT (a.rolsuper OR a.rolcreatedb OR a.rolcreaterole OR a.rolreplication OR a.rolbypassrls)
      AND NOT EXISTS (SELECT FROM pg_catalog.pg_auth_members m WHERE a.oid IN (m.member, m.roleid))
      AND has_database_privilege(a.oid, current_database(), 'CONNECT')
      AND NOT has_database_privilege(a.oid, current_database(), 'CREATE,CONNECT WITH GRANT OPTION')
      AND has_schema_privilege(a.oid, 'public', 'USAGE')
      AND NOT has_schema_privilege(a.oid, 'public', 'USAGE WITH GRANT OPTION')
      AND NOT EXISTS (SELECT FROM pg_catalog.pg_namespace n WHERE n.oid <> pg_my_temp_schema()
        AND (has_schema_privilege(a.oid, n.oid, 'CREATE') OR
          (n.nspname !~ '^pg_' AND n.nspname NOT IN ('public','information_schema')
            AND has_schema_privilege(a.oid, n.oid, 'USAGE'))))
      AND NOT EXISTS (
        SELECT FROM pg_catalog.pg_shdepend d
        WHERE d.refclassid = 'pg_authid'::regclass AND d.refobjid = a.oid
          AND d.dbid IN (0, (SELECT oid FROM pg_catalog.pg_database WHERE datname = current_database()))
          AND (d.deptype IN ('o','i') OR (d.deptype = 'a' AND NOT (
            (d.classid = 'pg_class'::regclass AND d.objid IN (SELECT oid FROM relations))
            OR (d.classid = 'pg_namespace'::regclass AND d.objid = 'public'::regnamespace)
            OR (d.classid = 'pg_database'::regclass AND d.objid =
              (SELECT oid FROM pg_catalog.pg_database WHERE datname = current_database()))
          )))
      )
  )
  UNION ALL
  SELECT FROM statistics s JOIN pg_catalog.pg_class c
    ON s.classid = 'pg_class'::regclass AND c.oid = s.objid
  WHERE has_any_column_privilege(r.oid, c.oid, 'SELECT')
    OR EXISTS (SELECT FROM collector a WHERE has_any_column_privilege(a.oid, c.oid, 'SELECT'))
  UNION ALL
  SELECT FROM statistics s JOIN pg_catalog.pg_proc p
    ON s.classid = 'pg_proc'::regclass AND p.oid = s.objid
  WHERE has_function_privilege(r.oid, p.oid, 'EXECUTE')
    OR EXISTS (SELECT FROM collector a WHERE has_function_privilege(a.oid, p.oid, 'EXECUTE'))
  UNION ALL
  SELECT FROM relations WHERE relowner IS DISTINCT FROM w.relowner OR relrowsecurity
    OR relkind <> 'r' OR relpersistence <> 'p'
  UNION ALL
  -- Check unlisted shared relations. Canonical workspace namespaces and legacy
  -- probes have separate ACL checks. Never exempt a name supplied by a broken binding.
  SELECT FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('r','p','f','v','m','S')
    AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
    AND NOT EXISTS (SELECT FROM public.organization o WHERE public.workspace_schema_name(o.id) = n.nspname)
    AND NOT EXISTS (SELECT FROM relations expected WHERE expected.oid = c.oid)
    AND NOT (n.nspname = 'public' AND c.relname = ANY(${sql.param(legacyTables)}::text[]))
    AND (c.relowner = r.oid OR EXISTS (
      SELECT FROM aclexplode(c.relacl) a WHERE a.grantee <> c.relowner
    ) OR EXISTS (
      SELECT FROM pg_catalog.pg_attribute attr, LATERAL aclexplode(attr.attacl) a
      WHERE attr.attrelid = c.oid AND NOT attr.attisdropped AND a.grantee <> c.relowner
    ))
  UNION ALL
  SELECT FROM required e FULL JOIN (SELECT * FROM grants WHERE grantee <> w.relowner) g
    ON (e.grantee,e.tbl,e.op,e.col) = (g.grantee,g.tbl,g.privilege_type,g.col)
  WHERE e.tbl IS NULL OR g.tbl IS NULL OR g.is_grantable OR g.grantor <> w.relowner
)`;
}

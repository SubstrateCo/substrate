import { Link, useNavigate } from "@tanstack/react-router";

import { useState } from "react";

import { Assignments } from "./assignments";
import { ChangeDialog, type Edit } from "./change-dialog";
import type { Definition, Detail } from "@/api/feature-flags";
import { useOperator } from "@/components/auth/operator-context";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { BackLink, PageHeader } from "@/components/layout/page-header";
import { PageBody } from "@/components/layout/page-layout/page-body";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "@/components/ui/collapsible";
import { Heading } from "@/components/ui/heading";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { formatDateTime } from "@/lib/format/date";
import { useFlags, useFlagDetail, useOrganizationFlags } from "@/queries/operator/flags";

export function FeatureFlagsPage({
  flag,
  organizationId,
}: {
  flag?: string;
  organizationId?: string;
}) {
  const flags = useFlags(useOperator().user.id);
  const navigate = useNavigate();
  const [edit, setEdit] = useState<Edit | null>(null);
  const selected = flags.data?.find((row) => row.key === flag);
  return (
    <PageBody width="reading">
      {flag ? (
        <BackLink>
          <Link to="/feature-flags" search={{ organizationId }}>
            Feature flags
          </Link>
        </BackLink>
      ) : (
        organizationId && (
          <BackLink>
            <Link to="/organizations/$organizationId" params={{ organizationId }}>
              Organization
            </Link>
          </BackLink>
        )
      )}
      <FormMessage error={flags.error} />
      {flags.isPending && <p>Loading flags…</p>}
      {selected && (
        <FlagDetails
          key={selected.key}
          flag={selected}
          organizationId={organizationId}
          edit={setEdit}
        />
      )}
      {flags.isSuccess && flag && !selected && <p>Flag not found.</p>}
      {flags.isSuccess && !flag && (
        <Catalog
          flags={flags.data}
          organizationId={organizationId}
          create={() => setEdit({ action: "create" })}
        />
      )}
      {edit && (
        <ChangeDialog
          edit={edit}
          close={() => setEdit(null)}
          saved={(key) => {
            setEdit(null);
            if (edit.action === "delete" || edit.action === "create")
              void navigate({
                to: "/feature-flags",
                search: { organizationId, flag: edit.action === "delete" ? undefined : key },
              });
          }}
        />
      )}
    </PageBody>
  );
}

function Catalog({
  flags,
  organizationId,
  create,
}: {
  flags: Definition[];
  organizationId?: string;
  create: () => void;
}) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const workspace = useOrganizationFlags(useOperator().user.id, organizationId);
  const filtered = flags.filter(
    (row) =>
      (status === "all" || (status === "archived") === !!row.archivedAt) &&
      `${row.name} ${row.key}`.toLowerCase().includes(search.trim().toLowerCase()),
  );
  return (
    <>
      <PageHeader
        title="Feature flags"
        description={
          organizationId
            ? `Organization: ${organizationId}`
            : "Manage defaults and exceptions for organizations and users."
        }
        actions={!organizationId && <Button onClick={create}>Create flag</Button>}
      />
      <div className="flex gap-2">
        <Input
          aria-label="Search flags"
          placeholder="Search by name or key"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <NativeSelect
          aria-label="Status"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <NativeSelectOption value="all">All flags</NativeSelectOption>
          <NativeSelectOption value="active">Active</NativeSelectOption>
          <NativeSelectOption value="archived">Archived</NativeSelectOption>
        </NativeSelect>
      </div>
      <FormMessage error={workspace.error} />
      {filtered.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {flags.length ? "No matching flags." : "No flags yet."}
        </p>
      )}
      <ul className="divide-y text-sm">
        {filtered.map((row) => {
          const override = workspace.data?.values.find((value) => value.key === row.key);
          const state = override?.enabled ?? row.defaultEnabled;
          let label = `${override ? "Override" : "Default"} · ${state ? "On" : "Off"}`;
          if (organizationId && !workspace.data) label = "—";
          if (row.archivedAt) label = "Archived";
          return (
            <li key={row.key}>
              <Link
                className="flex flex-wrap items-center gap-3 rounded-md px-2 py-4 hover:bg-muted"
                to="/feature-flags"
                search={{ flag: row.key, organizationId }}
              >
                <div className="mr-auto">
                  <div className="font-medium">{row.name}</div>
                  <div className="text-muted-foreground">{row.key}</div>
                </div>
                {!organizationId && (
                  <span className="text-muted-foreground">
                    {row.organizationCount} organizations · {row.memberCount} users
                  </span>
                )}
                <span>{label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function describeValue(value: Detail["history"][number]["before"]) {
  if (!value) return "Not set";
  if ("enabled" in value) return value.enabled ? "Enabled" : "Disabled";
  const status = value.defaultEnabled ? "Default on" : "Default off";
  return [value.name, value.archivedAt ? "Archived" : status, value.description]
    .filter(Boolean)
    .join(" · ");
}

function FlagDetails({
  flag,
  organizationId,
  edit,
}: {
  flag: Definition;
  organizationId?: string;
  edit: (edit: Edit) => void;
}) {
  const detail = useFlagDetail(useOperator().user.id, flag.key);
  const defaultLabel = flag.defaultEnabled ? "Default on" : "Default off";
  return (
    <>
      <PageHeader
        title={flag.name}
        description={`${flag.key} · ${flag.archivedAt ? "Archived" : defaultLabel}`}
        actions={
          organizationId ? (
            <Button asChild variant="outline">
              <Link to="/feature-flags" search={{ flag: flag.key }}>
                Manage globally
              </Link>
            </Button>
          ) : (
            <>
              {!flag.archivedAt && (
                <Button variant="outline" onClick={() => edit({ flag, action: "update" })}>
                  Edit flag
                </Button>
              )}
              <Button
                variant="outline"
                onClick={() => edit({ flag, action: flag.archivedAt ? "restore" : "archive" })}
              >
                {flag.archivedAt ? "Restore" : "Archive"}
              </Button>
              {flag.archivedAt && (
                <Button
                  variant="destructive-ghost"
                  onClick={() => edit({ flag, action: "delete" })}
                >
                  Delete permanently
                </Button>
              )}
            </>
          )
        }
      />
      {flag.description && <p className="text-sm wrap-anywhere">{flag.description}</p>}
      <FormMessage error={detail.error} />
      {detail.isPending && <p>Loading overrides…</p>}
      {detail.isSuccess && (
        <>
          <Assignments
            key={organizationId}
            flag={flag}
            detail={detail.data}
            organizationId={organizationId}
            edit={edit}
          />
          <section>
            <Heading level={2} variant="section">
              Recent activity
            </Heading>
            <ul className="divide-y text-sm">
              {detail.data.history
                .filter(
                  (row) =>
                    !organizationId || !row.organizationId || row.organizationId === organizationId,
                )
                .map((row) => (
                  <li className="space-y-1 py-3 wrap-anywhere" key={row.id}>
                    <p>
                      {row.operatorEmail} · {row.action} · {formatDateTime(row.createdAt)}
                    </p>
                    <p>{row.reason}</p>
                    {row.organizationId && (
                      <p>
                        {row.organizationId} {row.targetUserId}
                      </p>
                    )}
                    <Collapsible>
                      <CollapsibleTrigger>Change details</CollapsibleTrigger>
                      <CollapsibleContent>
                        <p>Before: {describeValue(row.before)}</p>
                        <p>After: {describeValue(row.after)}</p>
                      </CollapsibleContent>
                    </Collapsible>
                  </li>
                ))}
            </ul>
          </section>
        </>
      )}
    </>
  );
}

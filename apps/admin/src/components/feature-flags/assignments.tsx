import { useQuery } from "@tanstack/react-query";

import { useState } from "react";

import type { Edit } from "./change-dialog";
import type { Definition, Detail } from "@/api/feature-flags";
import { useOperator } from "@/components/auth/operator-context";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { Input } from "@/components/ui/input";
import { organizationFlagsQuery, organizationLookupQuery } from "@/queries/operator/queries";

export function Assignments({
  flag,
  detail,
  organizationId,
  edit,
}: {
  flag: Definition;
  detail: Detail;
  organizationId?: string;
  edit: (edit: Edit) => void;
}) {
  const { user } = useOperator();
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState(organizationId ?? "");
  const lookup = useQuery({
    ...organizationLookupQuery(user.id, query),
    enabled: !!query,
  });
  const matches = lookup.data?.organizations.filter((row) =>
    organizationId ? row.id === organizationId : row.id === query || row.slug === query,
  );
  const org = query && lookup.isSuccess && matches?.length === 1 ? matches[0] : undefined;
  const roster = useQuery(organizationFlagsQuery(user.id, org?.id));
  const [userId, setUserId] = useState("");
  const [filter, setFilter] = useState("");
  const person = roster.data?.members.find((row) => row.id === userId);
  const selected = detail.organizations.find((row) => row.organizationId === org?.id);
  const member = detail.users.find(
    (row) => row.organizationId === org?.id && row.userId === userId,
  );
  const inherited = person ? (selected?.enabled ?? flag.defaultEnabled) : flag.defaultEnabled;
  const enabled = (person ? member : selected)?.enabled ?? null;
  const rows = [
    ...detail.organizations.map((row) => ({
      ...row,
      userId: null,
      label: `${row.name} · ${row.slug}`,
      inherited: flag.defaultEnabled,
    })),
    ...detail.users.map((row) => ({
      ...row,
      label: `${row.email} · ${row.slug}`,
      inherited:
        detail.organizations.find((o) => o.organizationId === row.organizationId)?.enabled ??
        flag.defaultEnabled,
    })),
  ];
  return (
    <section className="space-y-3">
      <Heading level={2}>Organizations and users</Heading>
      {!flag.archivedAt && (
        <>
          {!organizationId && (
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                setQuery(draft.trim());
                setUserId("");
                setFilter("");
              }}
            >
              <Input
                aria-label="Organization ID or slug"
                placeholder="Organization ID or slug"
                value={draft}
                maxLength={200}
                onChange={(e) => {
                  setDraft(e.target.value);
                  setQuery("");
                  setUserId("");
                  setFilter("");
                }}
              />
              <Button variant="outline" disabled={!draft.trim()}>
                Find organization
              </Button>
            </form>
          )}
          <FormMessage error={lookup.error ?? roster.error} />
          {query && lookup.isPending && <p>Looking up organization…</p>}
          {query && lookup.isSuccess && !org && (
            <p>No organization found. Enter an exact organization ID or slug.</p>
          )}
          {org && (
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span>
                {org.name} · {org.slug}
              </span>
              <Input
                aria-label="Search members"
                placeholder="Search by name or email"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
              <div className="flex max-h-48 w-full flex-col items-start gap-1 overflow-auto">
                <Button
                  variant={!userId ? "default" : "outline"}
                  aria-pressed={!userId}
                  onClick={() => setUserId("")}
                >
                  Entire organization
                </Button>
                {roster.data?.members
                  .filter((m) =>
                    `${m.name} ${m.email}`.toLowerCase().includes(filter.trim().toLowerCase()),
                  )
                  .map((m) => (
                    <Button
                      key={m.id}
                      size="wrap"
                      variant={userId === m.id ? "default" : "outline"}
                      aria-pressed={userId === m.id}
                      onClick={() => setUserId(m.id)}
                    >
                      {m.name} · {m.email}
                    </Button>
                  ))}
              </div>
              <span>{userId ? person?.email : "Entire organization"}</span>
              <span>
                {enabled === null ? "Inherited" : "Override"} ·{" "}
                {(enabled ?? inherited) ? "On" : "Off"}
              </span>
              <Button
                size="sm"
                disabled={!!userId && !person}
                onClick={() =>
                  edit({
                    action: "override",
                    flag,
                    organizationId: org.id,
                    userId: person?.id ?? null,
                    label: person ? `${person.email} · ${org.slug}` : org.slug,
                    enabled,
                    inherited,
                  })
                }
              >
                {enabled === null ? "Add override" : "Edit override"}
              </Button>
            </div>
          )}
        </>
      )}
      <ul className="divide-y text-sm">
        {rows.map(
          (row) =>
            (!organizationId || row.organizationId === organizationId) && (
              <li
                key={JSON.stringify([row.organizationId, row.userId])}
                className="flex flex-wrap items-center gap-3 py-3"
              >
                <span className="mr-auto">{row.label}</span>
                <span>
                  {row.enabled ? "Enabled" : "Disabled"}
                  {flag.archivedAt ? " · inactive" : ""}
                </span>
                {!flag.archivedAt && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => edit({ action: "override", flag, ...row })}
                  >
                    Edit
                  </Button>
                )}
              </li>
            ),
        )}
      </ul>
    </section>
  );
}

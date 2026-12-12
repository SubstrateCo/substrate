import { useQuery } from "@tanstack/react-query";

import { useState } from "react";

import type { Edit } from "./change-dialog";
import type { Definition, Detail } from "@/api/feature-flags";
import { useOperator } from "@/components/auth/operator-context";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { useOrganizationFlags } from "@/queries/operator/flags";
import { organizationLookupQuery } from "@/queries/operator/queries";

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
  const lookup = useQuery(organizationLookupQuery(user.id, query));
  const org = lookup.data?.organizations[0];
  const roster = useOrganizationFlags(user.id, org?.id);
  const [userId, setUserId] = useState("");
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
      <Heading level={2} variant="section">
        Organizations and users
      </Heading>
      {!flag.archivedAt && (
        <>
          {!organizationId && (
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                setQuery(draft.trim());
                setUserId("");
              }}
            >
              <Input
                aria-label="Organization ID or slug"
                placeholder="Organization ID or slug"
                value={draft}
                maxLength={200}
                onChange={(e) => setDraft(e.target.value)}
              />
              <Button variant="outline" disabled={!draft.trim()}>
                Find organization
              </Button>
            </form>
          )}
          <FormMessage error={lookup.error ?? roster.error} />
          {query && lookup.isPending && <p>Looking up organization…</p>}
          {lookup.isSuccess && !org && <p>No organization found.</p>}
          {org && (
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span>
                {org.name} · {org.slug}
              </span>
              <NativeSelect
                aria-label="Assignment target"
                value={userId}
                onChange={(e) => setUserId(e.target.value)}
              >
                <NativeSelectOption value="">Entire organization</NativeSelectOption>
                {roster.data?.members.map((m) => (
                  <NativeSelectOption key={m.id} value={m.id}>
                    {m.name} · {m.email}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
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

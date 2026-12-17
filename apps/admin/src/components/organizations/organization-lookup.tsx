import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useState, type ReactNode } from "react";

import { useOperator } from "@/components/auth/operator-context";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ContentNotice } from "@/components/feedback/content-notice";
import { PageHeader } from "@/components/layout/page-header";
import { PageBody } from "@/components/layout/page-layout/page-body";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel, FieldDescription } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Item, ItemContent, ItemTitle, ItemDescription } from "@/components/ui/item";
import { organizationLookupQuery } from "@/queries/operator/queries";
import { ArrowRight, Search } from "lucide-react";

export function OrganizationLookup() {
  const operator = useOperator();
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const result = useQuery(organizationLookupQuery(operator.user.id, query));
  let results: ReactNode = null;
  if (query && result.isError)
    results = (
      <ContentNotice
        title="Couldn't look up this organization"
        description={actionErrorMessage(result.error, "Couldn't look up this organization.")}
        tone="error"
      />
    );
  else if (query && result.isPending) results = <ContentNotice title="Looking up organization" />;
  else if (query && result.data) {
    if (result.data.organizations.length === 0)
      results = (
        <ContentNotice
          title="No organization found"
          description="Check the ID or slug and try again."
        />
      );
    else
      results = (
        <ul className="space-y-2">
          {result.data.organizations.map((organization) => (
            <li key={organization.id}>
              <Item variant="outline">
                <ItemContent>
                  <ItemTitle>
                    <Button asChild variant="link">
                      <Link
                        to="/organizations/$organizationId"
                        params={{ organizationId: organization.id }}
                      >
                        {organization.name}
                        <ArrowRight aria-hidden="true" />
                      </Link>
                    </Button>
                  </ItemTitle>
                  <ItemDescription>
                    {organization.slug} · {organization.id}
                  </ItemDescription>
                </ItemContent>
              </Item>
            </li>
          ))}
        </ul>
      );
  }
  return (
    <PageBody>
      <PageHeader
        title="Organizations"
        description="Look up a workspace to review its billing and complimentary access."
      />
      <form
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          const next = draft.trim();
          if (!next) return;
          if (next === query) void result.refetch();
          else setQuery(next);
        }}
      >
        <Field>
          <FieldLabel htmlFor="organization-query">Organization ID or slug</FieldLabel>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1">
              <Input
                id="organization-query"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                required
                data-missing-message="Enter an organization ID or slug."
                maxLength={200}
              />
            </div>
            <PendingButton type="submit" pending={result.isFetching}>
              <Search aria-hidden="true" data-icon="inline-start" />
              Look up
            </PendingButton>
          </div>
          <FieldDescription>Enter an exact organization ID or slug.</FieldDescription>
        </Field>
      </form>
      {results}
    </PageBody>
  );
}

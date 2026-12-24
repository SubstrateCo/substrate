import { ApiError } from "@substrate/contracts/http-result";
import type { OperatorBillingAction } from "@substrate/contracts/operator";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useState } from "react";

import { compOrganization, uncompOrganization } from "@/api/operator";
import { useOperator } from "@/components/auth/operator-context";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ContentNotice } from "@/components/feedback/content-notice";
import { PageHeader } from "@/components/layout/page-header";
import { PageBody } from "@/components/layout/page-layout/page-body";
import { BillingHistory } from "@/components/organizations/billing-history";
import { BillingSummary } from "@/components/organizations/billing-summary";
import { ComplimentaryDialog } from "@/components/organizations/complimentary-dialog";
import { DeleteOrganizationDialog } from "@/components/organizations/delete-organization-dialog";
import { Button } from "@/components/ui/button";
import { operatorKeys, organizationQuery } from "@/queries/operator/queries";
import { ArrowLeft, Trash2 } from "lucide-react";

export function OrganizationDetails({ organizationId }: { organizationId: string }) {
  const operator = useOperator();
  const client = useQueryClient();
  const detail = useQuery(organizationQuery(operator.user.id, organizationId));
  const [deleting, setDeleting] = useState(false);
  const [deleted, setDeleted] = useState<{ objectsRemoved: boolean } | null>(null);
  const [action, setAction] = useState<{
    kind: OperatorBillingAction;
    expectedUserId: string;
  } | null>(null);
  const mutation = useMutation({
    mutationFn: (
      input: Parameters<typeof compOrganization>[1] & { action: OperatorBillingAction },
    ) =>
      input.action === "comp"
        ? compOrganization(organizationId, {
            expectedUserId: input.expectedUserId,
            until: input.until,
            note: input.note,
          })
        : uncompOrganization(organizationId, {
            expectedUserId: input.expectedUserId,
            note: input.note,
          }),
    onSuccess: async () => {
      setAction(null);
      await client.invalidateQueries({ queryKey: operatorKeys.all });
    },
  });
  const permanent = detail.error instanceof ApiError && detail.error.status < 500;
  if (deleted)
    return (
      <PageBody>
        <ContentNotice
          title="Organization deleted"
          description={
            deleted.objectsRemoved
              ? "Its resources have been removed. User accounts were kept."
              : "Its records were deleted. Stored files are queued for cleanup."
          }
          action={
            <Button asChild variant="outline">
              <Link to="/">Back to organizations</Link>
            </Button>
          }
        />
      </PageBody>
    );
  if (detail.isError)
    return (
      <ContentNotice
        title="Couldn't open this organization"
        description={actionErrorMessage(detail.error, "Couldn't open this organization.")}
        tone="error"
        action={
          permanent ? undefined : (
            <Button variant="outline" onClick={() => void detail.refetch()}>
              Try again
            </Button>
          )
        }
      />
    );
  if (detail.isPending) return <ContentNotice title="Loading organization" />;
  const { organization, billing, history } = detail.data;
  return (
    <PageBody>
      <div className="-ml-1.5 flex">
        <Button variant="link" size="sm" asChild>
          <Link to="/">
            <ArrowLeft aria-hidden="true" data-icon="inline-start" />
            Organizations
          </Link>
        </Button>
      </div>
      <PageHeader
        title={organization.name}
        description={
          <>
            {organization.slug} · {organization.id}
          </>
        }
        actions={
          <>
            <Button variant="outline" size="sm" asChild>
              <Link to="/feature-flags" search={{ organizationId }}>
                Feature flags
              </Link>
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                mutation.reset();
                setAction({ kind: "comp", expectedUserId: operator.user.id });
              }}
            >
              Grant complimentary access
            </Button>
            {billing.complimentary && (
              <Button
                variant="destructive-ghost"
                size="sm"
                onClick={() => {
                  mutation.reset();
                  setAction({ kind: "uncomp", expectedUserId: operator.user.id });
                }}
              >
                Remove complimentary access
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={() => setDeleting(true)}>
              <Trash2 aria-hidden="true" data-icon="inline-start" />
              Delete organization
            </Button>
          </>
        }
      />
      <BillingSummary billing={billing} />
      <BillingHistory history={history} />
      {deleting && (
        <DeleteOrganizationDialog
          organization={organization}
          onClose={() => setDeleting(false)}
          onDeleted={(objectsRemoved) => {
            setDeleted({ objectsRemoved });
            setDeleting(false);
          }}
        />
      )}
      {action && (
        <ComplimentaryDialog
          key={action.kind}
          action={action.kind}
          organization={organization}
          pending={mutation.isPending}
          error={mutation.error}
          onClose={() => setAction(null)}
          onConfirm={(input) =>
            mutation.mutate({
              ...input,
              action: action.kind,
              expectedUserId: action.expectedUserId,
            })
          }
        />
      )}
    </PageBody>
  );
}

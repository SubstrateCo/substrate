import { useQuery } from "@tanstack/react-query";

import { useEffect, useRef, useState, type RefObject } from "react";

import { AuthFrame } from "../../auth/auth-frame";
import { useFocusAfterRender } from "../../feedback/dialogs/use-focus-after-render";
import { ErrorState } from "../../feedback/states/error-state";
import { SkeletonText } from "../../feedback/states/skeleton-text";
import { InvitationResponseButtons, InvitationStatus } from "../invitations/invitation-details";
import { WorkspaceTile } from "../workspace-tile";
import { CreateOrganizationForm } from "./create-organization-form";
import { SignOutButton } from "@/components/auth/sign-out/sign-out-button";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { useMeetingWorkspace } from "@/components/meetings/meeting-context";
import { useDeclineInvitationConfirm } from "@/components/organizations/invitations/accept/use-decline-invitation";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Heading } from "@/components/ui/heading";
import { Item, ItemActions, ItemContent, ItemDescription } from "@/components/ui/item";
import { Separator } from "@/components/ui/separator";
import { useExpiryTime } from "@/hooks/timing/use-expiry-time";
import { isInvitationExpired } from "@/lib/organizations/invitations";
import { roleLabel } from "@/lib/organizations/member-policy";
import { resourceState } from "@/lib/resource-state";
import { userInvitationsQueryOptions } from "@/queries/organizations/invitations/options";
import { organizationsQueryOptions } from "@/queries/organizations/options";
import { useActivateOrganization } from "@/queries/organizations/selection-mutations";
import { ChevronRight, Plus } from "lucide-react";
import { toast } from "sonner";

type Workspace = { id: string; name: string; logo?: string | null };

export function OrganizationSelection({ destination = "/messages" }: { destination?: string }) {
  const organizations = useQuery(organizationsQueryOptions());
  const invitations = useQuery(userInvitationsQueryOptions());
  const now = useExpiryTime(invitations.data?.map((item) => item.expiresAt));
  const select = useActivateOrganization(destination);
  const meetingOrganizationId = useMeetingWorkspace()?.selection?.organizationId;
  const decline = useDeclineInvitationConfirm();
  const pending = (resourceState(invitations).data ?? []).map((item) => ({
    ...item,
    expired: isInvitationExpired(item.expiresAt, now),
  }));
  const workspaces = resourceState(organizations);
  const { data, error } = workspaces;
  const loading = workspaces.status === "loading" || invitations.isPending;
  const retryOrigin = useRef<Element | null>(null);
  const firstChoice = useRef<HTMLButtonElement | null>(null);
  const creationHeading = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => {
    const origin = retryOrigin.current;
    if (!origin || loading || error) return;
    if (!origin.isConnected && document.activeElement === document.body) {
      (firstChoice.current ?? creationHeading.current)?.focus();
    }
    retryOrigin.current = null;
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Move focus once a retried load has rendered its result.
  }, [loading, error, data]);

  const listed = data ?? [];
  const hasInvitations = pending.some((invitation) => !invitation.expired);
  const collapsible = listed.length > 0 || hasInvitations;

  return (
    <AuthFrame title="Choose a workspace" actions={<SignOutButton />}>
      {meetingOrganizationId && (
        <p className="text-sm text-muted-foreground">
          Leave or close your meeting before switching workspaces.
        </p>
      )}
      <CreateWorkspace
        collapsible={collapsible}
        loading={loading}
        headingRef={creationHeading}
        destination={destination}
      />
      {(pending.length > 0 || invitations.error) && (
        <section className="space-y-2" aria-labelledby="pending-invitations-title">
          <Heading level={2} variant="label" id="pending-invitations-title">
            Invitations
          </Heading>
          {invitations.error && (
            <ErrorState
              variant="compact"
              title="Couldn’t load invitations"
              description="Your invitations are unavailable. You can still open or create a workspace."
              onRetry={() => void invitations.refetch()}
            />
          )}
          {pending.length > 0 && (
            <ul aria-label="Your invitations" className="-mx-2.5 space-y-0.5">
              {pending.map((invitation) => {
                const name = invitation.organizationName || "Workspace";
                return (
                  <li key={invitation.id}>
                    <Item size="xs" className="sm:flex-nowrap">
                      <WorkspaceTile name={name} />
                      <ItemContent className="min-w-0">
                        <p className="font-medium wrap-anywhere sm:truncate">{name}</p>
                        <ItemDescription>
                          {roleLabel(invitation.role)} ·{" "}
                          {invitation.expired ? (
                            <InvitationStatus status="pending" expired />
                          ) : (
                            <>
                              Expires <Timestamp value={invitation.expiresAt} format="date" />
                            </>
                          )}
                        </ItemDescription>
                      </ItemContent>
                      {!invitation.expired && (
                        <ItemActions className="basis-full justify-end sm:shrink-0 sm:basis-auto">
                          <InvitationResponseButtons
                            id={invitation.id}
                            name={name}
                            declining={decline.pendingId === invitation.id}
                            onDecline={() => decline.request(invitation)}
                          />
                        </ItemActions>
                      )}
                    </Item>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
      {decline.dialog}
      {error && (
        <ErrorState
          variant="compact"
          title="Couldn’t load workspaces"
          description="Your workspace list is unavailable. Try again, or create a workspace."
          onRetry={() => {
            retryOrigin.current = document.activeElement;
            void organizations.refetch();
          }}
        />
      )}
      {(workspaces.status === "loading" || listed.length > 0) && (
        <WorkspaceList
          organizations={listed}
          loading={workspaces.status === "loading"}
          openingId={select.isPending ? select.variables : undefined}
          meetingOrganizationId={meetingOrganizationId}
          firstChoiceRef={firstChoice}
          onSelect={(id) =>
            select.mutate(id, {
              onError: (error) =>
                toast.error(
                  actionErrorMessage(
                    error,
                    "We couldn't open this workspace. Try selecting it again.",
                  ),
                ),
            })
          }
        />
      )}
    </AuthFrame>
  );
}

function WorkspaceList({
  organizations,
  loading,
  openingId,
  meetingOrganizationId,
  firstChoiceRef,
  onSelect,
}: {
  organizations: Workspace[];
  loading: boolean;
  openingId?: string;
  meetingOrganizationId?: string;
  firstChoiceRef: RefObject<HTMLButtonElement | null>;
  onSelect: (id: string) => void;
}) {
  return (
    <section className="space-y-2" aria-labelledby="your-workspaces-title" aria-busy={loading}>
      <Heading level={2} variant="label" id="your-workspaces-title">
        Your workspaces
      </Heading>
      {loading && (
        <span role="status" className="sr-only">
          Loading workspaces
        </span>
      )}
      <ul
        aria-labelledby="your-workspaces-title"
        className="-mx-2.5 max-h-72 space-y-0.5 overflow-y-auto"
      >
        {(loading ? [undefined, undefined] : organizations).map((organization, index) => {
          const opening = organization !== undefined && openingId === organization.id;
          const meetingBlocked =
            !!meetingOrganizationId && organization?.id !== meetingOrganizationId;
          return (
            <li key={organization?.id ?? index}>
              <Item asChild size="xs">
                <button
                  ref={index === 0 ? firstChoiceRef : undefined}
                  type="button"
                  className="flex-nowrap text-left font-medium hover:bg-row-hover disabled:pointer-events-none disabled:opacity-60 aria-busy:opacity-100"
                  disabled={loading || openingId !== undefined || meetingBlocked}
                  aria-label={loading ? "Loading workspace" : undefined}
                  aria-busy={opening}
                  onClick={() => organization && onSelect(organization.id)}
                >
                  <WorkspaceTile
                    name={organization?.name}
                    logo={organization?.logo}
                    opening={opening}
                  />
                  <span className="min-w-0 flex-1 truncate" title={organization?.name}>
                    {organization?.name ?? <SkeletonText width="9rem" />}
                  </span>
                  <ChevronRight
                    aria-hidden="true"
                    className="size-4 shrink-0 text-muted-foreground opacity-60 transition-opacity group-hover/item:opacity-100"
                  />
                </button>
              </Item>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function CreateWorkspace({
  collapsible,
  loading,
  headingRef,
  destination,
}: {
  collapsible: boolean;
  loading: boolean;
  headingRef: RefObject<HTMLHeadingElement | null>;
  destination: string;
}) {
  const createTrigger = useRef<HTMLButtonElement | null>(null);
  const [creating, setCreating] = useState(false);
  const focusAfterRender = useFocusAfterRender();
  const showCreate = creating || (!loading && !collapsible);
  return (
    <Collapsible
      open={showCreate}
      onOpenChange={(open) => {
        setCreating(open);
        if (open) focusAfterRender(() => document.getElementById("organization-name"));
      }}
    >
      {!showCreate && (
        <CollapsibleTrigger asChild>
          <Button
            ref={createTrigger}
            type="button"
            variant="disclosure"
            className="-ml-2 self-start"
          >
            <Plus aria-hidden="true" />
            Create a workspace
          </Button>
        </CollapsibleTrigger>
      )}
      <CollapsibleContent>
        {collapsible && <Separator />}
        <section className="space-y-4 pt-4" aria-labelledby="create-workspace-title">
          <div className="flex items-center justify-between gap-2">
            <Heading
              level={2}
              id="create-workspace-title"
              ref={headingRef}
              tabIndex={-1}
              className="outline-none"
            >
              Create a workspace
            </Heading>
            {collapsible && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="-mr-2.5"
                onClick={() => {
                  setCreating(false);
                  focusAfterRender(() => createTrigger.current);
                }}
              >
                Cancel
              </Button>
            )}
          </div>
          <CreateOrganizationForm destination={destination} />
        </section>
      </CollapsibleContent>
    </Collapsible>
  );
}

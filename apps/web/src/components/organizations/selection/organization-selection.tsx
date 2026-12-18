import { createOrganizationFormSchema } from "@substrate/contracts/organizations/forms";

import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";

import { useEffect, useRef, useState } from "react";

import { InvitationResponseButtons, InvitationStatus } from "../invitations/invitation-details";
import { useUserInvitations } from "../invitations/use-user-invitations";
import { WorkspaceTile } from "../workspace-tile";
import { workspaceSlug } from "./workspace-slug";
import { AuthFrame } from "@/components/auth/auth-frame";
import { SignOutButton } from "@/components/auth/sign-out/sign-out-button";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { useFocusAfterRender } from "@/components/feedback/dialogs/use-focus-after-render";
import { ErrorState } from "@/components/feedback/states/error-state";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { FormTextField } from "@/components/forms/form-text-field";
import { useMeetingWorkspace } from "@/components/meetings/meeting-context";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Heading } from "@/components/ui/heading";
import { Item, ItemActions, ItemContent, ItemDescription } from "@/components/ui/item";
import { Separator } from "@/components/ui/separator";
import { roleLabel } from "@/lib/organizations/member-policy";
import { resourceState } from "@/lib/resource-state";
import { organizationsQueryOptions } from "@/queries/organizations/options";
import {
  useActivateOrganization,
  useCreateOrganization,
} from "@/queries/organizations/selection-mutations";
import { ChevronRight, Plus } from "lucide-react";
import { toast } from "sonner";

export function OrganizationSelection({ destination = "/messages" }: { destination?: string }) {
  const organizations = useQuery(organizationsQueryOptions());
  const { invitations, pending, decline } = useUserInvitations();
  const select = useActivateOrganization(destination);
  const meetingOrganizationId = useMeetingWorkspace()?.selection?.organizationId;
  const workspaces = resourceState(organizations);
  const loading = workspaces.status === "loading" || invitations.isPending;
  const retryOrigin = useRef<Element | null>(null);
  const firstChoice = useRef<HTMLButtonElement | null>(null);
  const creationHeading = useRef<HTMLHeadingElement | null>(null);
  const createTrigger = useRef<HTMLButtonElement | null>(null);
  const [creating, setCreating] = useState(false);
  const focusAfterRender = useFocusAfterRender();

  useEffect(() => {
    const origin = retryOrigin.current;
    if (!origin || loading || workspaces.error) return;
    if (!origin.isConnected && document.activeElement === document.body) {
      (firstChoice.current ?? creationHeading.current)?.focus();
    }
    retryOrigin.current = null;
  });

  const listed = workspaces.data ?? [];
  const collapsible = listed.length > 0 || pending.some((invitation) => !invitation.expired);
  const showCreate = creating || (!loading && !collapsible);
  const openingId = select.isPending ? select.variables : undefined;

  return (
    <AuthFrame title="Choose a workspace" actions={<SignOutButton />}>
      {meetingOrganizationId && (
        <p className="text-sm text-muted-foreground">
          Leave or close your meeting before switching workspaces.
        </p>
      )}
      <Collapsible
        open={showCreate}
        onOpenChange={(open) => {
          setCreating(open);
          if (open) focusAfterRender(() => document.getElementById("organization-name"));
        }}
      >
        {!showCreate && (
          <span className="-ml-2 inline-flex shrink-0 self-start">
            <CollapsibleTrigger asChild>
              <Button ref={createTrigger} type="button" variant="disclosure">
                <Plus aria-hidden="true" />
                Create a workspace
              </Button>
            </CollapsibleTrigger>
          </span>
        )}
        <CollapsibleContent>
          {collapsible && <Separator />}
          <section className="space-y-4 pt-4" aria-labelledby="create-workspace-title">
            <div className="flex items-center justify-between gap-2">
              <Heading level={2} id="create-workspace-title" ref={creationHeading} tabIndex={-1}>
                Create a workspace
              </Heading>
              {collapsible && (
                <div className="-mr-2.5 grid shrink-0">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setCreating(false);
                      focusAfterRender(() => createTrigger.current);
                    }}
                  >
                    Cancel
                  </Button>
                </div>
              )}
            </div>
            <CreateOrganizationForm destination={destination} />
          </section>
        </CollapsibleContent>
      </Collapsible>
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
                    <Item size="xs" wrap="small">
                      <WorkspaceTile name={name} />
                      <ItemContent>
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
                        <div className="flex basis-full justify-end sm:shrink-0 sm:basis-auto">
                          <ItemActions>
                            <InvitationResponseButtons
                              id={invitation.id}
                              name={name}
                              declining={decline.pendingId === invitation.id}
                              onDecline={() => decline.request(invitation)}
                            />
                          </ItemActions>
                        </div>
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
      {workspaces.error && (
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
        <section
          className="space-y-2"
          aria-labelledby="your-workspaces-title"
          aria-busy={workspaces.status === "loading"}
        >
          <Heading level={2} variant="label" id="your-workspaces-title">
            Your workspaces
          </Heading>
          {workspaces.status === "loading" && (
            <span role="status" className="sr-only">
              Loading workspaces
            </span>
          )}
          <ul
            aria-labelledby="your-workspaces-title"
            className="-mx-2.5 max-h-72 space-y-0.5 overflow-y-auto"
          >
            {(workspaces.status === "loading" ? [undefined, undefined] : listed).map(
              (organization, index) => {
                const opening = organization !== undefined && openingId === organization.id;
                const blocked =
                  Boolean(meetingOrganizationId) && organization?.id !== meetingOrganizationId;
                return (
                  <li key={organization?.id ?? index}>
                    <Button
                      type="button"
                      variant="row"
                      size="row"
                      ref={index === 0 ? firstChoice : undefined}
                      disabled={
                        workspaces.status === "loading" || openingId !== undefined || blocked
                      }
                      aria-label={workspaces.status === "loading" ? "Loading workspace" : undefined}
                      aria-busy={opening}
                      onClick={() =>
                        organization &&
                        select.mutate(organization.id, {
                          onError: (err) =>
                            toast.error(
                              actionErrorMessage(
                                err,
                                "We couldn't open this workspace. Try selecting it again.",
                              ),
                            ),
                        })
                      }
                    >
                      <span className="flex w-full items-center gap-2 font-medium">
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
                          className="size-4 shrink-0 text-muted-foreground opacity-60 transition-opacity group-hover/button:opacity-100"
                        />
                      </span>
                    </Button>
                  </li>
                );
              },
            )}
          </ul>
        </section>
      )}
    </AuthFrame>
  );
}

function CreateOrganizationForm({ destination = "/messages" }: { destination?: string }) {
  const activate = useActivateOrganization(destination);
  const create = useCreateOrganization();
  const [editingSlug, setEditingSlug] = useState(false);
  const form = useForm({
    defaultValues: { name: "", slug: "" },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: { onDynamic: createOrganizationFormSchema },
    onSubmit: ({ value }) => {
      if (!create.isPending)
        create.mutate(createOrganizationFormSchema.parse(value), {
          onSuccess: (created) => activate.mutate(created.id),
        });
    },
    onSubmitInvalid: ({ formApi }) => {
      const field = formApi.getFieldMeta("name")?.isValid ? "slug" : "name";
      document.getElementById(`organization-${field}`)?.focus();
    },
  });
  if (create.data) {
    const created = create.data;
    return (
      <div className="space-y-4">
        <p className="text-sm">{created.name} was created. Continue to open it.</p>
        <FormMessage
          error={activate.error}
          errorDescription="Your workspace was created, but we couldn’t open it. Try again without creating another one."
        />
        <div className="grid grid-cols-1">
          <PendingButton
            size="lg"
            pending={activate.isPending}
            onClick={() => activate.mutate(created.id)}
          >
            Continue setup
          </PendingButton>
        </div>
      </div>
    );
  }
  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <form.Field
        name="name"
        listeners={{
          onChange: ({ value, fieldApi }) => {
            if (fieldApi.form.getFieldMeta("slug")?.isTouched) return;
            fieldApi.form.setFieldValue("slug", workspaceSlug(value), { dontUpdateMeta: true });
          },
        }}
      >
        {(field) => (
          <FormTextField
            field={field}
            id="organization-name"
            label="Workspace name"
            placeholder="For example: Northwind Labs"
            autoComplete="organization"
            aria-required
          />
        )}
      </form.Field>
      <form.Subscribe selector={(state) => state.values}>
        {({ name, slug }) =>
          editingSlug || (name.trim().length > 0 && !slug) ? (
            <form.Field name="slug">
              {(field) => (
                <FormTextField
                  field={field}
                  id="organization-slug"
                  label="Workspace slug"
                  description="Filled in from the name. Use lowercase letters, numbers, and hyphens."
                  placeholder="For example: northwind-labs"
                  autoCapitalize="none"
                  spellCheck={false}
                  aria-required
                />
              )}
            </form.Field>
          ) : (
            slug && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <span className="min-w-0 wrap-anywhere">Workspace slug: {slug}</span>
                <Button type="button" variant="link" size="sm" onClick={() => setEditingSlug(true)}>
                  Edit
                </Button>
              </div>
            )
          )
        }
      </form.Subscribe>
      <FormMessage
        error={create.error}
        errorDescription="We couldn’t create your workspace. Check the name and slug, then try again."
      />
      <div className="grid grid-cols-1">
        <PendingButton size="lg" pending={create.isPending}>
          Create workspace
        </PendingButton>
      </div>
    </form>
  );
}

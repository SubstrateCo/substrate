import type { SharingInvitation } from "@/api/messaging/sharing";
import { AuthLink } from "@/components/auth/auth-link";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { OptionSelect } from "@/components/forms/option-select";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import { Globe } from "lucide-react";

export function SharingAcceptanceForm({
  invitation,
  organizations,
  organizationId,
  confirmed,
  busy,
  error,
  onOrganization,
  onConfirmed,
  onAccept,
  onDecline,
}: {
  invitation: SharingInvitation;
  organizations: { id: string; name: string }[];
  organizationId: string;
  confirmed: boolean;
  busy: boolean;
  error?: Error | null;
  onOrganization: (id: string) => void;
  onConfirmed: (value: boolean) => void;
  onAccept: () => void;
  onDecline: () => void;
}) {
  return (
    <div className="space-y-5">
      <div className="flex items-start gap-3 rounded-lg border p-3 wrap-anywhere">
        <span
          aria-hidden="true"
          className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground"
        >
          <Globe className="size-4" />
        </span>
        <div className="min-w-0 space-y-1 text-sm">
          <p>
            <span className="font-medium">{invitation.hostName}</span>{" "}
            {invitation.kind === "connection" ? (
              "invited your organization to connect."
            ) : (
              <>
                invited you to{" "}
                <span className="font-medium">{invitation.name ?? "a conversation"}</span>.
              </>
            )}
          </p>
          <p className="text-muted-foreground">Invited email: {invitation.email}</p>
          <p className="text-muted-foreground">
            {invitation.purpose === "organization"
              ? "An owner or admin must approve for your workspace. Other members can request approval."
              : "Only you are invited. Other members of your workspace don’t get access."}
          </p>
        </div>
      </div>
      <Field>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <FieldLabel htmlFor="sharing-organization">Your workspace</FieldLabel>
          {!invitation.targetOrganizationId && (
            <AuthLink
              className="text-sm font-normal text-muted-foreground hover:text-foreground"
              to="/onboarding"
              search={{ redirect: `/accept-sharing/${invitation.id}` }}
            >
              Create a workspace
            </AuthLink>
          )}
        </div>
        <OptionSelect
          value={organizationId}
          onChange={onOrganization}
          disabled={busy || !!invitation.targetOrganizationId}
          options={organizations
            .filter((org) => org.id !== invitation.hostOrganizationId)
            .map((org) => ({ value: org.id, label: org.name }))}
          trigger={{ id: "sharing-organization", className: "w-full" }}
          placeholder="Choose your workspace"
        />
      </Field>
      <Field orientation="horizontal" className="items-start">
        <Checkbox
          id="accept-sharing-history"
          className="mt-0.5"
          checked={confirmed}
          onCheckedChange={(value) => onConfirmed(value === true)}
          disabled={busy}
        />
        <FieldLabel htmlFor="accept-sharing-history">
          {invitation.kind === "connection"
            ? "I approve connecting these organizations. Channels and records are not shared automatically."
            : "I understand that participants can read the full conversation history. Linked private records are not shared."}
        </FieldLabel>
      </Field>
      <FormMessage error={error} />
      <div className="flex flex-col gap-2">
        <PendingButton
          className="w-full"
          size="lg"
          pending={busy}
          disabled={!organizationId || !confirmed}
          onClick={onAccept}
        >
          Accept invitation
        </PendingButton>
        <Button variant="outline" size="lg" className="w-full" disabled={busy} onClick={onDecline}>
          Decline invitation
        </Button>
      </div>
    </div>
  );
}

import {
  externalProviderInfo,
  setExternalWebhookInput,
  type ExternalAssistantConfiguration,
} from "@substrate/contracts/external-assistants";

import { useState } from "react";

import { WithReason } from "./with-reason";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { NativeField } from "@/components/forms/native-form";
import { SettingsRow } from "@/components/layout/settings-section";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { eventSubscriptionSummary } from "@/lib/external-assistants/event-subscriptions";
import { webhookSummary, webhookTestMessage } from "@/lib/external-assistants/webhook";
import { useExternalWebhook } from "@/queries/external-assistants/mutations";
import { Webhook } from "lucide-react";
import { toast } from "sonner";

type Dialog = "save" | "remove";

/**
 * Instant replies for a provider whose client subscribes to MCP events by itself: read-only, since
 * the owner sets nothing. It says whether a subscription is live and when it must be renewed.
 */
export function EventSubscriptionRow({ assistant }: { assistant: ExternalAssistantConfiguration }) {
  const summary = eventSubscriptionSummary(assistant.connection.eventSubscriptions);
  return (
    <SettingsRow
      label="Instant replies"
      description={
        <span>
          {summary.text}
          {summary.renewsBefore && (
            <>
              {" "}
              <Timestamp value={summary.renewsBefore} format="datetime" />
            </>
          )}
        </span>
      }
      // Read-only: the assistant subscribes and renews by itself.
      control={null}
    />
  );
}

/**
 * The owner's webhook for instant replies, for providers that take one. The owner pastes the
 * routine's URL and sender key; the key is never shown again. Saving sends a test wake at once,
 * so the row shows whether the provider accepted it.
 */
export function InstantRepliesRow({
  assistant,
  offReason,
}: {
  assistant: ExternalAssistantConfiguration;
  /** Set while the assistant is off: the webhook cannot be changed then. */
  offReason: string | undefined;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const webhook = useExternalWebhook(userId, organizationId);
  const dialog = useStateDialog<Dialog>();
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const summary = webhookSummary(assistant.connection.webhook, assistant.provider);
  const app = externalProviderInfo[assistant.provider].app;
  const set = summary.state !== "missing";

  const test = () =>
    webhook.test.mutate(assistant.id, {
      onSuccess: (result) => {
        const { ok, message } = webhookTestMessage(result, assistant.provider);
        if (ok) toast.success(message);
        else toast.error(message);
      },
      onError: () => toast.error("Couldn't send a test wake. Try again."),
    });

  const save = async (form: FormData) => {
    const parsed = setExternalWebhookInput.safeParse({
      id: assistant.id,
      url: form.get("url"),
      key: form.get("key"),
    });
    if (!parsed.success) {
      setSaveError(parsed.error.issues[0]?.message ?? "Check the URL and the key.");
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      await webhook.save(parsed.data);
      dialog.close();
      test();
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "We couldn't save the webhook.");
    } finally {
      setSaving(false);
    }
  };

  const closeSave = () => {
    setSaveError(null);
    dialog.close();
  };

  return (
    <>
      <SettingsRow
        label="Instant replies"
        description={
          <span>
            {summary.text}
            {summary.since && (
              <>
                {" "}
                <Timestamp value={summary.since} />
              </>
            )}
          </span>
        }
        control={
          <WithReason reason={offReason}>
            {set ? (
              <span className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={!!offReason}
                  onClick={(event) => dialog.open("save", event.currentTarget)}
                >
                  Replace
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={!!offReason}
                  onClick={(event) => dialog.open("remove", event.currentTarget)}
                >
                  Remove
                </Button>
              </span>
            ) : (
              <Button
                type="button"
                variant="outline"
                disabled={!!offReason}
                onClick={(event) => dialog.open("save", event.currentTarget)}
              >
                <Webhook aria-hidden="true" />
                Add webhook
              </Button>
            )}
          </WithReason>
        }
      />
      {dialog.value === "save" && (
        <FormDialog
          title={set ? "Replace webhook" : "Add webhook"}
          description={`${app} wakes the assistant through this webhook as soon as new work arrives.`}
          saveLabel="Save"
          nativeValidation
          pending={saving}
          error={saveError}
          errorDescription="We couldn't save the webhook."
          onClose={closeSave}
          onRestoreFocus={dialog.restoreFocus}
          onSubmit={save}
        >
          <NativeField
            id="webhook-url"
            name="url"
            label="Webhook URL"
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            required
            missingMessage="Enter the webhook URL."
          />
          <NativeField
            id="webhook-key"
            name="key"
            label="Sender key"
            type="password"
            autoComplete="off"
            spellCheck={false}
            required
            missingMessage="Enter the sender key."
            description={`Copy both from the routine's details in ${app}. The key is stored encrypted and never shown again.`}
          />
        </FormDialog>
      )}
      {dialog.value === "remove" && (
        <ConfirmDialog
          title="Remove the webhook?"
          description="The assistant goes back to checking for work every few minutes."
          confirmLabel="Remove webhook"
          destructive
          pending={webhook.remove.isPending}
          error={webhook.remove.error}
          errorDescription="We couldn't remove the webhook. Try again."
          onClose={() => {
            webhook.remove.reset();
            dialog.close();
          }}
          onRestoreFocus={dialog.restoreFocus}
          onConfirm={() =>
            webhook.remove.mutate(assistant.id, {
              onSuccess: () => {
                toast.success("Webhook removed.");
                dialog.close();
              },
            })
          }
        />
      )}
    </>
  );
}

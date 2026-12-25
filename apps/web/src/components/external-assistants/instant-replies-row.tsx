import {
  externalProviderInfo,
  setExternalWebhookInput,
  type ExternalAssistantConfiguration,
} from "@substrate/contracts/external-assistants";

import { useState, type KeyboardEvent } from "react";

import { WithReason } from "./with-reason";
import { formText } from "@/components/auth/form-values";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { NativeField, NativeValidationScope } from "@/components/forms/native-form";
import { useNativeValidation } from "@/components/forms/use-native-validation";
import { SettingsRow } from "@/components/layout/settings";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { signalUrlCopy } from "@/lib/external-assistants/connection-copy";
import { eventSubscriptionSummary } from "@/lib/external-assistants/event-subscriptions";
import {
  webhookSummary,
  webhookTestMessage,
  type WebhookTestMessage,
} from "@/lib/external-assistants/webhook";
import { useExternalWebhook } from "@/queries/external-assistants/mutations";
import { Check, CircleAlert, Webhook } from "lucide-react";
import { toast } from "sonner";

type Dialog = "save" | "remove";
type WebhookValues = { url: string; key: string };

/** What the owner reads about the webhook before the fields: where both values come from. */
const webhookDescription = (app: string) =>
  `${app} wakes the assistant through this webhook as soon as new work arrives. Copy both the POST URL and the key from the routine's details in ${app}. The key is stored encrypted and never shown again.`;

/**
 * Saves the owner's webhook, then sends a test wake at once, so the owner learns whether the
 * provider accepted it. The list refreshes from the test, and from the owner's `agents` hint.
 */
function useWebhookSetup(assistant: ExternalAssistantConfiguration) {
  const { userId } = useWorkspaceScope();
  const webhook = useExternalWebhook(userId);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<WebhookTestMessage | null>(null);
  /** The test result, or null when nothing was saved. */
  const save = async (values: WebhookValues): Promise<WebhookTestMessage | null> => {
    const parsed = setExternalWebhookInput.safeParse({ id: assistant.id, ...values });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check the URL and the key.");
      return null;
    }
    setSaving(true);
    setError(null);
    setResult(null);
    try {
      try {
        await webhook.save(parsed.data);
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : "We couldn't save the webhook.");
        return null;
      }
      let tested: WebhookTestMessage;
      try {
        tested = webhookTestMessage(
          await webhook.test.mutateAsync(assistant.id),
          assistant.provider,
        );
      } catch {
        tested = {
          ok: false,
          message: "The webhook is saved, but the test wake failed. Try again.",
        };
      }
      setResult(tested);
      return tested;
    } finally {
      setSaving(false);
    }
  };
  const reset = () => {
    setError(null);
    setResult(null);
  };
  return { webhook, saving, error, result, save, reset };
}

/**
 * The webhook's two fields, for the settings dialog and for the new assistant flow. The dialog
 * reads them as form data; the flow, which sits inside its own form, passes `values`.
 */
function WebhookFields({
  idPrefix,
  values,
  onValuesChange,
  onEnter,
}: {
  idPrefix: string;
  values?: WebhookValues;
  onValuesChange?: (values: WebhookValues) => void;
  /** Enter in a field: the flow saves instead of submitting its own form. */
  onEnter?: () => void;
}) {
  const controlled = (name: keyof WebhookValues) =>
    values && onValuesChange
      ? {
          value: values[name],
          onChange: (event: { target: { value: string } }) =>
            onValuesChange({ ...values, [name]: event.target.value }),
        }
      : {};
  const onKeyDown = (event: KeyboardEvent) => {
    if (!onEnter || event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    onEnter();
  };
  return (
    <>
      <NativeField
        id={`${idPrefix}-url`}
        name="url"
        label="Webhook URL"
        type="url"
        inputMode="url"
        autoComplete="off"
        spellCheck={false}
        required
        missingMessage="Enter the webhook URL."
        onKeyDown={onKeyDown}
        {...controlled("url")}
      />
      <NativeField
        id={`${idPrefix}-key`}
        name="key"
        label="Sender key"
        type="password"
        autoComplete="off"
        spellCheck={false}
        required
        missingMessage="Enter the sender key."
        onKeyDown={onKeyDown}
        {...controlled("key")}
      />
    </>
  );
}

/** The result of the last test wake, in words and with an icon, never by colour alone. */
function TestWakeResult({ result }: { result: WebhookTestMessage }) {
  const Icon = result.ok ? Check : CircleAlert;
  return (
    <p
      role={result.ok ? "status" : "alert"}
      className={
        result.ok
          ? "flex items-start gap-1.5 text-sm text-success"
          : "flex items-start gap-1.5 text-sm text-destructive"
      }
    >
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      {result.message}
    </p>
  );
}

/**
 * The webhook form inside the new assistant flow: the same fields as the settings dialog, with
 * the test wake's result shown in place. The flow's checklist marks the line done once the
 * webhook is verified.
 */
export function InlineWebhookForm({
  assistant,
  idPrefix,
}: {
  assistant: ExternalAssistantConfiguration;
  idPrefix: string;
}) {
  const setup = useWebhookSetup(assistant);
  const validation = useNativeValidation();
  const [values, setValues] = useState<WebhookValues>({ url: "", key: "" });
  const app = externalProviderInfo[assistant.provider].app;
  const replacing = !!assistant.connection.webhook;
  const save = () => {
    if (setup.saving) return;
    void setup.save(values).then((tested) => {
      // The key is never kept: a saved one is cleared from the fields.
      if (tested) setValues({ url: "", key: "" });
    });
  };
  return (
    <NativeValidationScope validation={validation}>
      <div role="group" aria-label={`${app} webhook`} className="grid min-w-0 gap-3">
        <WebhookFields
          idPrefix={idPrefix}
          values={values}
          onValuesChange={(next) => {
            setup.reset();
            setValues(next);
          }}
          onEnter={save}
        />
        <FormMessage error={setup.error} errorDescription="We couldn't save the webhook." />
        {setup.result && <TestWakeResult result={setup.result} />}
        <div>
          <PendingButton type="button" variant="outline" pending={setup.saving} onClick={save}>
            <Webhook aria-hidden="true" />
            {replacing ? "Replace and send a test wake" : "Save and send a test wake"}
          </PendingButton>
        </div>
      </div>
    </NativeValidationScope>
  );
}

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
 * Instant replies for a provider that sets up its own signal URL from the setup prompt:
 * read-only, since the owner sets nothing.
 */
export function SignalUrlRow({ assistant }: { assistant: ExternalAssistantConfiguration }) {
  return (
    <SettingsRow
      label="Instant replies"
      description={
        assistant.connection.signalUrl === "active" ? signalUrlCopy.active : signalUrlCopy.none
      }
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
  buttonId,
}: {
  assistant: ExternalAssistantConfiguration;
  /** Set while the assistant is off: the webhook cannot be changed then. */
  offReason: string | undefined;
  /** The id of the row's first button, so the setup checklist can lead to it. */
  buttonId?: string;
}) {
  const setup = useWebhookSetup(assistant);
  const dialog = useStateDialog<Dialog>();
  const summary = webhookSummary(assistant.connection.webhook, assistant.provider);
  const app = externalProviderInfo[assistant.provider].app;
  const set = summary.state !== "missing";
  const { webhook } = setup;

  const save = async (form: FormData) => {
    const tested = await setup.save({
      url: formText(form, "url"),
      key: formText(form, "key"),
    });
    if (!tested) return;
    dialog.close();
    if (tested.ok) toast.success(tested.message);
    else toast.error(tested.message);
  };

  const closeSave = () => {
    setup.reset();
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
                  id={buttonId}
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
                id={buttonId}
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
          description={webhookDescription(app)}
          saveLabel="Save"
          nativeValidation
          pending={setup.saving}
          error={setup.error}
          errorDescription="We couldn't save the webhook."
          onClose={closeSave}
          onRestoreFocus={dialog.restoreFocus}
          onSubmit={save}
        >
          <WebhookFields idPrefix="webhook" />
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

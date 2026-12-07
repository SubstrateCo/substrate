import {
  externalAssistantLimits,
  externalMcpUrl,
  joinsByOAuth,
  type ExternalAssistantConfiguration,
  type ExternalProvider,
} from "@substrate/contracts/external-assistants";

import { useQuery } from "@tanstack/react-query";

import { useId, useRef, useState, type ComponentProps, type ReactNode } from "react";

import { KeyReveal, ServerUrlReveal } from "../key-reveal";
import { SetupPromptButton } from "../setup-prompt-button";
import { ConnectOrder, ConnectOrderItem } from "./connect-order";
import { ProviderChoice } from "./provider-choice";
import { StepList } from "@/components/agents/create/step-list";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { keepFocusOnPointerDown } from "@/components/feedback/dialogs/keep-focus";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { providerLabel } from "@/lib/external-assistants/providers";
import { appLabel } from "@/lib/external-assistants/providers";
import { externalAssistantStatus, externalProviderChoices } from "@/lib/external-assistants/status";
import { externalAssistantsQueryOptions } from "@/queries/external-assistants/catalog";
import {
  useExternalAssistantMutations,
  useIssueExternalKey,
} from "@/queries/external-assistants/mutations";
import { useDirectMessage } from "@/queries/messaging/conversations/conversations";
import { ArrowLeft, Check } from "lucide-react";

const steps = [
  { label: "Assistant", description: "Choose the service your assistant runs on." },
  { label: "Details", description: "Name it so you can tell it apart from your other agents." },
  {
    label: "Connect",
    description: "Do these in your assistant, in this order.",
  },
  {
    label: "Waiting",
    description: "Your assistant connects on its own. This updates when it does.",
  },
] as const;

const firstAvailable = externalProviderChoices.find((choice) => choice.available)?.provider;

/** The parts of the flow. Its frame, a dialog or a page, places them and wraps them in the form. */
export type ConnectAssistantFlowParts = {
  formProps: ComponentProps<"form">;
  title: string;
  description: string;
  stepList: ReactNode;
  body: ReactNode;
  /** Back to the previous step, or to the frame's own previous screen. */
  back: ReactNode;
  /** Cancel before the assistant exists, then Finish later, then Done once it connected. */
  secondary: ReactNode;
  primary: ReactNode;
  /** While true, the frame must not close. */
  pending: boolean;
  /** The assistant once it exists. A frame that closes then finishes later with it. */
  assistant: ExternalAssistantConfiguration | undefined;
};

export type ConnectAssistantFlowProps = {
  /** The assistant exists. `conversationId` is set when the owner chose to open its conversation. */
  onDone: (assistant: ExternalAssistantConfiguration, conversationId?: string) => void;
  /** The owner left before the assistant was created. */
  onCancel: () => void;
  /** Back from the first step, such as to the frame's choice of agent kind. */
  onBack?: () => void;
};

/**
 * The flow's state and parts, for a frame that must stay mounted around other content, such as
 * the new agent dialog. The assistant and its key are created once, when the Connect step opens.
 * The key lives only in this hook's state.
 */
export function useConnectAssistantFlow({
  onDone,
  onCancel,
  onBack,
}: ConnectAssistantFlowProps): ConnectAssistantFlowParts {
  const { userId, organizationId } = useWorkspaceScope();
  const formId = useId();
  const { create } = useExternalAssistantMutations(userId, organizationId);
  const issueKey = useIssueExternalKey(userId, organizationId);
  const direct = useDirectMessage(organizationId);
  const catalog = useQuery(externalAssistantsQueryOptions(userId, organizationId));
  const [step, setStep] = useState(0);
  const [provider, setProvider] = useState<ExternalProvider | undefined>(firstAvailable);
  const [name, setName] = useState("");
  const [label, setLabel] = useState("");
  const [nameChecked, setNameChecked] = useState(false);
  const [created, setCreated] = useState<ExternalAssistantConfiguration>();
  const [key, setKey] = useState<string>();
  const [keyPending, setKeyPending] = useState(false);
  const [keyError, setKeyError] = useState<Error | null>(null);
  // Guards creation against a second press while the first request runs.
  const connecting = useRef(false);
  const nameMissing = nameChecked && !name.trim();
  // The list shows the newest state; the `agents` hint refreshes it when the assistant connects.
  const live =
    catalog.data?.assistants.find((assistant) => assistant.id === created?.id) ?? created;
  const connected = !!live && externalAssistantStatus(live) === "connected";
  // An assistant that signs in needs no key: its owner allows it from the assistant's app.
  const signsIn = !!provider && joinsByOAuth(provider);
  // The server names its public URL: the app's own origin only proxies the API.
  const serverUrl = catalog.data?.serverUrl;
  const mcpUrl =
    created && serverUrl !== undefined ? externalMcpUrl(serverUrl, created.id) : undefined;
  const pending = create.isPending || keyPending || direct.isPending;

  async function issue(assistant: ExternalAssistantConfiguration) {
    setKeyPending(true);
    setKeyError(null);
    try {
      setKey((await issueKey(assistant.id)).key);
    } catch (failure) {
      setKeyError(failure instanceof Error ? failure : new Error("Key not created."));
    } finally {
      setKeyPending(false);
    }
  }

  /** Creates the assistant and its key once. A retry only issues the missing key. */
  async function connect() {
    if (connecting.current || !provider) return;
    connecting.current = true;
    try {
      let assistant = created;
      if (!assistant) {
        assistant = await create.mutateAsync({
          provider,
          name: name.trim(),
          label: label.trim() || undefined,
        });
        setCreated(assistant);
      }
      setStep(2);
      if (!key && !joinsByOAuth(assistant.provider)) await issue(assistant);
    } catch {
      // The create error shows under the details.
    } finally {
      connecting.current = false;
    }
  }

  function advance() {
    if (pending) return;
    if (step === 0) {
      if (!provider) return;
      if (!name.trim()) setName(providerLabel(provider));
      return setStep(1);
    }
    if (step === 1) {
      setNameChecked(true);
      if (!name.trim()) return;
      return void connect();
    }
    if (step === 2) {
      if (!key && created && !signsIn) return void issue(created);
      return setStep(3);
    }
    if (created)
      direct.mutate(
        { agentIds: [created.id] },
        { onSuccess: (conversation) => onDone(live ?? created, conversation.id) },
      );
  }

  let primaryLabel = "Next";
  if (step === 2 && !key && keyError) primaryLabel = "Try again";
  if (step === 3) primaryLabel = "Open the conversation";

  const body = (
    <FieldSet disabled={pending} className="min-w-0">
      {step === 0 && <ProviderChoice value={provider} onValueChange={setProvider} />}
      {step === 1 && (
        <>
          <Field data-invalid={nameMissing}>
            <FieldLabel htmlFor={`${formId}-name`}>Name</FieldLabel>
            <Input
              id={`${formId}-name`}
              required
              autoFocus
              maxLength={externalAssistantLimits.nameLength}
              aria-invalid={nameMissing}
              aria-describedby={nameMissing ? `${formId}-name-error` : undefined}
              value={name}
              onChange={(event) => {
                create.reset();
                setName(event.target.value);
              }}
            />
            {nameMissing && <FieldError id={`${formId}-name-error`}>Enter a name.</FieldError>}
          </Field>
          <Field>
            <FieldLabel htmlFor={`${formId}-label`}>Account label (optional)</FieldLabel>
            <Input
              id={`${formId}-label`}
              maxLength={externalAssistantLimits.labelLength}
              aria-describedby={`${formId}-label-description`}
              value={label}
              onChange={(event) => {
                create.reset();
                setLabel(event.target.value);
              }}
            />
            <FieldDescription id={`${formId}-label-description`}>
              Use a label to tell apart assistants from different accounts.
            </FieldDescription>
          </Field>
          <FormMessage
            error={create.error}
            errorDescription="We couldn't add this assistant. Try again."
          />
        </>
      )}
      {step === 2 && created && signsIn && (
        <ConnectOrder>
          <ConnectOrderItem number={1} title="Copy this URL.">
            {mcpUrl ? (
              <ServerUrlReveal value={mcpUrl} />
            ) : (
              <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
                <Spinner aria-hidden="true" />
                Loading the server URL.
              </p>
            )}
          </ConnectOrderItem>
          <ConnectOrderItem
            number={2}
            title={`In ${appLabel(created.provider)}, add a connector with this URL.`}
          />
          <ConnectOrderItem number={3} title="Sign in to Substrate and allow the connection." />
        </ConnectOrder>
      )}
      {step === 2 && created && !signsIn && (
        <ConnectOrder>
          <ConnectOrderItem number={1} title="Paste this URL into your assistant’s connector.">
            {mcpUrl ? (
              <ServerUrlReveal value={mcpUrl} />
            ) : (
              <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
                <Spinner aria-hidden="true" />
                Loading the server URL.
              </p>
            )}
          </ConnectOrderItem>
          <ConnectOrderItem
            number={2}
            title="Paste this key into its secure form. You can’t see it again."
          >
            {key ? (
              <KeyReveal value={key} />
            ) : (
              <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
                {keyPending && <Spinner aria-hidden="true" />}
                {keyPending ? "Creating the key." : "No key yet."}
              </p>
            )}
            <FormMessage error={keyError} errorDescription="We couldn't create a key. Try again." />
          </ConnectOrderItem>
          <ConnectOrderItem number={3} title="Paste the setup prompt into its chat.">
            <div>{mcpUrl && <SetupPromptButton provider={created.provider} mcpUrl={mcpUrl} />}</div>
          </ConnectOrderItem>
        </ConnectOrder>
      )}
      {step === 3 && created && (
        <>
          <p role="status" className="flex items-center gap-2 text-sm font-medium">
            {connected ? (
              <Check aria-hidden="true" className="size-4 text-success" />
            ) : (
              <Spinner aria-hidden="true" />
            )}
            {connected && "Connected"}
            {!connected && (signsIn ? "Waiting for the connection…" : "Waiting for first contact…")}
          </p>
          <p className="text-sm text-muted-foreground">
            {connected
              ? `${live.name} can read and reply here with your access.`
              : "You can close this. Its status in your agents list changes when it connects."}
          </p>
          {/* A signed-in assistant gets its setup prompt once it can use it. */}
          {connected && signsIn && mcpUrl && (
            <div className="grid min-w-0 gap-2">
              <p className="text-sm">Paste the setup prompt into its chat.</p>
              <div>
                <SetupPromptButton provider={created.provider} mcpUrl={mcpUrl} />
              </div>
            </div>
          )}
          <FormMessage
            error={direct.error}
            errorDescription="We couldn't open the conversation. Try again."
          />
        </>
      )}
    </FieldSet>
  );

  // Once the assistant exists, its provider and details change in its settings instead.
  const showBack = step === 1 || (step === 0 && !!onBack);
  const finished = step === steps.length - 1 && connected;
  const current = steps[step] ?? steps[0];
  return {
    formProps: {
      id: formId,
      noValidate: true,
      onSubmit: (event) => {
        event.preventDefault();
        advance();
      },
    },
    title: "Connect an assistant",
    description: finished ? "Your assistant is connected." : current.description,
    // Once the assistant connects during the last step, that step is done too.
    stepList: (
      <StepList
        steps={steps.map((item, index) =>
          finished && index === steps.length - 1 ? "Connected" : item.label,
        )}
        current={finished ? steps.length : step}
      />
    ),
    body,
    back: showBack && (
      <Button
        type="button"
        variant="ghost"
        disabled={pending}
        onPointerDown={keepFocusOnPointerDown}
        onClick={() => (step === 0 ? onBack?.() : setStep(step - 1))}
      >
        <ArrowLeft aria-hidden="true" />
        Back
      </Button>
    ),
    secondary: created ? (
      <Button
        type="button"
        variant="outline"
        disabled={pending}
        onClick={() => onDone(live ?? created)}
      >
        {/* Once connected there is nothing left to finish: the button only closes. */}
        {connected ? "Done" : "Finish later"}
      </Button>
    ) : (
      <Button type="button" variant="outline" disabled={pending} onClick={onCancel}>
        Cancel
      </Button>
    ),
    primary: (
      <PendingButton
        type="submit"
        form={formId}
        pending={pending}
        disabled={(step === 0 && !provider) || (step === 2 && !signsIn && !key && !keyError)}
      >
        {primaryLabel}
      </PendingButton>
    ),
    pending,
    assistant: live,
  };
}

import { agentLimits } from "@substrate/contracts/agents";
import {
  externalAssistantLimits,
  externalMcpUrl,
  joinsByOAuth,
  type ExternalAssistantConfiguration,
  type ExternalProvider,
} from "@substrate/contracts/external-assistants";

import { useQuery } from "@tanstack/react-query";

import { useId, useRef, useState, type ComponentProps, type ReactNode } from "react";

import { SetupChecklist } from "../connection-steps";
import { KeyReveal, ServerUrlReveal } from "../key-reveal";
import { SetupPromptButton } from "../setup-prompt-button";
import { ConnectOrder, ConnectOrderItem } from "./connect-order";
import { ProviderChoice } from "./provider-choice";
import { StepList } from "@/components/agents/create/step-list";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { keepFocusOnPointerDown } from "@/components/feedback/dialogs/keep-focus";
import { InlineNotice } from "@/components/feedback/inline-notice";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { assistantSetup, openSetupSummary } from "@/lib/external-assistants/connection-steps";
import { providerLabel } from "@/lib/external-assistants/providers";
import { appLabel } from "@/lib/external-assistants/providers";
import { externalProviderChoices } from "@/lib/external-assistants/status";
import { agentCatalogQueryOptions } from "@/queries/agents/catalog";
import { useCreateExternalAgent } from "@/queries/agents/mutations";
import { useIssueExternalKey } from "@/queries/external-assistants/mutations";
import { useDirectMessage } from "@/queries/messaging/conversations/conversations";
import { ArrowLeft, TriangleAlert } from "lucide-react";

const steps = [
  { label: "Assistant", description: "Choose the service your assistant runs on." },
  { label: "Details", description: "Name it so you can tell it apart from your other agents." },
  {
    label: "Connect",
    description: "Do these in your assistant, in this order.",
  },
  {
    label: "Finish setup",
    description: "Finish these so your assistant answers here. The list updates on its own.",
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
  /** Cancel before the assistant exists, then Finish later, or Open the conversation once set up. */
  secondary: ReactNode;
  primary: ReactNode;
  /** While true, the frame must not close. */
  pending: boolean;
  /**
   * The frame's close, such as Escape: once the assistant exists, it asks first while setup is
   * not finished, then finishes later.
   */
  leave: () => void;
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
  const create = useCreateExternalAgent(userId);
  const issueKey = useIssueExternalKey(userId);
  const direct = useDirectMessage(organizationId);
  const catalog = useQuery(agentCatalogQueryOptions(userId));
  const [step, setStep] = useState(0);
  const [provider, setProvider] = useState<ExternalProvider | undefined>(firstAvailable);
  const [name, setName] = useState("");
  const [label, setLabel] = useState("");
  const [nameChecked, setNameChecked] = useState(false);
  const [created, setCreated] = useState<ExternalAssistantConfiguration>();
  const [key, setKey] = useState<string>();
  const [keyPending, setKeyPending] = useState(false);
  const [keyError, setKeyError] = useState<Error | null>(null);
  // Sent in this flow: the test line waits for the reply until the list shows it.
  const [testSent, setTestSent] = useState(false);
  // The owner asked to leave while setup is open: the flow lists what is still open first.
  const [confirmingLeave, setConfirmingLeave] = useState(false);
  // Guards creation against a second press while the first request runs.
  const connecting = useRef(false);
  const nameMissing = nameChecked && !name.trim();
  // The list shows the newest state; the `agents` hint refreshes it when the assistant connects.
  const listed = catalog.data?.agents.find((agent) => agent.id === created?.id);
  const live = listed?.kind === "external" ? listed : created;
  const setup = live && assistantSetup(live);
  const openItems = live && setup ? openSetupSummary(live, setup, testSent) : [];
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
        const saved = await create.mutateAsync({
          provider,
          name: name.trim(),
          label: label.trim() || undefined,
        });
        if (saved.kind !== "external") throw new Error("The assistant was not created.");
        assistant = saved;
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
    if (!live) return;
    if (setup?.complete) return onDone(live);
    openConversation();
  }

  function openConversation() {
    if (!live || pending) return;
    direct.mutate(
      { agentIds: [live.id] },
      { onSuccess: (conversation) => onDone(live, conversation.id) },
    );
  }

  /** Finishes later, after one confirmation that lists what is still open. */
  function leave() {
    if (!live) return onCancel();
    if (openItems.length && !confirmingLeave) return setConfirmingLeave(true);
    onDone(live);
  }

  let primaryLabel = "Next";
  if (step === 2 && !key && keyError) primaryLabel = "Try again";
  if (step === 3) primaryLabel = setup?.complete ? "Done" : "Open the conversation";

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
              maxLength={agentLimits.nameLength}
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
      {step === 2 && created && signsIn && !confirmingLeave && (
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
      {step === 2 && created && !signsIn && !confirmingLeave && (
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
      {step === 3 && live && setup && !confirmingLeave && (
        <>
          {mcpUrl ? (
            <SetupChecklist
              assistant={live}
              setup={setup}
              mcpUrl={mcpUrl}
              placement="flow"
              testSent={testSent}
              onTestSent={() => setTestSent(true)}
            />
          ) : (
            <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
              <Spinner aria-hidden="true" />
              Loading the server URL.
            </p>
          )}
          <FormMessage
            error={direct.error}
            errorDescription="We couldn't open the conversation. Try again."
          />
        </>
      )}
      {confirmingLeave && (
        <InlineNotice icon={TriangleAlert} tone="warning">
          <span className="grid gap-2">
            <span className="font-medium">Setup is not finished.</span>
            <ul className="grid list-disc gap-1 pl-5">
              {openItems.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
            <span className="text-muted-foreground">
              You can finish it later in the assistant’s settings.
            </span>
          </span>
        </InlineNotice>
      )}
    </FieldSet>
  );

  // Once the assistant exists, its provider and details change in its settings instead.
  const showBack = !confirmingLeave && (step === 1 || (step === 0 && !!onBack));
  const finished = step === steps.length - 1 && !!setup?.complete;
  const current = steps[step] ?? steps[0];
  let description: string = current.description;
  if (finished) description = "Your assistant is set up.";
  if (confirmingLeave) description = "Finish setup later?";
  let secondary: ReactNode = (
    <Button type="button" variant="outline" disabled={pending} onClick={onCancel}>
      Cancel
    </Button>
  );
  if (created)
    secondary = (
      <Button type="button" variant="outline" disabled={pending} onClick={leave}>
        Finish later
      </Button>
    );
  if (finished)
    secondary = (
      <Button type="button" variant="outline" disabled={pending} onClick={openConversation}>
        Open the conversation
      </Button>
    );
  let primary: ReactNode = (
    <PendingButton
      type="submit"
      form={formId}
      pending={pending}
      disabled={
        (step === 0 && !provider) ||
        (step === 2 && !signsIn && !key && !keyError) ||
        // The conversation opens once the assistant can read it.
        (step === 3 && !setup?.connected)
      }
    >
      {primaryLabel}
    </PendingButton>
  );
  if (confirmingLeave) {
    secondary = (
      <Button type="button" variant="outline" onClick={() => setConfirmingLeave(false)}>
        Keep setting up
      </Button>
    );
    primary = (
      <Button type="button" onClick={leave}>
        Finish later
      </Button>
    );
  }
  return {
    formProps: {
      id: formId,
      noValidate: true,
      onSubmit: (event) => {
        event.preventDefault();
        if (!confirmingLeave) advance();
      },
    },
    title: "Connect an assistant",
    description,
    // Once every line of the last step is done, that step is done too.
    stepList: (
      <StepList steps={steps.map((item) => item.label)} current={finished ? steps.length : step} />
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
    secondary,
    primary,
    pending,
    leave,
    assistant: live,
  };
}

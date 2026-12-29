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
import { useIssuedKey } from "../use-issued-key";
import { ConnectOrder, LoadingServerUrl } from "./connect-order";
import { ProviderChoice } from "./provider-choice";
import { StepList } from "@/components/agents/create/step-list";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { keepFocusOnPointerDown } from "@/components/feedback/dialogs/keep-focus";
import { InlineNotice } from "@/components/feedback/inline-notice";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { assistantSetup, openSetupSummary } from "@/lib/external-assistants/connection-steps";
import { providerLabel } from "@/lib/external-assistants/providers";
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

function useAssistantSetup(
  userId: string,
  created: ExternalAssistantConfiguration | undefined,
  testSent: boolean,
) {
  const { data } = useQuery(agentCatalogQueryOptions(userId));
  if (!created) return;
  // The `agents` hint refreshes the list when the assistant connects.
  const listed = data?.agents.find((agent) => agent.id === created.id);
  const assistant = listed?.kind === "external" ? listed : created;
  const setup = assistantSetup(assistant);
  return {
    assistant,
    setup,
    openItems: openSetupSummary(assistant, setup, testSent),
    // The server names its public URL: the app's own origin only proxies the API.
    mcpUrl: data?.serverUrl === undefined ? undefined : externalMcpUrl(data.serverUrl, created.id),
  };
}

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
  const [step, setStep] = useState<0 | 1 | 2 | 3>(0);
  const [provider, setProvider] = useState<ExternalProvider | undefined>(firstAvailable);
  const [name, setName] = useState("");
  const [label, setLabel] = useState("");
  const [nameChecked, setNameChecked] = useState(false);
  const [created, setCreated] = useState<ExternalAssistantConfiguration>();
  const issued = useIssuedKey(issueKey);
  // Sent in this flow: the test line waits for the reply until the list shows it.
  const [testSent, setTestSent] = useState(false);
  // The owner asked to leave while setup is open: the flow lists what is still open first.
  const [confirmingLeave, setConfirmingLeave] = useState(false);
  // Guards creation against a second press while the first request runs.
  const connecting = useRef(false);
  const trimmedName = name.trim();
  const nameMissing = nameChecked && !trimmedName;
  const live = useAssistantSetup(userId, created, testSent);
  // An assistant that signs in needs no key: its owner allows it from the assistant's app.
  const signsIn = !!provider && joinsByOAuth(provider);
  const pending = create.isPending || issued.pending || direct.isPending;
  const needsKey = step === 2 && !signsIn && !issued.key;
  const finished = step === 3 && !!live?.setup.complete;

  /** Creates the assistant and its key once. A retry only issues the missing key. */
  async function connect() {
    if (connecting.current || !provider) return;
    connecting.current = true;
    try {
      const assistant =
        created ??
        (await create.mutateAsync({
          provider,
          name: trimmedName,
          label: label.trim() || undefined,
        }));
      if (assistant.kind === "external") {
        if (!created) setCreated(assistant);
        setStep(2);
        if (!issued.key && !joinsByOAuth(assistant.provider)) await issued.issue(assistant.id);
      }
    } catch {
      // The create error shows under the details.
    }
    connecting.current = false;
  }

  function openConversation() {
    if (!live || pending) return;
    direct.mutate(
      { agentIds: [live.assistant.id] },
      { onSuccess: (conversation) => onDone(live.assistant, conversation.id) },
    );
  }

  function advance() {
    if (pending) return;
    if (step === 0) {
      if (!provider) return;
      if (!trimmedName) setName(providerLabel(provider));
      return setStep(1);
    }
    if (step === 1) {
      setNameChecked(true);
      if (!trimmedName) return;
      return void connect();
    }
    if (step === 2) {
      if (needsKey && created) return void issued.issue(created.id);
      return setStep(3);
    }
    if (!live) return;
    if (finished) return onDone(live.assistant);
    openConversation();
  }

  /** Finishes later, after one confirmation that lists what is still open. */
  function leave() {
    if (!live) return onCancel();
    if (live.openItems.length && !confirmingLeave) return setConfirmingLeave(true);
    onDone(live.assistant);
  }

  let primaryLabel = "Next";
  if (needsKey && issued.error) primaryLabel = "Try again";
  if (step === 3) primaryLabel = finished ? "Done" : "Open the conversation";

  const body = (
    <FieldSet disabled={pending}>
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
      {step === 2 && created && !confirmingLeave && (
        <ConnectOrder
          provider={created.provider}
          mcpUrl={live?.mcpUrl}
          signsIn={signsIn}
          issued={issued}
        />
      )}
      {step === 3 && live && !confirmingLeave && (
        <>
          {live.mcpUrl ? (
            <SetupChecklist
              assistant={live.assistant}
              setup={live.setup}
              mcpUrl={live.mcpUrl}
              testSent={testSent}
              onTestSent={() => setTestSent(true)}
            />
          ) : (
            <LoadingServerUrl />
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
              {live?.openItems.map((item) => (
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
  const back = step === 1 ? () => setStep(0) : step === 0 && onBack;
  let secondaryLabel = created ? "Finish later" : "Cancel";
  if (finished) secondaryLabel = "Open the conversation";
  let description: string = steps[step].description;
  if (finished) description = "Your assistant is set up.";
  if (confirmingLeave) description = "Finish setup later?";
  const secondary = confirmingLeave ? (
    <Button type="button" variant="outline" onClick={() => setConfirmingLeave(false)}>
      Keep setting up
    </Button>
  ) : (
    <Button
      type="button"
      variant="outline"
      disabled={pending}
      onClick={finished ? openConversation : leave}
    >
      {secondaryLabel}
    </Button>
  );
  const primary: ReactNode = confirmingLeave ? (
    <Button type="button" onClick={leave}>
      Finish later
    </Button>
  ) : (
    <PendingButton
      type="submit"
      form={formId}
      pending={pending}
      disabled={
        (step === 0 && !provider) ||
        (needsKey && !issued.error) ||
        // The conversation opens once the assistant can read it.
        (step === 3 && !live?.setup.connected)
      }
    >
      {primaryLabel}
    </PendingButton>
  );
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
    back: back && (
      <Button
        type="button"
        variant="ghost"
        disabled={pending}
        onPointerDown={keepFocusOnPointerDown}
        onClick={back}
      >
        <ArrowLeft aria-hidden="true" />
        Back
      </Button>
    ),
    secondary,
    primary,
    pending,
    leave,
    assistant: live?.assistant,
  };
}

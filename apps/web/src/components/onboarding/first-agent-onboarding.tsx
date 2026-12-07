import type { ExternalAssistantConfiguration } from "@substrate/contracts/external-assistants";

import { useRef, useState, type ReactNode } from "react";

import { FirstAgentChoice, type FirstAgentPath } from "./first-agent-choice";
import { useNewAgentWizard } from "@/components/agents/create/new-agent-wizard";
import { useHarnessReadiness } from "@/components/agents/runtime/use-harness-readiness";
import { ConnectAssistantFlow } from "@/components/external-assistants/connect/connect-assistant-flow";
import type { ConnectAssistantFlowParts } from "@/components/external-assistants/connect/use-connect-assistant-flow";
import { keepFocusOnPointerDown } from "@/components/feedback/dialogs/keep-focus";
import { useFocusAfterRender } from "@/components/feedback/dialogs/use-focus-after-render";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { harnessOptions } from "@/lib/agents/harness/harness-meta";
import { ArrowLeft, Bot } from "lucide-react";

const descriptions: Record<FirstAgentPath | "choose", string> = {
  choose: "An agent works for you in Substrate. Choose where it runs.",
  agent:
    "An agent works for you in Substrate. It answers your messages, helps in conversations you add it to, and runs routines on a schedule. Anything beyond a reply waits for your approval.",
  assistant:
    "Connect an assistant you already use. It works for you in Substrate with your access.",
};

function OnboardingHeader({ description }: { description: string }) {
  return (
    <div className="grid justify-items-start gap-5">
      <span className="grid size-11 place-items-center rounded-lg bg-muted text-foreground">
        <Bot aria-hidden="true" className="size-5" />
      </span>
      <PageHeader bordered={false} title="Set up your first agent" description={description} />
    </div>
  );
}

function BackButton({ disabled, onBack }: { disabled?: boolean; onBack: () => void }) {
  return (
    <Button
      type="button"
      variant="ghost"
      disabled={disabled}
      onPointerDown={keepFocusOnPointerDown}
      onClick={onBack}
    >
      <ArrowLeft />
      Back
    </Button>
  );
}

function ChooseStep({
  value,
  onValueChange,
  onContinue,
}: {
  value: FirstAgentPath | undefined;
  onValueChange: (path: FirstAgentPath) => void;
  onContinue: (path: FirstAgentPath) => void;
}) {
  const { readiness } = useHarnessReadiness();
  const [error, setError] = useState<string>();
  // Only a finished check says nothing is installed, so the note never flashes while it runs.
  const noHarness = harnessOptions.every((option) => readiness[option.value] === "install");
  return (
    <form
      noValidate
      className="mx-auto grid w-full max-w-2xl gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        if (value) onContinue(value);
        else setError("Choose where your agent runs.");
      }}
    >
      <OnboardingHeader description={descriptions.choose} />
      <FirstAgentChoice
        value={value}
        noHarness={noHarness}
        error={error}
        onValueChange={(path) => {
          setError(undefined);
          onValueChange(path);
        }}
      />
      <div className="flex items-center justify-end gap-2">
        <Button type="submit">Continue</Button>
      </div>
    </form>
  );
}

/** Path A: the new agent wizard, unchanged. Its first step goes back to the choice. */
function AgentStep({
  onCreated,
  onBack,
}: {
  onCreated: (id: string) => void | Promise<void>;
  onBack: () => void;
}) {
  const wizard = useNewAgentWizard(onCreated);
  return (
    <form {...wizard.formProps} className="mx-auto grid w-full max-w-2xl gap-6">
      <OnboardingHeader description={descriptions.agent} />
      {wizard.stepList}
      <p className="text-sm text-muted-foreground">{wizard.description}</p>
      <div className="grid min-w-0 gap-4">{wizard.fields}</div>
      <div className="flex items-center justify-between gap-2">
        <div>{wizard.back || <BackButton disabled={wizard.pending} onBack={onBack} />}</div>
        {wizard.submit}
      </div>
    </form>
  );
}

/**
 * Path B: the connect flow, laid out as the wizard is. Its first step goes back to the choice. It
 * has no Cancel, since the gate has no way out; once the assistant exists, Finish later ends it.
 */
function AssistantLayout(parts: ConnectAssistantFlowParts) {
  return (
    <form {...parts.formProps} className="mx-auto grid w-full max-w-2xl gap-6">
      <OnboardingHeader description={descriptions.assistant} />
      {parts.stepList}
      <p className="text-sm text-muted-foreground">{parts.description}</p>
      <div className="grid min-w-0 gap-4">{parts.body}</div>
      <div className="flex items-center justify-between gap-2">
        <div>{parts.back}</div>
        <div className="flex items-center gap-2">
          {parts.assistant && parts.secondary}
          {parts.primary}
        </div>
      </div>
    </form>
  );
}

/** The first control of a step: the chosen option, else the first one. */
function firstControl(root: HTMLElement | null) {
  return (
    root?.querySelector<HTMLElement>('[role="radio"][data-state="checked"]') ??
    root?.querySelector<HTMLElement>('[role="radio"], input, textarea, button')
  );
}

/**
 * The page a new member sees in a workspace where they have no agent yet. They choose an agent on
 * this desktop or an external assistant, as equals, and set it up. There is no way out: the
 * workspace opens once one exists. An assistant counts once it is created, even before it calls.
 */
export function FirstAgentOnboarding({
  onCreated,
  onAssistantDone,
}: {
  onCreated: (id: string) => void | Promise<void>;
  /** `conversationId` is set when the owner chose to open the assistant's conversation. */
  onAssistantDone: (
    assistant: ExternalAssistantConfiguration,
    conversationId?: string,
  ) => void | Promise<void>;
}) {
  const [path, setPath] = useState<FirstAgentPath>();
  const [choice, setChoice] = useState<FirstAgentPath>();
  const page = useRef<HTMLDivElement>(null);
  const focusAfterRender = useFocusAfterRender();
  // The step that had focus unmounts, so focus moves to the first control of the next one.
  const go = (next: FirstAgentPath | undefined) => {
    setPath(next);
    focusAfterRender(() => firstControl(page.current));
  };
  const back = () => go(undefined);
  let step: ReactNode = (
    <ChooseStep value={choice} onValueChange={setChoice} onContinue={(next) => go(next)} />
  );
  if (path === "agent") step = <AgentStep onCreated={onCreated} onBack={back} />;
  if (path === "assistant")
    step = (
      <ConnectAssistantFlow
        layout={AssistantLayout}
        onDone={onAssistantDone}
        onCancel={back}
        onBack={back}
      />
    );
  return (
    <div ref={page} className="flex min-h-0 flex-1 flex-col overflow-y-auto p-6">
      {step}
    </div>
  );
}

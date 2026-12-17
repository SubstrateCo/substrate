import type { ExternalAssistantConfiguration } from "@substrate/contracts/external-assistants";

import { useId, useState, type ComponentProps, type ReactNode } from "react";

import { useNewAgentWizard } from "./create/new-agent-wizard";
import { useConnectAssistantFlow } from "@/components/external-assistants/connect/use-connect-assistant-flow";
import { keepFocusOnPointerDown } from "@/components/feedback/dialogs/keep-focus";
import { modalDialogProps } from "@/components/feedback/dialogs/modal-dialog";
import { useFocusReturn } from "@/components/feedback/dialogs/use-focus-return";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldContent, FieldDescription, FieldLabel } from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { ArrowLeft, Laptop, Plug, type LucideIcon } from "lucide-react";
import { toast } from "sonner";

type AgentKind = "local" | "assistant";

const kinds: { value: AgentKind; icon: LucideIcon; title: string; description: string }[] = [
  {
    value: "local",
    icon: Laptop,
    title: "On a desktop",
    description: "Runs with OpenCode, Claude Code or Codex.",
  },
  {
    value: "assistant",
    icon: Plug,
    title: "An assistant you already use",
    description: "Connect Muse, Grok or ChatGPT.",
  },
];

/** Two equal choices: an agent a desktop runs, or an assistant hosted elsewhere. */
function KindChoice({
  value,
  onValueChange,
}: {
  value: AgentKind;
  onValueChange: (kind: AgentKind) => void;
}) {
  const id = useId();
  return (
    <RadioGroup
      aria-label="Kind of agent"
      value={value}
      onValueChange={(next) => {
        const kind = kinds.find((candidate) => candidate.value === next);
        if (kind) onValueChange(kind.value);
      }}
    >
      {kinds.map((kind) => (
        <FieldLabel key={kind.value} htmlFor={`${id}-${kind.value}`}>
          <Field orientation="horizontal">
            <kind.icon aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
            <FieldContent>
              <span className="font-medium">{kind.title}</span>
              <FieldDescription>{kind.description}</FieldDescription>
            </FieldContent>
            <RadioGroupItem id={`${id}-${kind.value}`} value={kind.value} />
          </Field>
        </FieldLabel>
      ))}
    </RadioGroup>
  );
}

type Screen = {
  title: string;
  description: string;
  stepList?: ReactNode;
  formProps: ComponentProps<"form">;
  body: ReactNode;
  back: ReactNode;
  actions: ReactNode;
  pending: boolean;
};

/**
 * Creates an agent. It first asks which kind: an agent a desktop runs, made in three steps
 * (harness, model, details), or an assistant hosted elsewhere, connected in four. One dialog stays
 * open across the screens.
 */
export function NewAgentDialog({
  onClose,
  onCreated,
  onAssistantDone,
}: {
  onClose: () => void;
  onCreated: (id: string) => void;
  /** An assistant exists. `conversationId` is set when the owner chose to open its conversation. */
  onAssistantDone: (assistant: ExternalAssistantConfiguration, conversationId?: string) => void;
}) {
  const choiceId = useId();
  const createFocus = useFocusReturn();
  const [kind, setKind] = useState<AgentKind>("local");
  const [screen, setScreen] = useState<AgentKind | "choice">("choice");
  const toChoice = () => setScreen("choice");
  const wizard = useNewAgentWizard((id) => {
    toast.success("Agent created.");
    onCreated(id);
  });
  const flow = useConnectAssistantFlow({
    onDone: onAssistantDone,
    onCancel: onClose,
    onBack: toChoice,
  });
  const backToChoice = (
    <Button type="button" variant="ghost" onPointerDown={keepFocusOnPointerDown} onClick={toChoice}>
      <ArrowLeft aria-hidden="true" />
      Back
    </Button>
  );
  const cancel = (pending: boolean) => (
    <div className="grid shrink-0 grid-cols-1 max-md:group-has-[textarea:focus]/dialog-prompt:hidden">
      <Button
        type="button"
        variant="outline"
        disabled={pending}
        onPointerDown={keepFocusOnPointerDown}
        onClick={onClose}
      >
        Cancel
      </Button>
    </div>
  );
  let current: Screen = {
    title: "New agent",
    description: "Choose how your agent works. Both work for you in this workspace.",
    formProps: {
      id: choiceId,
      noValidate: true,
      onSubmit: (event) => {
        event.preventDefault();
        setScreen(kind);
      },
    },
    body: <KindChoice value={kind} onValueChange={setKind} />,
    back: null,
    actions: (
      <>
        {cancel(false)}
        <Button type="submit">Next</Button>
      </>
    ),
    pending: false,
  };
  if (screen === "local")
    current = {
      title: "New agent",
      description: wizard.description,
      stepList: wizard.stepList,
      formProps: wizard.formProps,
      body: wizard.fields,
      back: wizard.back || backToChoice,
      actions: (
        <>
          {cancel(wizard.pending)}
          {wizard.submit}
        </>
      ),
      pending: wizard.pending,
    };
  if (screen === "assistant")
    current = {
      title: flow.title,
      description: flow.description,
      stepList: flow.stepList,
      formProps: flow.formProps,
      body: flow.body,
      back: flow.back,
      actions: (
        <>
          {flow.secondary}
          {flow.primary}
        </>
      ),
      pending: flow.pending,
    };
  // Once the assistant exists, closing the dialog finishes later with it, after the flow lists
  // what is still open.
  const close = () => {
    if (screen === "assistant" && flow.assistant) flow.leave();
    else onClose();
  };
  const modal = modalDialogProps({
    pending: current.pending,
    onClose: close,
    onRestoreFocus: createFocus.restore,
  });
  return (
    <Dialog {...modal.root}>
      <DialogContent size="lg" layout="prompt" {...modal.content}>
        <DialogHeader>
          <div className="flex items-center justify-between gap-2">
            <DialogTitle>
              <span className="max-md:group-has-[textarea:focus]/dialog-prompt:hidden">
                {current.title}
              </span>
              <span className="hidden max-md:group-has-[textarea:focus]/dialog-prompt:inline">
                Agent prompt
              </span>
            </DialogTitle>
            <div className="mr-11 hidden shrink-0 max-md:group-has-[textarea:focus]/dialog-prompt:flex">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onPointerDown={keepFocusOnPointerDown}
                onClick={() => {
                  if (document.activeElement instanceof HTMLTextAreaElement) {
                    document.activeElement.blur();
                  }
                }}
              >
                Done
              </Button>
            </div>
          </div>
        </DialogHeader>
        <form {...current.formProps}>
          <DialogBody>
            <div className="max-md:group-has-[textarea:focus]/dialog-prompt:sr-only">
              <DialogDescription>{current.description}</DialogDescription>
            </div>
            {current.stepList && (
              <div className="max-md:group-has-[textarea:focus]/dialog-prompt:hidden">
                {current.stepList}
              </div>
            )}
            {current.body}
          </DialogBody>
          <DialogFooter>
            <section className="flex w-full items-center justify-between gap-2">
              {current.back && (
                <div className="max-sm:[@media(max-height:500px)]:grid max-sm:[@media(max-height:500px)]:grid-cols-2">
                  {current.back}
                </div>
              )}
              <div className="ml-auto flex gap-2 max-sm:[@media(max-height:500px)]:grid max-sm:[@media(max-height:500px)]:grid-cols-2">
                {current.actions}
              </div>
            </section>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

import type { AgentRequestPayload, AgentRequestResponse } from "@substrate/contracts/agent-work";

import { useContext, useId, useRef, useState, type KeyboardEvent } from "react";

import { DecisionActions } from "../attention/decision-actions";
import { DecisionActionTarget } from "../attention/decision-actions-context";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { useFocusAfterRender } from "@/components/feedback/dialogs/use-focus-after-render";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldContent, FieldLabel } from "@/components/ui/field";
import { Heading } from "@/components/ui/heading";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  questionAnswer,
  questionReady,
  questionsResponse,
  setQuestionCustom,
  toggleQuestionOption,
  type QuestionDraft,
} from "@/lib/agent-work/requests/questions";

type Questions = Extract<AgentRequestPayload, { type: "questions" }>;
type Question = Questions["questions"][number];

function typingTarget(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
  );
}

function shortcutOption(event: KeyboardEvent<HTMLDivElement>, question: Question) {
  const modified = [event.altKey, event.ctrlKey, event.metaKey, event.shiftKey].some(Boolean);
  if (modified) return undefined;
  if (typingTarget(event.target)) return undefined;
  const index = Number(event.key) - 1;
  return Number.isInteger(index) && index >= 0 ? question.options[index] : undefined;
}

function nextButtonLabel(last: boolean, skipping: boolean) {
  if (skipping) return last ? "Skip and submit" : "Skip";
  return last ? "Submit" : "Next";
}

export function QuestionsRequest({
  payload,
  pending,
  onSubmit,
}: {
  payload: Questions;
  pending: boolean;
  onSubmit: (response: Extract<AgentRequestResponse, { type: "questions" }>) => void;
}) {
  const [step, setStep] = useState(0);
  const [drafts, setDrafts] = useState<Partial<Record<string, QuestionDraft>>>({});
  const id = useId();
  const promptRef = useRef<HTMLElement>(null);
  const actionTarget = useContext(DecisionActionTarget);
  const focusAfterRender = useFocusAfterRender();
  const question = payload.questions[step]!;
  const last = step === payload.questions.length - 1;
  const draft = drafts[question.id];
  const answered = questionAnswer(draft).length > 0;
  const ready = questionReady(question, draft);
  const skipping = !answered && question.optional === true;
  const goTo = (next: number) => {
    setStep(next);
    focusAfterRender(() => promptRef.current);
  };
  const update = (draft: QuestionDraft) =>
    setDrafts((previous) => ({ ...previous, [question.id]: draft }));
  const next = () => {
    if (!ready || pending) return;
    if (last) onSubmit(questionsResponse(payload.questions, drafts));
    else goTo(step + 1);
  };
  const choose = (label: string) => {
    if (pending) return;
    update(toggleQuestionOption(draft, label, question.multiSelect));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const option = shortcutOption(event, question);
    if (!option) return;
    event.preventDefault();
    choose(option.label);
  };
  const count = payload.questions.length;
  const shortcuts = Math.min(question.options.length, 9);
  const selected = new Set(draft?.selected);
  const options = question.options.map((option, index) => {
    const optionId = `${id}-${step}-${index}`;
    return (
      <FieldLabel key={option.label} htmlFor={optionId}>
        <Field orientation="horizontal" className="[@media(pointer:coarse)]:min-h-11">
          {question.multiSelect ? (
            <Checkbox
              id={optionId}
              checked={selected.has(option.label)}
              disabled={pending}
              onCheckedChange={() => choose(option.label)}
            />
          ) : (
            <RadioGroupItem id={optionId} value={option.label} />
          )}
          <FieldContent>
            <span className="wrap-anywhere">{option.label}</span>
            {option.description && (
              <span className="text-xs font-normal wrap-anywhere text-muted-foreground">
                {option.description}
              </span>
            )}
          </FieldContent>
          {index < shortcuts && (
            <span
              aria-hidden="true"
              className="mt-px opacity-0 transition-opacity duration-150 group-focus-within/question:opacity-100 motion-reduce:transition-none max-md:hidden"
            >
              <Kbd>{index + 1}</Kbd>
            </span>
          )}
        </Field>
      </FieldLabel>
    );
  });
  const promptProps = {
    ref: (element: HTMLElement | null) => {
      promptRef.current = element;
    },
    id: `${id}-question`,
    tabIndex: -1,
    className:
      "rounded-sm wrap-anywhere outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
  };
  return (
    <div className="group/question grid min-w-0 grid-cols-1 gap-3" onKeyDown={onKeyDown}>
      <div className="grid min-w-0 grid-cols-1 gap-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          {(question.header || question.optional) && (
            <span className="min-w-0 text-xs wrap-anywhere text-muted-foreground">
              {question.header && <span className="font-medium">{question.header}</span>}
              {question.header && question.optional && " · "}
              {question.optional && "Optional"}
            </span>
          )}
          {count > 1 && (
            <span className="ml-auto text-xs text-muted-foreground tabular-nums">
              Question {step + 1} of {count}
            </span>
          )}
        </div>
        <div {...promptProps}>
          {actionTarget ? (
            <Heading level={3} variant="record">
              {question.question}
            </Heading>
          ) : (
            <p>{question.question}</p>
          )}
        </div>
      </div>
      {question.multiSelect ? (
        <div
          role="group"
          aria-labelledby={`${id}-question`}
          className="grid min-w-0 grid-cols-1 gap-2"
        >
          {options}
        </div>
      ) : (
        <div className="min-w-0">
          <RadioGroup
            aria-labelledby={`${id}-question`}
            value={draft?.selected[0] ?? ""}
            disabled={pending}
            onValueChange={choose}
          >
            <div className="grid min-w-0 grid-cols-1 gap-2">{options}</div>
          </RadioGroup>
        </div>
      )}
      {question.allowCustom && (
        <Input
          aria-label="Your own answer"
          placeholder="Or type your own answer"
          value={draft?.custom ?? ""}
          disabled={pending}
          onChange={(event) =>
            update(setQuestionCustom(draft, event.target.value, question.multiSelect))
          }
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              next();
            }
          }}
        />
      )}
      <DecisionActions>
        <div className="flex flex-wrap items-center gap-2">
          {step > 0 && (
            <Button
              type="button"
              size="sm"
              touchTarget="coarse"
              variant="ghost"
              disabled={pending}
              onClick={() => goTo(step - 1)}
            >
              Back
            </Button>
          )}
          <PendingButton
            type="button"
            size="sm"
            touchTarget="coarse"
            variant={skipping ? "outline" : "default"}
            disabled={!ready}
            pending={pending}
            onClick={next}
          >
            {nextButtonLabel(last, skipping)}
          </PendingButton>
          {shortcuts > 1 && (
            <span
              aria-hidden="true"
              className="ml-auto hidden text-xs text-muted-foreground opacity-0 transition-opacity duration-150 group-focus-within/question:opacity-100 motion-reduce:transition-none sm:inline"
            >
              Press 1–{shortcuts} to choose
            </span>
          )}
        </div>
      </DecisionActions>
    </div>
  );
}

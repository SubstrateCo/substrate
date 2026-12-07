import type { AgentRequestPayload, AgentRequestResponse } from "@substrate/contracts/agent-work";
import {
  questionAnswer,
  questionReady,
  questionsResponse,
  setQuestionCustom,
  toggleQuestionOption,
  type QuestionDraft,
} from "@substrate/contracts/agent-work/presentation/requests/questions";

import { useState } from "react";
import { View } from "react-native";

import { Button } from "@/components/ui/button";
import { haptic } from "@/components/ui/haptics";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { Check, Circle, CircleDot } from "lucide-react-native";

type Questions = Extract<AgentRequestPayload, { type: "questions" }>;
type Question = Questions["questions"][number];

function nextButtonLabel(last: boolean, skipping: boolean) {
  if (skipping) return last ? "Skip and submit" : "Skip";
  return last ? "Submit" : "Next";
}

function OptionRow({
  option,
  multiSelect,
  selected,
  disabled,
  onPress,
}: {
  option: Question["options"][number];
  multiSelect: boolean;
  selected: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  let mark = (
    <Icon
      as={selected ? CircleDot : Circle}
      className={cn("size-4", selected ? "text-primary" : "text-muted-foreground")}
    />
  );
  if (multiSelect)
    mark = (
      <View
        className={cn(
          "size-4 items-center justify-center rounded-[4px] border",
          selected ? "border-primary bg-primary" : "border-control-border",
        )}
      >
        {selected ? <Icon as={Check} className="size-3 text-primary-foreground" /> : null}
      </View>
    );
  return (
    <Pressable
      role={multiSelect ? "checkbox" : "radio"}
      accessibilityState={{ checked: selected, disabled }}
      accessibilityLabel={option.label}
      accessibilityHint={option.description ?? undefined}
      disabled={disabled}
      pressScale={false}
      onPress={onPress}
      className="min-h-11 flex-row items-start gap-3 rounded-md border border-border px-3 py-2.5 active:bg-row-hover"
    >
      <View className="mt-0.5">{mark}</View>
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="text-sm font-medium">{option.label}</Text>
        {option.description ? (
          <Text className="text-xs text-muted-foreground">{option.description}</Text>
        ) : null}
      </View>
    </Pressable>
  );
}

/** One question at a time, with Back and Next, then Submit; optional questions can be skipped. */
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
  const question = payload.questions[step]!;
  const last = step === payload.questions.length - 1;
  const draft = drafts[question.id];
  const answered = questionAnswer(draft).length > 0;
  const ready = questionReady(question, draft);
  const skipping = !answered && question.optional === true;
  const update = (next: QuestionDraft) =>
    setDrafts((previous) => ({ ...previous, [question.id]: next }));
  const next = () => {
    if (!ready || pending) return;
    if (last) onSubmit(questionsResponse(payload.questions, drafts));
    else setStep(step + 1);
  };
  const count = payload.questions.length;
  const selected = new Set(draft?.selected ?? []);
  return (
    <View className="gap-3">
      <View className="gap-1">
        <View className="flex-row flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          {question.header || question.optional ? (
            <Text className="shrink text-xs text-muted-foreground">
              {question.header ? (
                <Text className="text-xs font-medium text-muted-foreground">{question.header}</Text>
              ) : null}
              {question.header && question.optional ? " · " : null}
              {question.optional ? "Optional" : null}
            </Text>
          ) : null}
          {count > 1 ? (
            <Text className="ml-auto text-xs text-muted-foreground">
              Question {step + 1} of {count}
            </Text>
          ) : null}
        </View>
        <Text className="text-sm" accessibilityRole="header">
          {question.question}
        </Text>
      </View>
      <View role={question.multiSelect ? "list" : "radiogroup"} className="gap-2">
        {question.options.map((option) => (
          <OptionRow
            key={option.label}
            option={option}
            multiSelect={question.multiSelect}
            selected={selected.has(option.label)}
            disabled={pending}
            onPress={() => {
              haptic("selection");
              update(toggleQuestionOption(draft, option.label, question.multiSelect));
            }}
          />
        ))}
      </View>
      {question.allowCustom ? (
        <Input
          accessibilityLabel="Your own answer"
          placeholder="Or type your own answer"
          value={draft?.custom ?? ""}
          editable={!pending}
          returnKeyType={last ? "send" : "next"}
          onSubmitEditing={next}
          onChangeText={(text) => update(setQuestionCustom(draft, text, question.multiSelect))}
        />
      ) : null}
      <View className="flex-row flex-wrap items-center gap-2">
        {step > 0 ? (
          <Button size="sm" variant="ghost" disabled={pending} onPress={() => setStep(step - 1)}>
            <Text>Back</Text>
          </Button>
        ) : null}
        <Button
          size="sm"
          variant={skipping ? "outline" : "default"}
          disabled={!ready || pending}
          onPress={next}
        >
          <Text>{pending ? "Sending…" : nextButtonLabel(last, skipping)}</Text>
        </Button>
      </View>
    </View>
  );
}

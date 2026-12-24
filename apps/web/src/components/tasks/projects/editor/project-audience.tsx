import type { ProjectAudience } from "@substrate/contracts/tasks/project-access";

import { useId } from "react";

import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";

const choices = [
  {
    value: "private",
    label: "Private",
    description: "Only you and people you share with have access.",
  },
  {
    value: "workspace_view",
    label: "Workspace can view",
    description: "All current and future members can see the project, tasks, and discussions.",
  },
  {
    value: "workspace_edit",
    label: "Workspace can edit",
    description:
      "All current and future members can edit the project, join discussions, and delete tasks.",
  },
] as const;

export function ProjectAudienceField({
  value,
  onChange,
}: {
  value: ProjectAudience;
  onChange: (next: ProjectAudience) => void;
}) {
  const id = useId();
  return (
    <FieldSet>
      <FieldLegend id={id}>Project access</FieldLegend>
      <RadioGroup
        aria-labelledby={id}
        value={value}
        onValueChange={(next) => {
          const choice = choices.find((item) => item.value === next);
          if (choice) onChange(choice.value);
        }}
      >
        {choices.map((choice) => (
          <FieldLabel key={choice.value} htmlFor={`${id}-${choice.value}`}>
            <Field orientation="horizontal">
              <RadioGroupItem id={`${id}-${choice.value}`} value={choice.value} />
              <FieldContent>
                <span className="font-medium">{choice.label}</span>
                <FieldDescription>{choice.description}</FieldDescription>
              </FieldContent>
            </Field>
          </FieldLabel>
        ))}
      </RadioGroup>
    </FieldSet>
  );
}

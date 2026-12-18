import type { ComponentProps, ReactNode } from "react";

import { LabeledField } from "@/components/forms/labeled-field";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { ActorSelect } from "@/components/people/actor-select";
import { Button } from "@/components/ui/button";
import { actorIdentity } from "@/lib/actors/identity";

export function ActorSelectField({
  label,
  placeholder,
  children,
  ...select
}: Omit<ComponentProps<typeof ActorSelect>, "trigger" | "children"> & {
  label: string;
  placeholder: string;
  children?: ReactNode;
}) {
  const chosen = select.actors.find((actor) => actor.entityId === select.value);
  return (
    <LabeledField
      label={label}
      renderControl={({ id }) => (
        <ActorSelect
          {...select}
          trigger={<Button id={id} type="button" variant="field" role="combobox" />}
        >
          {chosen && <ActorAvatar actor={actorIdentity(chosen)} size="xs" />}
          <span className="min-w-0 flex-1 truncate text-left">{chosen?.name ?? placeholder}</span>
        </ActorSelect>
      )}
    >
      {children}
    </LabeledField>
  );
}

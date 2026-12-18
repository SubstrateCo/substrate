import { useId, type ComponentProps, type ReactNode } from "react";

import { ActorAvatar } from "@/components/people/actor-avatar";
import { ActorSelect } from "@/components/people/actor-select";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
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
  const id = useId();
  const chosen = select.actors.find((actor) => actor.entityId === select.value);
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <ActorSelect
        {...select}
        trigger={<Button id={id} type="button" variant="field" role="combobox" />}
      >
        {chosen && <ActorAvatar actor={actorIdentity(chosen)} size="xs" />}
        <span className="min-w-0 flex-1 truncate text-left">{chosen?.name ?? placeholder}</span>
      </ActorSelect>
      {children}
    </Field>
  );
}

import type { FilterEditorProps } from "../types";
import { DateEditor } from "./date-editor";
import { NumberEditor } from "./number-editor";
import { OptionEditor } from "./option-editor";
import { TextEditor } from "./text-editor";

export function FieldEditor({ field, ...props }: FilterEditorProps) {
  if (field.kind === "text") return <TextEditor field={field} {...props} />;
  if (field.kind === "number") return <NumberEditor field={field} {...props} />;
  if (field.kind === "date") return <DateEditor field={field} {...props} />;
  return <OptionEditor field={field} {...props} />;
}

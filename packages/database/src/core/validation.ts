import { ValidationError } from "../errors";
import type { z } from "zod";

export function parseInput<T extends z.ZodType>(schema: T, input: z.input<T>): z.output<T> {
  const result = schema.safeParse(input);
  if (!result.success)
    throw new ValidationError(result.error.issues.map((issue) => issue.message).join(" "));
  return result.data;
}

export function requiredText(value: string, maximum: number) {
  if (!value.trim() || value.trim().length > maximum)
    throw new ValidationError(`Enter text between 1 and ${maximum} characters.`);
  return value.trim();
}

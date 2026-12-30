import type { z } from "zod";

/** Keep `own` local to the schema transform. Transfer its parsed copy to one writer. */
export function inputOwnership<T>(schema: z.ZodType<T>) {
  class OwnedInput {
    #input: T | undefined;

    static own(this: void, input: T) {
      const value = new OwnedInput();
      value.#input = input;
      return value;
    }

    static read(this: void, value: OwnedInput | T) {
      if (value instanceof OwnedInput && #input in value) {
        const input = value.#input;
        value.#input = undefined;
        return input;
      }
      return schema.safeParse(value).data;
    }
  }

  return { own: OwnedInput.own, read: OwnedInput.read };
}

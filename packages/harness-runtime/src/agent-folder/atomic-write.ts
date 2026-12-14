import { nativeCall } from "../native.ts";
import { Effect } from "effect";
import { rename, unlink, writeFile } from "node:fs/promises";

export const writeAtomic = Effect.fnUntraced(function* (target: string, text: string) {
  const temporary = `${target}.${crypto.randomUUID()}.tmp`;
  yield* nativeCall(() => writeFile(temporary, text, { mode: 0o600 })).pipe(
    Effect.andThen(nativeCall(() => rename(temporary, target))),
    Effect.ensuring(nativeCall(() => unlink(temporary)).pipe(Effect.ignore)),
    Effect.uninterruptible,
  );
});

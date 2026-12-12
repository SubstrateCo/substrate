import {
  mcpOutputOffloadBytes,
  type JsonObject,
  type OffloadedOutput,
} from "@substrate/contracts/harness-runtime";

import type { HarnessError } from "../errors.ts";
import { runtimeLimits } from "../limits.ts";
import { nativeCall, type NativeLifecycleError } from "../native.ts";
import { safeId, managedPath } from "../paths.ts";
import { Effect } from "effect";
import { writeFile } from "node:fs/promises";
import { z } from "zod";

const { previewCharacters } = runtimeLimits.files;
const listPage = z.looseObject({ items: z.array(z.unknown()).optional() });

function pagingNotes(
  page: z.output<typeof listPage>,
  label: string,
  pagingFields: readonly string[],
) {
  const count = page.items ? `${page.items.length} items, ` : "";
  return pagingFields.flatMap((field) =>
    field in page ? [`${label}${count}${field}: ${JSON.stringify(page[field] ?? null)}`] : [],
  );
}

function resultPaging(data: JsonObject, pagingFields: readonly string[]) {
  const parts: [string, unknown][] = [["", data], ...Object.entries(data)];
  const pages = parts.flatMap(([key, value]) => {
    const page = listPage.safeParse(value);
    return page.success ? pagingNotes(page.data, key ? `${key}: ` : "", pagingFields) : [];
  });
  return pages.length
    ? ` Paging: ${pages.join("; ")}. A non-null cursor means more pages follow.`
    : "";
}

export const offloadOutput = Effect.fnUntraced(function* (
  folder: string,
  turnId: string,
  tool: string,
  sequence: number,
  data: JsonObject,
  pagingFields: readonly string[],
): Effect.fn.Return<OffloadedOutput | undefined, HarnessError | NativeLifecycleError> {
  const text = JSON.stringify(data);
  const bytes = Buffer.byteLength(text);
  if (bytes <= mcpOutputOffloadBytes) return undefined;
  if (!Number.isSafeInteger(sequence) || sequence < 1) throw new RangeError("Invalid sequence.");
  const path = `.substrate/outputs/${safeId(turnId)}/${safeId(tool)}-${sequence}.json`;
  const target = yield* managedPath(folder, path, false, true);
  yield* nativeCall(() => writeFile(target, text, { mode: 0o600 }));
  return {
    summary: `${tool} returned ${bytes} bytes.${resultPaging(data, pagingFields)} The full JSON result is in ${path}; read that file for details. It starts with: ${text.slice(0, previewCharacters)}`,
    truncated: true,
    path,
    bytes,
  };
});

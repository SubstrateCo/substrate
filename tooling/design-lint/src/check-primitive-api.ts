import {
  comparePrimitiveApi,
  inventoryPrimitiveApi,
  manifestPath,
  primitiveRoots,
  readPrimitiveManifest,
  type PrimitiveSource,
} from "./primitive-api.ts";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

try {
  if (process.argv.length > 2)
    throw new Error("Usage: node tooling/design-lint/src/check-primitive-api.ts");
  const sources: PrimitiveSource[] = [];
  function collect(directory: string) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name).split("\\").join("/");
      if (entry.isDirectory()) collect(path);
      else if (path.endsWith(".ts") || path.endsWith(".tsx"))
        sources.push({ path, text: readFileSync(path, "utf8") });
    }
  }
  for (const root of primitiveRoots) collect(root);
  const approved = readPrimitiveManifest(readFileSync(manifestPath, "utf8"));
  const errors = comparePrimitiveApi(inventoryPrimitiveApi(sources), approved);
  if (errors.length) throw new Error(errors.join("\n"));
  console.log(`Primitive API check passed (${approved.length} entries).`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}

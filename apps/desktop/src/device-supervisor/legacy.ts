import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

/** Read without creating an ID: a fresh installation must never enter the migration flow. */
export async function readLegacyInstallation(directory: string) {
  try {
    const parsed = z
      .uuid()
      .safeParse((await readFile(join(directory, "installation-id"), "utf8")).trim());
    return parsed.success ? parsed.data : null;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw error;
  }
}

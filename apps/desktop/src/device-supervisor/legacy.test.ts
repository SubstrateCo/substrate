import { legacyAccountDirectory, readLegacyInstallation, runLegacyImport } from "./legacy.ts";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("only the verified account's legacy profile is selected", async () => {
  const directory = await mkdtemp(join(tmpdir(), "substrate-legacy-"));
  try {
    const account = join(directory, "accounts", "alice");
    await mkdir(account, { recursive: true });
    expect(await legacyAccountDirectory(directory, "bob")).toBeUndefined();
    expect(await legacyAccountDirectory(directory, "alice")).toBe(account);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("migration sends decrypted values only to the paired child over stdin", async () => {
  const script = `
    console.log("slow operation warning");
    console.log(JSON.stringify({decrypt: "YWJj"}));
    for await (const line of console) {
      if (JSON.parse(line).plaintext !== "one\\ntwo") process.exit(1);
      console.log(JSON.stringify({installationId: "done"}));
      console.log("finished");
      break;
    }
  `;
  const result = await runLegacyImport(process.execPath, ["-e", script], (bytes) => {
    expect(bytes.toString()).toBe("abc");
    return "one\ntwo";
  });
  expect(result).toBe('{"installationId":"done"}');
});

test("a locked keyring stops the import without disclosing the keyring error", async () => {
  await rejects(
    runLegacyImport(
      process.execPath,
      ["-e", `console.log('{"decrypt":"YWJj"}');setInterval(()=>{},1000)`],
      () => {
        throw new Error("sensitive keyring detail");
      },
    ),
    { message: "Could not migrate this account's local device data." },
  );
});

test("malformed legacy installation IDs do not block a fresh device", async () => {
  const directory = await mkdtemp(join(tmpdir(), "substrate-legacy-"));
  try {
    expect(await readLegacyInstallation(directory)).toBeNull();
    await writeFile(join(directory, "installation-id"), "invalid legacy id");
    expect(await readLegacyInstallation(directory)).toBeNull();
    const id = crypto.randomUUID();
    await writeFile(join(directory, "installation-id"), id);
    expect(await readLegacyInstallation(directory)).toBe(id);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

import type { SecretCipher } from "../vault/cipher.ts";
import { atomicWrite, privateDirectory } from "./files.ts";
import { accountKey, type PairedState } from "./state.ts";
import { Database } from "bun:sqlite";
import { constants, createWriteStream, type Stats } from "node:fs";
import { lstat, mkdir, open, readdir, readFile, rename, rm } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, parse, relative, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";

const markerName = ".legacy-import.json";
type DecryptLegacy = (ciphertext: string) => Promise<string>;

async function optionalStat(path: string) {
  return lstat(path).catch((error) => {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  });
}

/** Refuse junctions and symlinks in ancestors too, not just inside the copied tree. */
async function checkedAncestors(path: string) {
  const root = parse(path).root;
  let current = root;
  for (const part of relative(root, path).split(sep).filter(Boolean)) {
    current = join(current, part);
    const stat = await optionalStat(current);
    if (stat && (!stat.isDirectory() || stat.isSymbolicLink()))
      throw new Error("Unsafe account directory.");
  }
}

function fingerprint(stat: Stats) {
  return [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(":");
}

async function inventory(root: string, entries = new Map<string, string>(), path = root) {
  const stat = await lstat(path);
  if (stat.isSymbolicLink() || (!stat.isDirectory() && !stat.isFile()))
    throw new Error("Unsafe legacy account entry.");
  if (stat.isFile() && stat.nlink !== 1) throw new Error("Linked legacy account file.");
  entries.set(relative(root, path), fingerprint(stat));
  if (stat.isDirectory())
    for (const name of await readdir(path)) await inventory(root, entries, join(path, name));
  return entries;
}

async function copyTree(source: string, destination: string) {
  const stat = await lstat(source);
  if (stat.isSymbolicLink()) throw new Error("Unsafe legacy account entry.");
  if (stat.isDirectory()) {
    await mkdir(destination, { mode: 0o700 });
    for (const name of await readdir(source))
      await copyTree(join(source, name), join(destination, name));
  } else {
    if (!stat.isFile() || stat.nlink !== 1) throw new Error("Unsafe legacy account file.");
    const file = await open(source, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      if (fingerprint(await file.stat()) !== fingerprint(stat))
        throw new Error("Legacy account changed during import.");
      await pipeline(
        file.createReadStream({ autoClose: false }),
        createWriteStream(destination, { flags: "wx", mode: 0o600 | (stat.mode & 0o100) }),
      );
      const copied = await open(destination, "r+");
      try {
        await copied.sync();
      } finally {
        await copied.close();
      }
    } finally {
      await file.close();
    }
  }
}

async function importDatabase(stage: string, cipher: SecretCipher, decrypt: DecryptLegacy) {
  const legacy = join(stage, ".substrate", "agent-work.sqlite");
  if (!(await optionalStat(legacy))) return;
  // The copied WAL is authoritative. Rebuild its shared-memory index, never use the live one.
  await rm(`${legacy}-shm`, { force: true });
  const db = new Database(legacy, { strict: true });
  try {
    const check = db.query<{ quick_check: string }, []>("PRAGMA quick_check").all();
    if (check.some((row) => row.quick_check !== "ok"))
      throw new Error("Legacy database is damaged.");
    db.run("BEGIN IMMEDIATE");
    const hasSecrets = db
      .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'mcp_secrets'")
      .get();
    if (hasSecrets) {
      const secrets = db
        .query<
          { organization_id: string; connection_id: string; name: string; ciphertext: string },
          []
        >("SELECT organization_id, connection_id, name, ciphertext FROM mcp_secrets")
        .all();
      const update = db.query(
        "UPDATE mcp_secrets SET ciphertext = ? WHERE organization_id = ? AND connection_id = ? AND name = ?",
      );
      for (const row of secrets)
        update.run(
          cipher.encrypt(await decrypt(row.ciphertext)),
          row.organization_id,
          row.connection_id,
          row.name,
        );
    }
    db.run("COMMIT");
    // Consolidate all recovered history and re-sealed secrets before moving the database.
    const checkpoint = db.query<{ busy: number }, []>("PRAGMA wal_checkpoint(TRUNCATE)").get();
    if (checkpoint?.busy) throw new Error("Legacy database checkpoint failed.");
  } finally {
    db.close();
  }
  await rename(legacy, join(stage, "agent-work.sqlite"));
  for (const suffix of ["-wal", "-shm", "-journal"])
    await rm(`${legacy}${suffix}`, { force: true });
}

/** The caller holds the daemon directory lock. Publish the complete account in one rename. */
export async function importLegacyAccount(options: {
  dataDirectory: string;
  legacyAccountDirectory: string;
  state: PairedState;
  cipher: SecretCipher;
  decrypt: DecryptLegacy;
}) {
  try {
    const { state, cipher, decrypt } = options;
    const key = accountKey(state.platformOrigin, state.userId);
    const source = resolve(options.legacyAccountDirectory);
    const matchesAccount =
      basename(source) === key &&
      basename(dirname(source)) === "accounts" &&
      state.credentials.userId === state.userId;
    if (!isAbsolute(options.legacyAccountDirectory) || !matchesAccount)
      throw new Error("Legacy account does not match pairing.");
    const accounts = join(resolve(options.dataDirectory), "accounts");
    const destination = join(accounts, key);
    const stage = join(accounts, `.legacy-import-${key}`);
    const marker = JSON.stringify({ version: 1, source, accountKey: key });
    const accountsFromSource = relative(source, accounts);
    const accountsInsideSource =
      accountsFromSource === "" ||
      (!accountsFromSource.startsWith(`..${sep}`) && !isAbsolute(accountsFromSource));
    if (source === destination || source.startsWith(destination + sep) || accountsInsideSource)
      throw new Error("Legacy account overlaps daemon storage.");
    await checkedAncestors(source);
    await checkedAncestors(accounts);
    await privateDirectory(accounts);
    if (await optionalStat(destination)) {
      await checkedAncestors(destination);
      const saved = join(destination, markerName);
      if ((await lstat(saved)).isSymbolicLink() || (await readFile(saved, "utf8")) !== marker)
        throw new Error("Daemon account already exists.");
      return;
    }
    const before = await inventory(source);
    if (before.has(markerName) || before.has("agent-work.sqlite"))
      throw new Error("Legacy account has conflicting files.");
    if ((await optionalStat(stage))?.isSymbolicLink())
      throw new Error("Unsafe import staging directory.");
    // A killed import has no published account. Its private staging copy is disposable.
    await rm(stage, { recursive: true, force: true });
    try {
      await copyTree(source, stage);
      const after = await inventory(source);
      if (
        before.size !== after.size ||
        [...before].some(([path, value]) => after.get(path) !== value)
      )
        throw new Error("Legacy account changed during import.");
      await importDatabase(stage, cipher, decrypt);
      const final = await inventory(source);
      if (
        before.size !== final.size ||
        [...before].some(([path, value]) => final.get(path) !== value)
      )
        throw new Error("Legacy account changed during import.");
      await atomicWrite(join(stage, markerName), marker);
      await rename(stage, destination);
    } finally {
      await rm(stage, { recursive: true, force: true });
    }
  } catch {
    // Decryption failures can contain plaintext or OS keyring details. Never propagate them.
    throw new Error("Legacy account import failed.");
  }
}

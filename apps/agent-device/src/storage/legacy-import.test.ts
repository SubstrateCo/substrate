import { AgentWorkStore } from "@substrate/client-storage/agent-work";

import { localBootstrap } from "../cli/local-bootstrap.ts";
import { pairingFixture, temporaryDirectory } from "../test-support.ts";
import { openFileVault } from "../vault/cipher.ts";
import { materializeMigrations } from "./migrations.ts";
import { accountKey, readPairing } from "./state.ts";
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { Effect } from "effect";
import { mkdir, readFile, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";

async function fixture() {
  const temporary = await temporaryDirectory();
  const root = await realpath(temporary.path);
  const { state } = pairingFixture();
  const key = accountKey(state.platformOrigin, state.userId);
  const source = join(root, "old", "accounts", key);
  const data = join(root, "device");
  const destination = join(data, "accounts", key);
  await mkdir(join(source, ".substrate"), { recursive: true });
  await mkdir(join(source, "orgs", "org-a", "_agents", "research"), { recursive: true });
  await writeFile(join(source, "orgs", "org-a", ".agent-agent.directory"), "research");
  await writeFile(join(source, "orgs", "org-a", "_agents", "research", "AGENTS.md"), "My skills");
  const path = join(source, ".substrate", "agent-work.sqlite");
  const migrations = await materializeMigrations(temporary.path);
  (await AgentWorkStore.open(path, migrations)).close();
  const db = new Database(path);
  db.run("PRAGMA journal_mode=WAL");
  db.run("PRAGMA wal_autocheckpoint=0");
  db.run(
    "INSERT INTO turn_events (organization_id, turn_id, seq, attempt, kind, data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ["org-a", "turn-a", 1, 1, "text", JSON.stringify({ text: "History in WAL" }), 10],
  );
  db.run(
    "INSERT INTO memories (id, organization_id, user_agent_id, scope_key, scope_kind, text, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ["memory-a", "org-a", "agent", "profile", "profile", "Remember this", 10, 10],
  );
  for (const [name, value] of [
    ["Authorization", "legacy-header"],
    ["oauth:state", "legacy-oauth"],
  ])
    db.run(
      "INSERT INTO mcp_secrets (organization_id, connection_id, name, ciphertext, updated_at) VALUES (?, ?, ?, ?, ?)",
      ["org-a", "docs", name!, value!, 10],
    );
  const pairing = join(temporary.path, "pairing-input.json");
  await writeFile(pairing, JSON.stringify({ ...state, legacyAccountDirectory: source }));
  const bootstrap = (decrypt: (value: string) => Promise<string>) =>
    Effect.runPromise(localBootstrap(data, pairing, decrypt));
  return {
    ...temporary,
    state,
    source,
    data,
    destination,
    path,
    pairing,
    db,
    bootstrap,
    close: async () => {
      db.close();
      await temporary.close();
    },
  };
}

test("legacy import preserves WAL history, memory and agent folders, re-seals secrets and leaves the original unchanged", async () => {
  const f = await fixture();
  try {
    const original = await Promise.all([readFile(f.path), readFile(`${f.path}-wal`)]);
    const plaintext = new Map([
      ["legacy-header", "Bearer old-key"],
      ["legacy-oauth", '{"access":"old-token"}'],
    ]);
    await f.bootstrap(async (value) => plaintext.get(value)!);
    const imported = await AgentWorkStore.open(
      join(f.destination, "agent-work.sqlite"),
      await materializeMigrations(f.data),
    );
    try {
      const secrets = await imported.mcpConnections.secrets("org-a", "docs");
      const cipher = await openFileVault(f.data);
      expect(cipher.decrypt(secrets.Authorization!)).toBe("Bearer old-key");
      expect(cipher.decrypt(secrets["oauth:state"]!)).toBe('{"access":"old-token"}');
      expect(await imported.events.list("org-a", "turn-a")).toMatchObject([
        { seq: 1, attempt: 1, kind: "text", data: { text: "History in WAL" } },
      ]);
      expect(await imported.memories.list("org-a", "agent")).toMatchObject([
        { id: "memory-a", scope: { kind: "profile" }, text: "Remember this" },
      ]);
    } finally {
      imported.close();
    }
    expect(
      await readFile(join(f.destination, "orgs/org-a/_agents/research/AGENTS.md"), "utf8"),
    ).toBe("My skills");
    expect(await readFile(join(f.destination, "orgs/org-a/.agent-agent.directory"), "utf8")).toBe(
      "research",
    );
    expect(await readFile(f.path)).toEqual(original[0]!);
    expect(await readFile(`${f.path}-wal`)).toEqual(original[1]!);
    const cipher = await openFileVault(f.data);
    expect(await readPairing(f.data, cipher)).toEqual(f.state);
    expect(await readdir(join(f.destination, ".substrate"))).not.toContain("agent-work.sqlite");
  } finally {
    await f.close();
  }
});

test("legacy import failure saves no pairing, retries from the original and never reimports a committed account", async () => {
  const f = await fixture();
  try {
    let calls = 0;
    expect(
      await f
        .bootstrap(async () => {
          if (++calls === 2) throw new Error("secret error must not escape");
          return "first";
        })
        .catch((error) => error),
    ).toMatchObject({ cause: { message: "Legacy account import failed." } });
    expect(await readFile(join(f.data, "pairing.json")).catch(() => null)).toBeNull();
    expect(await readdir(join(f.data, "accounts"))).not.toContain(
      accountKey(f.state.platformOrigin, f.state.userId),
    );
    const stage = join(
      f.data,
      "accounts",
      `.legacy-import-${accountKey(f.state.platformOrigin, f.state.userId)}`,
    );
    await mkdir(stage);
    await writeFile(join(stage, "incomplete.sqlite"), "Interrupted copy");
    await f.bootstrap(async (value) => `opened:${value}`);
    expect(await readdir(f.destination)).not.toContain("incomplete.sqlite");
    await writeFile(
      join(f.destination, "orgs/org-a/_agents/research/AGENTS.md"),
      "Edited after import",
    );
    // Simulate interruption after account commit, before pairing save.
    await rm(join(f.data, "pairing.json"));
    await f.bootstrap(async () => {
      throw new Error("Must not decrypt twice");
    });
    expect(
      await readFile(join(f.destination, "orgs/org-a/_agents/research/AGENTS.md"), "utf8"),
    ).toBe("Edited after import");
    const cipher = await openFileVault(f.data);
    expect(await readPairing(f.data, cipher)).toEqual(f.state);
  } finally {
    await f.close();
  }
});

test("legacy import rejects another account and never overwrites an existing daemon account", async () => {
  const f = await fixture();
  try {
    for (const state of [
      { ...f.state, userId: "other", credentials: { ...f.state.credentials, userId: "other" } },
      { ...f.state, platformOrigin: "https://other.example" },
    ]) {
      await writeFile(f.pairing, JSON.stringify({ ...state, legacyAccountDirectory: f.source }));
      expect(await f.bootstrap(async () => "unused").catch((error) => error)).toMatchObject({
        cause: { message: "Legacy account import failed." },
      });
    }
    await writeFile(f.pairing, JSON.stringify({ ...f.state, legacyAccountDirectory: f.source }));
    await mkdir(f.destination, { recursive: true });
    await writeFile(join(f.destination, "keep.txt"), "Existing daemon work");
    expect(await f.bootstrap(async () => "unused").catch((error) => error)).toMatchObject({
      cause: { message: "Legacy account import failed." },
    });
    expect(await readFile(join(f.destination, "keep.txt"), "utf8")).toBe("Existing daemon work");
    expect(await readFile(join(f.data, "pairing.json")).catch(() => null)).toBeNull();
  } finally {
    await f.close();
  }
});

test("legacy import rejects links out of the source before copying secrets or saving pairing", async () => {
  const f = await fixture();
  try {
    const outside = join(f.data, "..", "outside");
    await mkdir(outside);
    await writeFile(join(outside, "keep.txt"), "Outside account");
    const target = join(f.source, "escape");
    await symlink(outside, target, process.platform === "win32" ? "junction" : "dir");
    let calls = 0;
    expect(
      await f
        .bootstrap(async () => {
          calls++;
          return "unused";
        })
        .catch((error) => error),
    ).toMatchObject({ cause: { message: "Legacy account import failed." } });
    expect(calls).toBe(0);
    expect(await readFile(join(f.data, "pairing.json")).catch(() => null)).toBeNull();
    expect(await readFile(join(outside, "keep.txt"), "utf8")).toBe("Outside account");
  } finally {
    await f.close();
  }
});

test("legacy import CLI decrypts through newline JSON and prints the bootstrap identity last", async () => {
  const f = await fixture();
  const child = Bun.spawn(
    [
      process.execPath,
      fileURLToPath(new URL("../cli/main.ts", import.meta.url)),
      "local-bootstrap",
      "--data-dir",
      f.data,
      "--pairing-file",
      f.pairing,
    ],
    { stdin: "pipe", stdout: "pipe", stderr: "pipe" },
  );
  try {
    const requests: string[] = [];
    let identity: { deviceId: string } | undefined;
    const lines = createInterface({ input: Readable.fromWeb(child.stdout) });
    for await (const line of lines) {
      const message = JSON.parse(line);
      if ("decrypt" in message) {
        requests.push(message.decrypt);
        await child.stdin.write(JSON.stringify({ plaintext: `opened:${message.decrypt}` }) + "\n");
      } else {
        identity = message;
        await child.stdin.end();
      }
    }
    expect(await child.exited).toBe(0);
    expect(requests.sort()).toEqual(["legacy-header", "legacy-oauth"]);
    expect(identity?.deviceId).toBe(f.state.credentials.deviceId);
    const store = await AgentWorkStore.open(
      join(f.destination, "agent-work.sqlite"),
      await materializeMigrations(f.data),
    );
    try {
      const secrets = await store.mcpConnections.secrets("org-a", "docs");
      const cipher = await openFileVault(f.data);
      expect(cipher.decrypt(secrets.Authorization!)).toBe("opened:legacy-header");
    } finally {
      store.close();
    }
    expect(await new Response(child.stderr).text()).not.toContain("opened:");
  } finally {
    child.kill();
    await child.exited;
    await f.close();
  }
});

test("legacy import rejects source changes made during secret decryption", async () => {
  const f = await fixture();
  try {
    expect(
      await f
        .bootstrap(async () => {
          await writeFile(join(f.source, "late-write.txt"), "Old host is still running");
          return "opened";
        })
        .catch((error) => error),
    ).toMatchObject({ cause: { message: "Legacy account import failed." } });
    expect(await readFile(join(f.data, "pairing.json")).catch(() => null)).toBeNull();
    expect(await readFile(join(f.source, "late-write.txt"), "utf8")).toBe(
      "Old host is still running",
    );
  } finally {
    await f.close();
  }
});

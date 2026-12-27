import {
  buildFrontendHashIndex,
  buildBackendHashIndex,
  computeSpecCacheKey,
  createRuntimeFileHasher,
  hasSpecPass,
  hashSpecClosure,
  readSpecTrace,
  recordSpecPass,
  traceFromRunResult,
  wholeSpecRun,
  type BackendHashIndex,
  type ManifestChunk,
} from "./e2e-cache";
import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function makeDistFixture(files: Record<string, string>, manifest: Record<string, ManifestChunk>) {
  const dir = mkdtempSync(join(tmpdir(), "e2e-cache-dist-"));
  mkdirSync(join(dir, ".vite"), { recursive: true });
  mkdirSync(join(dir, "assets"), { recursive: true });
  for (const [rel, content] of Object.entries(files)) {
    writeFileSync(join(dir, rel), content, "utf8");
  }
  writeFileSync(join(dir, ".vite/manifest.json"), JSON.stringify(manifest), "utf8");
  return dir;
}

test("file and directory runs can use the cache, partial discovery cannot", () => {
  const spec = "e2e/tasks/discussion.spec.ts";
  expect(wholeSpecRun([])).toBe(true);
  expect(wholeSpecRun(["e2e/tasks/", spec])).toBe(true);
  for (const filter of [
    "--last-failed",
    "--grep=one",
    "--shard=1/2",
    "--test-list=subset.txt",
    `${spec}:10`,
  ])
    expect(wholeSpecRun([spec, filter])).toBe(false);
});

test("HTML and stable media changes invalidate traced entries", () => {
  const dir = makeDistFixture(
    {
      "index.html": "one",
      "interface-preview.html": "two",
      "assets/font.woff2": "old",
      "assets/main.js": "main",
    },
    { "index.html": { file: "assets/main.js", isEntry: true } },
  );
  try {
    const entry = () => buildFrontendHashIndex(dir).chunkHashes.get("index.html");
    for (const file of ["index.html", "interface-preview.html", "assets/font.woff2"]) {
      const before = entry();
      writeFileSync(join(dir, file), "changed");
      expect(entry()).not.toBe(before);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the subprocess calendar seed contributes to the backend fingerprint", () => {
  const dir = mkdtempSync(join(tmpdir(), "calendar-seed-"));
  try {
    mkdirSync(join(dir, "apps/server/scripts"), { recursive: true });
    const hash = () =>
      buildBackendHashIndex(dir, createRuntimeFileHasher(join(dir, "cache.json"))).coreHash;
    const before = hash();
    writeFileSync(join(dir, "apps/server/scripts/seed-calendar-e2e.ts"), "seed(1)");
    expect(hash()).not.toBe(before);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("per-spec chunk and API route tracing isolates single-domain edits and retains multi-key CAS history", () => {
  const manifestA = {
    "_shared-A.js": { file: "assets/shared-A.js" },
    "index.html": { file: "assets/main-A.js", src: "index.html", isEntry: true },
    "src/routes/contacts.tsx": {
      file: "assets/contacts-A.js",
      src: "src/routes/contacts.tsx",
      isDynamicEntry: true,
      imports: ["_shared-A.js"],
    },
    "src/routes/meetings.tsx": {
      file: "assets/meetings-A.js",
      src: "src/routes/meetings.tsx",
      isDynamicEntry: true,
      imports: ["_shared-A.js"],
    },
  };
  const distA = makeDistFixture(
    {
      "index.html": "<script src=/assets/main-A.js></script>",
      "assets/main-A.js": "main-v1",
      "assets/shared-A.js": "shared-v1",
      "assets/contacts-A.js": "contacts-v1",
      "assets/meetings-A.js": "meetings-v1",
    },
    manifestA,
  );
  const distB = makeDistFixture(
    {
      "index.html": "<script src=/assets/main-A.js></script>",
      "assets/main-A.js": "main-v1",
      "assets/shared-A.js": "shared-v1",
      "assets/contacts-B.js": "contacts-v2",
      "assets/meetings-A.js": "meetings-v1",
    },
    {
      ...manifestA,
      "src/routes/contacts.tsx": {
        file: "assets/contacts-B.js",
        src: "src/routes/contacts.tsx",
        isDynamicEntry: true,
        imports: ["_shared-A.js"],
      },
    },
  );
  const cacheDir = mkdtempSync(join(tmpdir(), "e2e-cache-cas-"));

  try {
    const frontendA = buildFrontendHashIndex(distA);
    const frontendB = buildFrontendHashIndex(distB);
    const backendA: BackendHashIndex = {
      coreHash: "core-v1",
      domainHashes: new Map([
        ["contacts", "contacts-be-v1"],
        ["context", "context-be-v1"],
        ["meetings", "meetings-be-v1"],
        ["messaging", "messaging-be-v1"],
      ]),
      allDomainsHash: "all-v1",
    };

    const contactsTrace = traceFromRunResult(
      {
        assets: ["assets/main-A.js", "assets/shared-A.js", "assets/contacts-A.js"],
        apiPrefixes: ["contacts"],
      },
      frontendA,
    );
    const mtgTrace = traceFromRunResult(
      {
        assets: ["assets/main-A.js", "assets/shared-A.js", "assets/meetings-A.js"],
        apiPrefixes: ["meetings"],
      },
      frontendA,
    );
    // Loading a shared chunk must not cross-taint Contacts with meetings or vice versa.
    expect(contactsTrace.chunks).toEqual(["index.html", "src/routes/contacts.tsx"]);
    expect(mtgTrace.chunks).toEqual(["index.html", "src/routes/meetings.tsx"]);

    const contactsKeyA = computeSpecCacheKey({
      specRel: "e2e/contacts/contacts.spec.ts",
      specClosureHash: "spec-contacts-1",
      trace: contactsTrace,
      frontend: frontendA,
      backend: backendA,
    });
    const mtgKeyA = computeSpecCacheKey({
      specRel: "e2e/meetings/meetings.spec.ts",
      specClosureHash: "spec-mtg-1",
      trace: mtgTrace,
      frontend: frontendA,
      backend: backendA,
    });

    recordSpecPass(cacheDir, "e2e/contacts/contacts.spec.ts", contactsTrace, contactsKeyA);
    recordSpecPass(cacheDir, "e2e/meetings/meetings.spec.ts", mtgTrace, mtgKeyA);
    expect(readSpecTrace(cacheDir, "e2e/contacts/contacts.spec.ts")).toEqual(contactsTrace);

    // Editing only the Contacts frontend chunk invalidates Contacts, NOT meetings.
    const contactsKeyB = computeSpecCacheKey({
      specRel: "e2e/contacts/contacts.spec.ts",
      specClosureHash: "spec-contacts-1",
      trace: contactsTrace,
      frontend: frontendB,
      backend: backendA,
    });
    const mtgKeyB = computeSpecCacheKey({
      specRel: "e2e/meetings/meetings.spec.ts",
      specClosureHash: "spec-mtg-1",
      trace: mtgTrace,
      frontend: frontendB,
      backend: backendA,
    });
    expect(hasSpecPass(cacheDir, "e2e/contacts/contacts.spec.ts", contactsKeyB)).toBe(false);
    expect(hasSpecPass(cacheDir, "e2e/meetings/meetings.spec.ts", mtgKeyB)).toBe(true);

    // Recording Contacts v2 keeps v1 in the CAS store (switching branches back hits cache).
    recordSpecPass(cacheDir, "e2e/contacts/contacts.spec.ts", contactsTrace, contactsKeyB);
    expect(hasSpecPass(cacheDir, "e2e/contacts/contacts.spec.ts", contactsKeyB)).toBe(true);
    expect(hasSpecPass(cacheDir, "e2e/contacts/contacts.spec.ts", contactsKeyA)).toBe(true);

    // Editing only backend Contacts invalidates Contacts, NOT meetings.
    const backendContactsV2: BackendHashIndex = {
      ...backendA,
      domainHashes: new Map([...backendA.domainHashes, ["contacts", "contacts-be-v2"]]),
    };
    expect(
      hasSpecPass(
        cacheDir,
        "e2e/contacts/contacts.spec.ts",
        computeSpecCacheKey({
          specRel: "e2e/contacts/contacts.spec.ts",
          specClosureHash: "spec-contacts-1",
          trace: contactsTrace,
          frontend: frontendB,
          backend: backendContactsV2,
        }),
      ),
    ).toBe(false);
    expect(
      hasSpecPass(
        cacheDir,
        "e2e/meetings/meetings.spec.ts",
        computeSpecCacheKey({
          specRel: "e2e/meetings/meetings.spec.ts",
          specClosureHash: "spec-mtg-1",
          trace: mtgTrace,
          frontend: frontendB,
          backend: backendContactsV2,
        }),
      ),
    ).toBe(true);

    // Editing core invalidates every spec.
    const backendCoreV2: BackendHashIndex = { ...backendA, coreHash: "core-v2" };
    expect(
      hasSpecPass(
        cacheDir,
        "e2e/meetings/meetings.spec.ts",
        computeSpecCacheKey({
          specRel: "e2e/meetings/meetings.spec.ts",
          specClosureHash: "spec-mtg-1",
          trace: mtgTrace,
          frontend: frontendA,
          backend: backendCoreV2,
        }),
      ),
    ).toBe(false);
  } finally {
    rmSync(distA, { recursive: true, force: true });
    rmSync(distB, { recursive: true, force: true });
    rmSync(cacheDir, { recursive: true, force: true });
  }
});

test("runtime file hasher ignores comments, whitespace, and TS types while preserving JSX classes and runtime code", () => {
  const dir = mkdtempSync(join(tmpdir(), "e2e-runtime-hasher-"));
  const cachePath = join(dir, "transpile.json");
  const tsxFile = join(dir, "view.tsx");
  const dtsFile = join(dir, "types.d.ts");
  const e2eRoot = join(dir, "apps", "web");
  const specFile = join(e2eRoot, "e2e", "sample.spec.ts");
  const helperFile = join(e2eRoot, "e2e", "helper.ts");
  try {
    mkdirSync(join(e2eRoot, "e2e"), { recursive: true });
    writeFileSync(
      tsxFile,
      `export function View({ name }: { name: string }) { return <div className="flex gap-2">{name}</div>; }\n`,
      "utf8",
    );
    writeFileSync(dtsFile, "export type Foo = string;\n", "utf8");
    const h1 = createRuntimeFileHasher(cachePath);
    const tsxHash1 = h1.hashFile(tsxFile, "view.tsx");
    const dtsHash1 = h1.hashFile(dtsFile, "types.d.ts");
    h1.save();

    // Comment, formatting, and type-only edits produce identical runtime hashes.
    writeFileSync(
      tsxFile,
      `// Added doc comment\ntype Props = { readonly name: string; unused?: number };\nexport function View({ name }: Props) {\n  return <div className="flex gap-2">{name}</div>;\n}\n`,
      "utf8",
    );
    writeFileSync(dtsFile, "export type Foo = number | string;\n", "utf8");
    const h2 = createRuntimeFileHasher(cachePath);
    expect(h2.hashFile(tsxFile, "view.tsx")).toBe(tsxHash1);
    expect(h2.hashFile(dtsFile, "types.d.ts")).toBe(dtsHash1);

    // Changing a Tailwind className or runtime value MUST change the hash.
    writeFileSync(
      tsxFile,
      `export function View({ name }: { name: string }) { return <div className="flex gap-4">{name}</div>; }\n`,
      "utf8",
    );
    const h3 = createRuntimeFileHasher(cachePath);
    expect(h3.hashFile(tsxFile, "view.tsx")).not.toBe(tsxHash1);

    // Spec closure hashing ignores comments/types in imported helpers but detects runtime changes.
    writeFileSync(helperFile, "export const label = 'ok';\n", "utf8");
    writeFileSync(
      specFile,
      "import { label } from './helper';\nexport const run = () => label;\n",
      "utf8",
    );
    const closure1 = hashSpecClosure(
      e2eRoot,
      dir,
      "e2e/sample.spec.ts",
      createRuntimeFileHasher(cachePath),
    );
    writeFileSync(
      helperFile,
      "// comment\ntype Unused = string;\nexport const label: string = 'ok';\n",
      "utf8",
    );
    const closure2 = hashSpecClosure(
      e2eRoot,
      dir,
      "e2e/sample.spec.ts",
      createRuntimeFileHasher(cachePath),
    );
    expect(closure2).toBe(closure1);
    writeFileSync(helperFile, "export const label = 'changed';\n", "utf8");
    const closure3 = hashSpecClosure(
      e2eRoot,
      dir,
      "e2e/sample.spec.ts",
      createRuntimeFileHasher(cachePath),
    );
    expect(closure3).not.toBe(closure1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

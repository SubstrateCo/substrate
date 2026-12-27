import { Glob } from "bun";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";

const cacheVersion = 2;
const maxKeysPerSpec = 25;

// Playwright can narrow discovery before the reporter sees the suite.
export function wholeSpecRun(args: string[]) {
  return args.every((arg) => !arg.startsWith("-") && !/:\d+$/.test(arg));
}

export interface ManifestChunk {
  file: string;
  src?: string;
  isEntry?: boolean;
  isDynamicEntry?: boolean;
  imports?: string[];
  css?: string[];
}

export interface SpecTrace {
  chunks: string[];
  apiDomains: string[];
}

export interface SpecRunResult {
  passed: boolean;
  tests: number;
  assets: string[];
  apiPrefixes: string[];
}

interface TranspileCacheEntry {
  mtimeMs: number;
  size: number;
  hash: string;
}

export interface FrontendHashIndex {
  /** Logical manifest key -> sha256 of its built file, CSS, and static imports. */
  chunkHashes: Map<string, string>;
  /** Built entry/dynamic-entry asset file -> its exact stable manifest key. */
  directAssetToKey: Map<string, string>;
  /** Logical manifest key -> all built asset files reachable through its static imports & CSS. */
  keyCoveredAssets: Map<string, Set<string>>;
  /** Hash of the entire `.e2e-dist` directory, used as conservative fallback. */
  fullBundleHash: string;
}

export interface BackendHashIndex {
  coreHash: string;
  domainHashes: Map<string, string>;
  allDomainsHash: string;
}

/** Maps observed `/api/v1/<prefix>` URL segments to backend domain buckets. */
const apiPrefixToDomains = new Map<string, readonly string[]>([
  ["agent-work", ["agent-work", "agents", "mcp", "mcp-connections", "mcp-gateway", "context"]],
  ["agents", ["agents", "agent-work", "mcp", "mcp-connections", "mcp-gateway"]],
  ["attention", ["attention", "notifications", "agent-work", "messaging"]],
  ["billing", ["billing"]],
  ["calendar", ["calendar", "integrations", "contacts", "context"]],
  ["connections", ["connections", "messaging", "organizations"]],
  ["contacts", ["contacts", "context"]],
  ["context", ["context", "messaging", "tasks", "contacts"]],
  ["feature-flags", ["feature-flags", "organizations"]],
  ["file-library", ["files"]],
  ["files", ["files"]],
  ["integrations", ["integrations", "calendar"]],
  ["interfaces", ["interfaces", "tables", "mcp", "agents"]],
  ["links", ["links", "messaging", "context"]],
  ["mcp", ["mcp", "mcp-connections", "mcp-gateway", "agents", "agent-work"]],
  ["mcp-connections", ["mcp-connections", "mcp-gateway", "mcp", "agents"]],
  ["mcp-gateway", ["mcp-gateway", "mcp-connections", "mcp", "agents"]],
  ["meetings", ["meetings", "messaging"]],
  ["messaging", ["messaging", "context", "links", "files", "meetings"]],
  ["notifications", ["notifications", "attention", "messaging"]],
  ["operator", ["operator", "billing"]],
  ["organizations", ["organizations", "billing", "feature-flags"]],
  ["presence", ["presence"]],
  ["tasks", ["tasks", "projects", "context"]],
]);

const ignoredSourceRe =
  /(?:\.(?:test|tear)\.(?:ts|tsx)|\.md)$|(?:^|\/)(?:test-support(?:\.ts|\/)|integration\/(?!test-support\/|mcp\/recording-upstream\.ts))/;

export function defaultCacheDir(webDir: string) {
  if (process.env.E2E_CACHE_DIR) return resolve(process.env.E2E_CACHE_DIR);
  try {
    return join(homedir(), ".cache", "substrate", "e2e-cas");
  } catch {
    return join(webDir, "node_modules/.cache/e2e-cas");
  }
}

function specSlug(specPath: string) {
  return specPath
    .replaceAll("\\", "/")
    .replace(/^e2e\//, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "__");
}

function sha256(parts: (string | Uint8Array)[]) {
  const hash = createHash("sha256");
  for (const part of parts) hash.update(part);
  return hash.digest("hex");
}

/**
 * Indexes Vite's `.vite/manifest.json` so each built asset maps back to stable logical source
 * keys and each logical key hashes its emitted JS/CSS bytes plus static import closure.
 */
export function buildFrontendHashIndex(distDir: string): FrontendHashIndex {
  const manifestPath = join(distDir, ".vite/manifest.json");
  const manifest: Partial<Record<string, ManifestChunk>> = existsSync(manifestPath)
    ? JSON.parse(readFileSync(manifestPath, "utf8"))
    : {};

  const fileHashCache = new Map<string, string>();
  const hashDistFile = (rel: string) => {
    const cached = fileHashCache.get(rel);
    if (cached) return cached;
    const full = join(distDir, rel);
    const digest = existsSync(full) ? sha256([rel, ":", readFileSync(full)]) : `missing:${rel}`;
    fileHashCache.set(rel, digest);
    return digest;
  };

  // Compute deterministic content hash for every manifest entry (file + CSS + recursive static imports).
  const chunkHashes = new Map<string, string>();
  const computeEntryHash = (key: string, visiting = new Set<string>()): string => {
    const existing = chunkHashes.get(key);
    if (existing) return existing;
    if (visiting.has(key)) return `cycle:${key}`;
    visiting.add(key);
    const entry = manifest[key];
    if (!entry) return `unknown:${key}`;
    const parts: string[] = [entry.file, hashDistFile(entry.file)];
    for (const css of [...(entry.css ?? [])].sort()) parts.push(css, hashDistFile(css));
    for (const imported of [...(entry.imports ?? [])].sort()) {
      parts.push(imported, computeEntryHash(imported, visiting));
    }
    const digest = sha256([JSON.stringify(parts)]);
    chunkHashes.set(key, digest);
    return digest;
  };

  for (const key of Object.keys(manifest).sort()) computeEntryHash(key);

  // Map every entry/dynamic-entry file to its exact stable manifest key, and record the set of
  // static asset files covered by each stable key so shared chunks never cross-taint other domains.
  const directAssetToKey = new Map<string, string>();
  const keyCoveredAssets = new Map<string, Set<string>>();

  const collectCovered = (key: string, out: Set<string>, seen = new Set<string>()) => {
    if (seen.has(key)) return;
    seen.add(key);
    const entry = manifest[key];
    if (!entry) return;
    out.add(entry.file);
    for (const css of entry.css ?? []) out.add(css);
    for (const imp of entry.imports ?? []) collectCovered(imp, out, seen);
  };

  for (const [key, entry] of Object.entries(manifest)) {
    if (entry && (entry.isEntry || entry.isDynamicEntry)) {
      directAssetToKey.set(entry.file, key);
      const covered = new Set<string>();
      collectCovered(key, covered);
      keyCoveredAssets.set(key, covered);
    }
  }

  const allDistFiles: string[] = [];
  for (const raw of new Glob("**/*").scanSync({ cwd: distDir, onlyFiles: true })) {
    const normalized = raw.replaceAll("\\", "/");
    if (normalized !== ".build-fingerprint" && !normalized.startsWith(".vite/")) {
      allDistFiles.push(normalized);
    }
  }
  allDistFiles.sort();
  const fullBundleHash = sha256(allDistFiles.flatMap((f) => [f, ":", hashDistFile(f)]));
  // HTML requests are not traced, and stable media URLs can survive a content change.
  const entry = chunkHashes.get("index.html");
  if (entry) {
    const staticFiles = allDistFiles.filter((file) => !/\.(js|css)$/.test(file));
    chunkHashes.set("index.html", sha256([entry, ...staticFiles.map(hashDistFile)]));
  }

  return {
    chunkHashes,
    directAssetToKey,
    keyCoveredAssets,
    fullBundleHash,
  };
}

export interface RuntimeFileHasher {
  hashFile: (fullPath: string, key: string) => string;
  save: () => void;
}

/**
 * Hashes source files by their transpiled JS output (stripping comments, whitespace, and TS types),
 * cached on disk by `(mtimeMs, size)` so repeated runs only re-transpile modified files.
 */
export function createRuntimeFileHasher(cachePath: string): RuntimeFileHasher {
  let prevCache: Partial<Record<string, TranspileCacheEntry>> = {};
  if (existsSync(cachePath)) {
    try {
      prevCache = JSON.parse(readFileSync(cachePath, "utf8"));
    } catch {
      prevCache = {};
    }
  }
  const nextCache: Partial<Record<string, TranspileCacheEntry>> = {};
  const tsTranspiler = new Bun.Transpiler({ loader: "ts" });
  const tsxTranspiler = new Bun.Transpiler({ loader: "tsx" });
  let dirty = false;

  const hashFile = (fullPath: string, key: string): string => {
    const stat = statSync(fullPath);
    const prev = prevCache[key];
    if (prev && prev.mtimeMs === stat.mtimeMs && prev.size === stat.size) {
      nextCache[key] = prev;
      return prev.hash;
    }
    dirty = true;
    let digest: string;
    if (key.endsWith(".d.ts")) {
      digest = "dts";
    } else if (key.endsWith(".ts") || key.endsWith(".tsx")) {
      const raw = readFileSync(fullPath);
      try {
        const transpiler = key.endsWith(".tsx") ? tsxTranspiler : tsTranspiler;
        const js = transpiler.transformSync(raw.toString("utf8"));
        digest = sha256([js]);
      } catch {
        digest = sha256([raw]);
      }
    } else {
      digest = sha256([readFileSync(fullPath)]);
    }
    nextCache[key] = { mtimeMs: stat.mtimeMs, size: stat.size, hash: digest };
    return digest;
  };

  const save = () => {
    if (!dirty && Object.keys(prevCache).length === Object.keys(nextCache).length) return;
    mkdirSync(dirname(cachePath), { recursive: true });
    writeFileSync(cachePath, JSON.stringify(nextCache), "utf8");
  };

  return { hashFile, save };
}

/**
 * Hashes backend, database, contract, and shared runtime files into a `coreHash` plus per-domain
 * bucket hashes. Uses `Bun.Transpiler` (cached by mtime+size) so type-only and comment edits keep
 * identical runtime hashes.
 */
export function buildBackendHashIndex(
  repoRoot: string,
  hasher: RuntimeFileHasher,
): BackendHashIndex {
  const hashFileRuntime = (rel: string) => hasher.hashFile(join(repoRoot, rel), rel);

  const patterns = [
    "{package.json,bun.lock,tsconfig.json,.env,.env.local,.env.e2e,.env.e2e.local}",
    "apps/web/{playwright.config.ts,package.json,scripts/start-e2e.ts}",
    "apps/server/{package.json,scripts/start-e2e.ts,scripts/api-servers.ts,scripts/test-environment.ts,scripts/offline-billing.ts,scripts/skills-catalog-stub.ts,scripts/integration-mcp-egress.ts}",
    "apps/server/integration/mcp/recording-upstream.ts",
    "apps/server/scripts/seed-calendar-e2e.ts",
    "apps/server/src/**/*",
    "packages/database/{package.json,migrations/**/*,src/**/*}",
    "packages/contracts/{package.json,src/**/*}",
    "packages/realtime-client/{package.json,src/**/*}",
    "packages/agent-avatars/{package.json,src/**/*}",
    "tooling/meeting-sfu/**/*.{go,mod,sum}",
  ];

  const coreEntries: string[] = [];
  const domainFiles = new Map<string, string[]>();
  const seen = new Set<string>();

  const domainOf = (rel: string): string | null => {
    const serverV1 = /^apps\/server\/src\/v1\/([a-z0-9-]+)\//.exec(rel);
    if (serverV1) return serverV1[1]!;
    const dbFeature = /^packages\/database\/src\/features\/([a-z0-9-]+)\//.exec(rel);
    if (dbFeature) return dbFeature[1]!;
    const contractFeature = /^packages\/contracts\/src\/([a-z0-9-]+)\//.exec(rel);
    if (
      contractFeature &&
      ![
        "access",
        "apps",
        "auth",
        "compatibility",
        "desktop",
        "ids",
        "realtime",
        "records",
        "result",
        "workspace-cache",
      ].includes(contractFeature[1]!)
    ) {
      return contractFeature[1]!;
    }
    if (rel.startsWith("tooling/meeting-sfu/")) return "meetings";
    return null;
  };

  for (const pattern of patterns) {
    for (const rawRel of new Glob(pattern).scanSync({
      cwd: repoRoot,
      onlyFiles: true,
      dot: true,
    })) {
      const rel = rawRel.replaceAll("\\", "/");
      if (seen.has(rel) || ignoredSourceRe.test(rel)) continue;
      seen.add(rel);
      const digest = hashFileRuntime(rel);
      const domain = domainOf(rel);
      if (domain) {
        let bucket = domainFiles.get(domain);
        if (!bucket) domainFiles.set(domain, (bucket = []));
        bucket.push(`${rel}:${digest}`);
      } else {
        coreEntries.push(`${rel}:${digest}`);
      }
    }
  }

  coreEntries.sort();
  const envEntries = [
    "CI",
    "E2E_RECORD_VIDEO",
    ...Object.keys(process.env).filter((k) => k.startsWith("VITE_")),
  ]
    .sort()
    .map((key) => `${key}=${process.env[key] ?? ""}`);

  const coreHash = sha256([JSON.stringify([coreEntries, envEntries])]);
  const domainHashes = new Map<string, string>();
  const allDomainParts: string[] = [];
  for (const domain of [...domainFiles.keys()].sort()) {
    const files = domainFiles.get(domain)!.sort();
    const h = sha256([JSON.stringify(files)]);
    domainHashes.set(domain, h);
    allDomainParts.push(`${domain}:${h}`);
  }
  const allDomainsHash = sha256([JSON.stringify(allDomainParts)]);

  return { coreHash, domainHashes, allDomainsHash };
}

const relativeImportRe =
  /(?:^|\n)\s*(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["'](\.[^"']+)["']|import\(\s*["'](\.[^"']+)["']\s*\)/g;

/**
 * Hashes a spec file plus its transitive static relative imports inside `apps/web/e2e` and
 * `apps/server/integration/test-support` (plus binary fixtures for `e2e/files/`).
 */
export function hashSpecClosure(
  webDir: string,
  repoRoot: string,
  specRel: string,
  hasher: RuntimeFileHasher,
): string {
  const startFile = resolve(webDir, specRel);
  const visited = new Set<string>();
  const stack = [startFile];
  const entries: string[] = [];

  const resolveRel = (fromFile: string, spec: string): string | null => {
    const base = resolve(dirname(fromFile), spec.replace(/\.js$/, ""));
    for (const cand of [
      base,
      `${base}.ts`,
      `${base}.tsx`,
      join(base, "index.ts"),
      join(base, "index.tsx"),
    ]) {
      if (existsSync(cand) && statSync(cand).isFile()) return cand;
    }
    return null;
  };

  while (stack.length) {
    const file = stack.pop()!;
    if (visited.has(file)) continue;
    visited.add(file);
    const rel = relative(repoRoot, file).replaceAll("\\", "/");
    // Only walk test code and shared server test-support; production files are tracked by runtime hashes.
    if (
      !rel.startsWith("apps/web/e2e/") &&
      !rel.startsWith("apps/server/integration/test-support/")
    ) {
      continue;
    }
    const digest = hasher.hashFile(file, rel);
    entries.push(`${rel}:${digest}`);
    if (file.endsWith(".ts") || file.endsWith(".tsx")) {
      const text = readFileSync(file, "utf8");
      for (const match of text.matchAll(relativeImportRe)) {
        const spec = match[1] || match[2];
        if (!spec) continue;
        const target = resolveRel(file, spec);
        if (target) stack.push(target);
      }
    }
  }

  // Binary fixture media under e2e/files/fixtures/
  if (specRel.startsWith("e2e/files/")) {
    const fixturesDir = join(webDir, "e2e/files/fixtures");
    if (existsSync(fixturesDir)) {
      for (const f of new Glob("**/*").scanSync({ cwd: fixturesDir, onlyFiles: true })) {
        const full = join(fixturesDir, f);
        entries.push(
          `e2e/files/fixtures/${f.replaceAll("\\", "/")}:${sha256([readFileSync(full)])}`,
        );
      }
    }
  }

  entries.sort();
  return sha256([JSON.stringify(entries)]);
}

/** Converts raw observed asset URLs and API prefixes into stable logical dependency keys. */
export function traceFromRunResult(
  result: Pick<SpecRunResult, "assets" | "apiPrefixes">,
  frontend: FrontendHashIndex,
): SpecTrace {
  const chunks = new Set<string>(["index.html"]);
  const remaining: string[] = [];
  for (const asset of result.assets) {
    const direct = frontend.directAssetToKey.get(asset);
    if (direct) chunks.add(direct);
    else remaining.push(asset);
  }
  const covered = new Set<string>();
  for (const key of chunks) {
    for (const asset of frontend.keyCoveredAssets.get(key) ?? []) covered.add(asset);
  }
  // Unrecognized JS/CSS chunks conservatively fall back to "*".
  for (const asset of remaining) {
    if (covered.has(asset)) continue;
    if (asset.endsWith(".js") || asset.endsWith(".css")) {
      chunks.add("*");
      break;
    }
  }

  const apiDomains = new Set<string>();
  for (const prefix of result.apiPrefixes) {
    const mapped = apiPrefixToDomains.get(prefix);
    if (!mapped) {
      apiDomains.add("*");
    } else {
      for (const d of mapped) apiDomains.add(d);
    }
  }
  return {
    chunks: [...chunks].sort(),
    apiDomains: [...apiDomains].sort(),
  };
}

/** Computes a deterministic cache key for a spec given its stored trace and current runtime hashes. */
export function computeSpecCacheKey(input: {
  specRel: string;
  specClosureHash: string;
  trace: SpecTrace;
  frontend: FrontendHashIndex;
  backend: BackendHashIndex;
}): string {
  const frontendParts = input.trace.chunks.map((chunkKey) => {
    if (chunkKey === "*") return ["*", input.frontend.fullBundleHash];
    const hash = input.frontend.chunkHashes.get(chunkKey);
    // If a previously loaded logical entry disappeared or renamed, fall back to full bundle hash.
    return [chunkKey, hash ?? `fallback:${input.frontend.fullBundleHash}`];
  });
  const backendParts = input.trace.apiDomains.map((domain) => {
    if (domain === "*") return ["*", input.backend.allDomainsHash];
    return [domain, input.backend.domainHashes.get(domain) ?? "none"];
  });
  return sha256([
    JSON.stringify({
      v: cacheVersion,
      spec: input.specRel,
      specClosure: input.specClosureHash,
      core: input.backend.coreHash,
      frontend: frontendParts,
      backend: backendParts,
    }),
  ]);
}

export function readSpecTrace(cacheDir: string, specRel: string): SpecTrace | null {
  const path = join(cacheDir, "traces", `${specSlug(specRel)}.json`);
  if (!existsSync(path)) return null;
  try {
    const parsed: SpecTrace = JSON.parse(readFileSync(path, "utf8"));
    if (Array.isArray(parsed.chunks) && Array.isArray(parsed.apiDomains)) return parsed;
  } catch {
    // Ignore corrupt trace file.
  }
  return null;
}

export function hasSpecPass(cacheDir: string, specRel: string, cacheKey: string): boolean {
  return existsSync(join(cacheDir, "pass", specSlug(specRel), cacheKey));
}

export function recordSpecPass(
  cacheDir: string,
  specRel: string,
  trace: SpecTrace,
  cacheKey: string,
) {
  const slug = specSlug(specRel);
  const tracesDir = join(cacheDir, "traces");
  const passDir = join(cacheDir, "pass", slug);
  mkdirSync(tracesDir, { recursive: true });
  mkdirSync(passDir, { recursive: true });
  writeFileSync(join(tracesDir, `${slug}.json`), JSON.stringify(trace), "utf8");
  writeFileSync(join(passDir, cacheKey), `${new Date().toISOString()}\n`, "utf8");

  // Keep the most recent N content-addressed keys per spec so branch switching hits cache.
  const entries = readdirSync(passDir);
  if (entries.length > maxKeysPerSpec) {
    const sorted = entries
      .map((name) => ({ name, mtimeMs: statSync(join(passDir, name)).mtimeMs }))
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const stale of sorted.slice(maxKeysPerSpec)) {
      try {
        unlinkSync(join(passDir, stale.name));
      } catch {
        // Ignore concurrent cleanup.
      }
    }
  }
}

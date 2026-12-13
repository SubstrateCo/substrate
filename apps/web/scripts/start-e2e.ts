import { Glob, type ServerWebSocket } from "bun";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

// Builds the bundle once, then starts one static and proxy server for each E2E stack.
// E2E_WEB_URLS and E2E_API_URLS list the stacks in the same order. Each server runs in its own
// process (E2E_WEB_SERVE=1) so the proxies of busy stacks do not share one JavaScript thread.
const webURLs = (
  process.env.E2E_WEB_URLS ??
  process.env.SUBSTRATE_WEB_URL ??
  "http://localhost:3100"
).split(",");
const apiURLs = (
  process.env.E2E_API_URLS ??
  process.env.SUBSTRATE_API_URL ??
  "http://localhost:3101"
).split(",");
if (webURLs.length !== apiURLs.length || webURLs.some((url) => !URL.canParse(url)))
  throw new Error("E2E_WEB_URLS and E2E_API_URLS must list one origin for each stack.");
// A second suite that builds at the same time needs its own directory.
const outDir = resolve(process.env.E2E_DIST_DIR ?? "node_modules/.e2e-dist");
const fingerprintPath = join(outDir, ".build-fingerprint");

function computeBuildFingerprint() {
  const hash = createHash("sha256");
  const root = resolve("../..");
  const inputs = [
    "{package.json,bun.lock,tsconfig.json,.env,.env.local,.env.e2e,.env.e2e.local}",
    "apps/web/{index.html,overlay.html,vite.config.ts,package.json,tsconfig.json}",
    "apps/web/{src,public}/**/*",
    "packages/{contracts,realtime-client,agent-avatars}/{package.json,tsconfig.json}",
    "packages/{contracts,realtime-client,agent-avatars}/src/**/*",
  ];
  // Hash content so checkouts and formatters that only touch timestamps stay warm.
  for (const pattern of inputs) {
    const files = new Glob(pattern).scanSync({ cwd: root, onlyFiles: true, dot: true });
    for (const relative of [...files].sort()) {
      const data = readFileSync(join(root, relative));
      hash.update(`${relative}:${data.length}:`).update(data);
    }
  }
  for (const key of Object.keys(process.env).sort()) {
    if (key.startsWith("VITE_")) hash.update(JSON.stringify([key, process.env[key]]));
  }
  return hash.digest("hex");
}

async function ensureBuiltBundle() {
  const nextFingerprint = computeBuildFingerprint();
  if (existsSync(join(outDir, "index.html")) && existsSync(fingerprintPath)) {
    const previous = (await readFile(fingerprintPath, "utf8")).trim();
    if (previous === nextFingerprint) return;
  }
  const { build } = await import("vite");
  await build({
    mode: "e2e",
    logLevel: "warn",
    build: {
      outDir,
      emptyOutDir: true,
      sourcemap: false,
      reportCompressedSize: false,
    },
  });
  await writeFile(fingerprintPath, nextFingerprint, "utf8");
}

interface ProxySocketData {
  url: string;
  headers: Record<string, string>;
  upstream: WebSocket | null;
  pending: (string | ArrayBuffer)[];
}

const proxyPrefixes = ["/api", "/desktop"] as const;

function isProxyPath(pathname: string) {
  return proxyPrefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

type HeaderWebSocketConstructor = new (
  url: string,
  options: { headers: Record<string, string> },
) => WebSocket;

function openUpstreamSocket(url: string, headers: Record<string, string>) {
  // SAFETY: This script runs only in Bun, whose WebSocket constructor supports request headers.
  const Constructor = WebSocket as typeof WebSocket & HeaderWebSocketConstructor;
  return new Constructor(url, { headers });
}

function closeClient(client: ServerWebSocket<ProxySocketData>, code?: number, reason?: string) {
  if (client.readyState !== 1) return;
  if (code !== undefined && (code === 1000 || (code >= 3000 && code <= 4999))) {
    client.close(code, reason);
  } else {
    client.close();
  }
}

if (process.env.E2E_WEB_SERVE === "1") await serve();
else await start();

async function start() {
  await ensureBuiltBundle();
  const servers = webURLs.map((webURL, index) =>
    Bun.spawn(["bun", import.meta.path], {
      env: {
        ...process.env,
        E2E_WEB_SERVE: "1",
        E2E_DIST_DIR: outDir,
        SUBSTRATE_WEB_URL: webURL,
        SUBSTRATE_API_URL: apiURLs[index],
      },
      stdout: "inherit",
      stderr: "inherit",
    }),
  );
  process.once("exit", () => {
    for (const server of servers) server.kill();
  });
  process.once("SIGINT", () => process.exit(0));
  process.once("SIGTERM", () => process.exit(0));
  for (const server of servers)
    void server.exited.then((code) => {
      console.error(`An E2E web server exited with code ${code}.`);
      process.exit(1);
    });
  await Promise.all(
    webURLs.map(async (webURL) => {
      for (;;) {
        try {
          if ((await fetch(webURL)).ok) return;
        } catch {
          // Not listening yet.
        }
        await Bun.sleep(50);
      }
    }),
  );
  console.log(`E2E web ready on ${webURLs.join(",")}`);
}

async function serve() {
  const webURL = new URL(process.env.SUBSTRATE_WEB_URL!);
  const apiURL = new URL(process.env.SUBSTRATE_API_URL!);
  const port = Number(webURL.port || (webURL.protocol === "https:" ? 443 : 80));
  const indexHtml = await readFile(join(outDir, "index.html"));
  const staticFiles = new Map<string, string>();
  for await (const relative of new Glob("**/*").scan({ cwd: outDir, onlyFiles: true })) {
    const normalized = relative.replaceAll("\\", "/");
    if (normalized === ".build-fingerprint") continue;
    staticFiles.set(`/${normalized}`, join(outDir, relative));
  }

  const server = Bun.serve<ProxySocketData>({
    port,
    async fetch(request, serverInstance) {
      const url = new URL(request.url);
      if (isProxyPath(url.pathname)) {
        const identity = createHash("sha256")
          .update(request.headers.get("cookie") ?? "anonymous")
          .digest("hex");
        const clientIp = `fd00:${identity.slice(0, 4)}:${identity.slice(4, 8)}:${identity.slice(8, 12)}::1`;
        if (request.headers.get("upgrade")?.toLowerCase() === "websocket") {
          const wsTarget = new URL(url.pathname + url.search, apiURL);
          wsTarget.protocol = wsTarget.protocol === "https:" ? "wss:" : "ws:";
          const headers: Record<string, string> = {};
          const cookie = request.headers.get("cookie");
          const origin = request.headers.get("origin");
          if (cookie) headers.cookie = cookie;
          if (origin) headers.origin = origin;
          headers["x-real-ip"] = clientIp;
          const upgraded = serverInstance.upgrade(request, {
            data: { url: wsTarget.toString(), headers, upstream: null, pending: [] },
          });
          if (upgraded) return undefined;
          return new Response("WebSocket upgrade failed", { status: 400 });
        }
        const target = new URL(url.pathname + url.search, apiURL);
        const headers = new Headers(request.headers);
        headers.delete("host");
        headers.set("x-real-ip", clientIp);
        try {
          const upstream = await fetch(target, {
            method: request.method,
            headers,
            body: request.method === "GET" || request.method === "HEAD" ? undefined : request.body,
            redirect: "manual",
            signal: request.signal,
            // Pass a compressed body through as it is: the browser decodes it, as in production.
            decompress: false,
          });
          return new Response(upstream.body, {
            status: upstream.status,
            statusText: upstream.statusText,
            headers: upstream.headers,
          });
        } catch (error) {
          if (request.signal.aborted) return new Response(null, { status: 499 });
          throw error;
        }
      }

      const staticFile = staticFiles.get(url.pathname);
      if (staticFile) {
        const headers = url.pathname.startsWith("/assets/")
          ? { "cache-control": "public, max-age=31536000, immutable" }
          : { "cache-control": "no-cache" };
        return new Response(Bun.file(staticFile), { headers });
      }

      const headers = new Headers({
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-cache",
      });
      if (!request.headers.get("cookie")?.includes("e2e-client="))
        headers.set("set-cookie", `e2e-client=${crypto.randomUUID()}; Path=/; SameSite=Lax`);
      return new Response(indexHtml, { headers });
    },
    websocket: {
      open(client) {
        const upstream = openUpstreamSocket(client.data.url, client.data.headers);
        upstream.binaryType = "arraybuffer";
        client.data.upstream = upstream;
        upstream.addEventListener("open", () => {
          for (const chunk of client.data.pending) upstream.send(chunk);
          client.data.pending.length = 0;
        });
        upstream.addEventListener("message", (event) => {
          if (client.readyState !== 1) return;
          if (event.data instanceof ArrayBuffer) {
            client.send(event.data);
          } else {
            client.send(String(event.data));
          }
        });
        upstream.addEventListener("close", (event) => {
          closeClient(client, event.code, event.reason);
        });
        upstream.addEventListener("error", () => {
          closeClient(client);
        });
      },
      message(client, message) {
        const upstream = client.data.upstream;
        if (!upstream) return;
        const payload = message instanceof Uint8Array ? new Uint8Array(message).buffer : message;
        if (upstream.readyState === WebSocket.OPEN) {
          upstream.send(payload);
        } else if (upstream.readyState === WebSocket.CONNECTING) {
          client.data.pending.push(payload);
        }
      },
      close(client, code, reason) {
        const upstream = client.data.upstream;
        client.data.upstream = null;
        client.data.pending.length = 0;
        if (!upstream) return;
        if (
          upstream.readyState === WebSocket.OPEN ||
          upstream.readyState === WebSocket.CONNECTING
        ) {
          if (code === 1000 || (code >= 3000 && code <= 4999)) {
            upstream.close(code, reason);
          } else {
            upstream.close();
          }
        }
      },
    },
  });

  console.log(`Substrate E2E web server listening on ${server.url}`);

  function shutdown() {
    void server.stop(true);
  }

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

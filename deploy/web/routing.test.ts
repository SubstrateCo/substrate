import { admissionIp, sourceIp } from "../../apps/server/src/shared/rate-limit/identity";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const container = `substrate-web-routing-${randomUUID()}`;
let directory: string;
let baseURL: string;
let backend: ReturnType<typeof Bun.serve>;

function docker(...args: string[]) {
  const result = Bun.spawnSync(["docker", ...args], { stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0)
    throw new Error(`docker ${args[0]} failed: ${result.stderr.toString()}`);
  return result.stdout.toString().trim();
}

beforeAll(async () => {
  const parent = join(tmpdir(), "opencode");
  await mkdir(parent, { recursive: true });
  directory = await mkdtemp(join(parent, "web-routing-"));
  for (const app of ["web", "admin"]) {
    await mkdir(join(directory, app, "assets"), { recursive: true });
    await writeFile(join(directory, app, "index.html"), `${app} application`);
    await writeFile(join(directory, app, "assets", "index-Abc123xy.js"), `${app} javascript`);
  }
  await writeFile(join(directory, "web", "sw.js"), "customer service worker");
  await copyFile(new URL("./Caddyfile", import.meta.url), join(directory, "Caddyfile"));
  backend = Bun.serve({
    hostname: "0.0.0.0",
    port: 0,
    fetch: (request) => {
      const clientIp = sourceIp(request.headers, "railway");
      return Response.json(
        {
          path: new URL(request.url).pathname,
          host: request.headers.get("host"),
          origin: request.headers.get("origin"),
          cookie: request.headers.get("cookie"),
          clientIp,
          rateLimitIp: admissionIp(clientIp),
        },
        {
          status: 401,
          headers: { "Set-Cookie": "review_session=token; Path=/; HttpOnly; SameSite=Lax" },
        },
      );
    },
  });
  docker(
    "run",
    "--rm",
    "-d",
    "--name",
    container,
    "-p",
    "127.0.0.1::8080",
    "--add-host",
    "host.docker.internal:host-gateway",
    "-e",
    "PORT=8080",
    "-e",
    "ADMIN_HOST=admin.example.test",
    "-e",
    `API_UPSTREAM=http://host.docker.internal:${backend.port}`,
    "--mount",
    `type=bind,source=${directory},target=/srv,readonly`,
    "caddy:2.11-alpine",
    "caddy",
    "run",
    "--config",
    "/srv/Caddyfile",
    "--adapter",
    "caddyfile",
  );
  baseURL = `http://${docker("port", container, "8080/tcp")}`;
  for (let attempt = 0; attempt < 50; attempt++) {
    const response = await fetch(baseURL).catch(() => null);
    if (response?.ok) return;
    await Bun.sleep(100);
  }
  throw new Error(`Caddy did not become ready: ${docker("logs", container)}`);
}, 120_000);

afterAll(async () => {
  Bun.spawnSync(["docker", "rm", "-f", container], { stdout: "pipe", stderr: "pipe" });
  await backend?.stop(true);
  if (directory) await rm(directory, { recursive: true, force: true });
});

async function onHost(host: string, path: string, headers?: Record<string, string>) {
  return fetch(`${baseURL}${path}`, { headers: { host, ...headers } });
}

test("admin and customer hosts use separate SPA roots for direct links and identical asset paths", async () => {
  for (const [host, app] of [
    ["admin.example.test", "admin"],
    ["admin.example.test:8443", "admin"],
    ["app.example.test", "web"],
  ] as const) {
    for (const path of ["/", "/organizations/workspace-123"]) {
      const response = await onHost(host, path);
      expect(response.status).toBe(200);
      expect(await response.text()).toBe(`${app} application`);
    }
    const asset = await onHost(host, "/assets/index-Abc123xy.js");
    expect(await asset.text()).toBe(`${app} javascript`);
    expect(asset.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
  }
});

test("asset misses and customer service workers never resolve to the admin shell", async () => {
  for (const host of ["admin.example.test", "app.example.test"]) {
    for (const path of ["/assets/missing", "/assets/missing.js", "/missing.svg"]) {
      const response = await onHost(host, path);
      expect(response.status).toBe(404);
      expect(await response.text()).not.toContain("application");
    }
  }
  expect((await onHost("admin.example.test", "/sw.js")).status).toBe(404);
  expect(await (await onHost("app.example.test", "/sw.js")).text()).toBe("customer service worker");
});

test("auth and API requests retain origin, host, cookies, and backend failure status on both hosts", async () => {
  for (const host of ["admin.example.test", "app.example.test"]) {
    for (const path of ["/api/auth/get-session", "/api/v1/operator/me", "/desktop/open"]) {
      const response = await onHost(host, path, {
        origin: `https://${host}`,
        cookie: "review_session=existing",
        "x-real-ip": "2001:db8:abcd:1234::123",
        "x-forwarded-for": "198.51.100.1",
        "x-substrate-client-ip": "198.51.100.2",
      });
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({
        path,
        host,
        origin: `https://${host}`,
        cookie: "review_session=existing",
        clientIp: "2001:db8:abcd:1234::123",
        rateLimitIp: "2001:db8:abcd:1234::",
      });
      expect(response.headers.get("set-cookie")).toBe(
        "review_session=token; Path=/; HttpOnly; SameSite=Lax",
      );
    }
  }
});

test("a forged forwarded host does not switch the customer site to the admin bundle", async () => {
  const response = await onHost("app.example.test", "/", {
    "x-forwarded-host": "admin.example.test",
  });
  expect(await response.text()).toBe("web application");
});

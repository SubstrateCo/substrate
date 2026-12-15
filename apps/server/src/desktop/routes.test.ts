import desktop from "../../../desktop/package.json";
import { createDesktopRoutes } from "./routes";
import { createDesktopService } from "./service";
import { describe, expect, test } from "bun:test";

describe("desktop open landing", () => {
  const app = createDesktopRoutes(
    createDesktopService({
      desktopScheme: "substrate-dev",
      webURL: "http://localhost:3000",
    }),
  );

  test("provides a desktop invitation link and prevents caching and referrer leaks", async () => {
    const path = "/accept-invitation/invite-1";
    const response = await app.request(`/open?path=${encodeURIComponent(path)}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(response.headers.get("Content-Security-Policy")).toContain("default-src 'none'");
    const body = await response.text();
    expect(body).toContain("Open Substrate</a>");
    expect(body).toContain('href="substrate-dev:');
    expect(body).not.toContain("<script");
    expect(body).not.toContain('http-equiv="refresh"');
  });

  test.each([
    undefined,
    "https://evil.example",
    "//evil.example",
    "/api/auth/sign-out",
    "/api/auth/verify-email?token=secret",
    "/api/v1/tasks",
    "/\\evil.example",
    "/%2f%2fevil.example",
  ])("rejects unsafe target %s", async (path) => {
    const response = await app.request(
      path === undefined ? "/open" : `/open?path=${encodeURIComponent(path)}`,
    );
    expect(response.status).toBe(400);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
    const body = await response.text();
    expect(body).not.toContain('href="substrate-dev:');
    expect(JSON.parse(body)).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
  });
});

describe("desktop releases", () => {
  const artifactURL = (arch: "arm64" | "x64") =>
    `https://downloads.example.test/${desktop.build.mac.artifactName
      .replace("${productName}", desktop.build.productName)
      .replace("${arch}", arch)
      .replace("${ext}", "dmg")}`;

  test("reports installer availability and redirects only to the configured installer", async () => {
    const app = createDesktopRoutes(
      createDesktopService({
        desktopScheme: "substrate",
        webURL: "https://app.example.test",
        windowsDownloadURL: "https://downloads.example.test/Substrate.exe",
        macDownloadURL: artifactURL("arm64"),
        macX64DownloadURL: artifactURL("x64"),
      }),
    );
    const release = await app.request("/release");
    expect(await release.json()).toEqual({
      success: true,
      data: { windowsAvailable: true, macAvailable: true, macX64Available: true },
    });
    const download = await app.request("/download?redirect=https://evil.example");
    expect(download.status).toBe(303);
    expect(download.headers.get("location")).toBe("https://downloads.example.test/Substrate.exe");
    expect(download.headers.get("Cache-Control")).toBe("no-store");
    expect(download.headers.get("Referrer-Policy")).toBe("no-referrer");
    const mac = await app.request("/download?platform=mac");
    expect(mac.status).toBe(303);
    expect(mac.headers.get("location")).toBe(artifactURL("arm64"));
    const intel = await app.request("/download?platform=mac-x64");
    expect(intel.status).toBe(303);
    expect(intel.headers.get("location")).toBe(artifactURL("x64"));
  });

  test("rejects an unknown platform without redirecting", async () => {
    const app = createDesktopRoutes(
      createDesktopService({
        desktopScheme: "substrate",
        webURL: "https://app.example.test",
        windowsDownloadURL: "https://downloads.example.test/Substrate.exe",
      }),
    );
    const response = await app.request("/download?platform=linux");
    expect(response.status).toBe(400);
    expect(response.headers.get("location")).toBeNull();
  });

  test("does not advertise or redirect to an unpublished installer", async () => {
    const app = createDesktopRoutes(
      createDesktopService({
        desktopScheme: "substrate",
        webURL: "https://app.example.test",
        windowsDownloadURL: "https://downloads.example.test/Substrate.exe",
      }),
    );
    expect(await (await app.request("/release")).json()).toEqual({
      success: true,
      data: { windowsAvailable: true, macAvailable: false, macX64Available: false },
    });
    const response = await app.request("/download?platform=mac");
    expect(response.status).toBe(404);
    expect(response.headers.get("location")).toBeNull();
    expect(await response.json()).toMatchObject({ success: false, error: { code: "NOT_FOUND" } });
  });

  test("an absent Intel release never falls back to the Apple Silicon installer", async () => {
    const app = createDesktopRoutes(
      createDesktopService({
        desktopScheme: "substrate",
        webURL: "https://app.example.test",
        macDownloadURL: artifactURL("arm64"),
      }),
    );
    expect(await (await app.request("/release")).json()).toMatchObject({
      data: { macAvailable: true, macX64Available: false },
    });
    const intel = await app.request("/download?platform=mac-x64");
    expect(intel.status).toBe(404);
    expect(intel.headers.get("location")).toBeNull();
  });
});

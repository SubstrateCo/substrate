import type { PreviewCapture } from "@substrate/contracts/interfaces";

import { bundledRenderer } from "../../transport/protocols/bundled-renderer.ts";
import { BrowserWindow, net, session } from "electron";
import { z } from "zod";

const layout = z.object({
  issues: z.array(z.string().max(500)).max(8),
  contentHeight: z.number().nonnegative(),
});

export function createPreviewCapture(origin: string, directory?: string): PreviewCapture {
  const target = new URL("/interface-preview.html", origin);
  const isolated = session.fromPartition("interface-preview", { cache: false });
  isolated.setPermissionCheckHandler(() => false);
  isolated.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
  // Only trusted local renderer assets. No app session, storage proxy or API forwarding.
  const serve = directory
    ? bundledRenderer({
        directory,
        origin: target.origin,
        backend: target.origin,
        fetchFile: (url) => net.fetch(url),
        fetchUpstream: async () => new Response(null, { status: 403 }),
      })
    : undefined;
  isolated.webRequest.onBeforeRequest((details, done) => {
    const url = new URL(details.url);
    const allowed =
      url.origin === target.origin &&
      details.method === "GET" &&
      (url.pathname === target.pathname ||
        url.pathname.startsWith("/assets/") ||
        (!serve && ["script", "stylesheet", "font"].includes(details.resourceType)));
    done({ cancel: !allowed });
  });
  if (serve) isolated.protocol.handle(target.protocol.slice(0, -1), serve);
  let active = false;
  return async (options) => {
    if (active) throw new Error("Preview busy");
    const [width, height] =
      options.viewport === "mobile" ? ([390, 844] as const) : ([1120, 760] as const);
    const win = new BrowserWindow({
      width,
      height,
      useContentSize: true,
      show: false,
      focusable: false,
      skipTaskbar: true,
      webPreferences: {
        session: isolated,
        sandbox: true,
        nodeIntegration: false,
        contextIsolation: true,
        backgroundThrottling: false,
        devTools: false,
      },
    });
    active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const contents = win.webContents;
      contents.setWindowOpenHandler(() => ({ action: "deny" }));
      contents.on("will-navigate", (event) => event.preventDefault());
      const run = async () => {
        await win.loadURL(target.href);
        if (contents.getURL() !== target.href) throw new Error("Unexpected preview location");
        // Only base64 data crosses into this fixed invocation. Never evaluate author code.
        const payload = Buffer.from(JSON.stringify(options)).toString("base64");
        const result = layout.parse(
          await contents.executeJavaScript("window.paintInterfacePreview('" + payload + "')"),
        );
        const image = await contents.capturePage(
          { x: 0, y: 0, width, height },
          { stayHidden: true },
        );
        if (image.isEmpty()) throw new Error("No preview frame");
        const jpeg = image.resize({ width, height }).toJPEG(85).toString("base64");
        if (jpeg.length > 2_000_000) throw new Error("Image too large");
        return { ...result, width, height, jpeg };
      };
      return await Promise.race([
        run(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("Preview timeout")), 10000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
      if (!win.isDestroyed()) win.destroy();
      active = false;
    }
  };
}

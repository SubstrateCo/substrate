import { previewFrame, previewOptions, type PreviewCapture } from "@substrate/contracts/interfaces";

/** No renderer session, platform bearer or redirect is ever sent to the callback. */
export function createHttpPreviewCapture(configuration: {
  url: string;
  token: string;
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
}): PreviewCapture {
  const target = new URL(configuration.url);
  const loopback = target.protocol === "http:" && target.hostname === "127.0.0.1" && !!target.port;
  const capturePath = target.pathname === "/capture" && !target.search && !target.hash;
  const credentials = target.username || target.password;
  if (!loopback || !capturePath || credentials)
    throw new Error("Invalid preview callback configuration.");
  if (!/^[A-Za-z0-9_-]{43}$/.test(configuration.token))
    throw new Error("Invalid preview callback configuration.");
  const fetchCallback = configuration.fetch ?? fetch;
  return async (options) => {
    const response = await fetchCallback(target.href, {
      method: "POST",
      headers: {
        authorization: `Bearer ${configuration.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(previewOptions.strict().parse(options)),
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) throw new Error("Native preview capture unavailable.");
    return previewFrame.parse(await response.json());
  };
}

export function configuredPreviewCapture(
  environment: NodeJS.ProcessEnv,
): PreviewCapture | undefined {
  const url = environment.SUBSTRATE_PREVIEW_CALLBACK_URL;
  const token = environment.SUBSTRATE_PREVIEW_CALLBACK_TOKEN;
  // The capability belongs to the daemon, never to a harness subprocess.
  delete environment.SUBSTRATE_PREVIEW_CALLBACK_URL;
  delete environment.SUBSTRATE_PREVIEW_CALLBACK_TOKEN;
  if (!url && !token) return undefined;
  if (!url || !token) throw new Error("Incomplete preview callback configuration.");
  return createHttpPreviewCapture({ url, token });
}

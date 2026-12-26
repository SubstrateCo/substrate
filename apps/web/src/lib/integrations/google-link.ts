import { readResult } from "@substrate/contracts/http-result";
import type { GoogleProduct } from "@substrate/contracts/integrations/google";

import { api } from "@/api/client";
import { isDesktop, windowBridge } from "@/lib/desktop/bridges";

export async function startGoogleLink(product: GoogleProduct) {
  if (isDesktop()) {
    const bridge = windowBridge();
    if (!bridge) throw new Error("Desktop Google linking is unavailable.");
    const { ticket } = await readResult(
      api.integrations.google["link-tickets"].$post({ json: { product } }),
    );
    return bridge.openGoogleLink({ ticket });
  }
  const { url } = await readResult(
    api.integrations.google["browser-link-tickets"].$post({ json: { product } }),
  );
  window.location.assign(url);
}

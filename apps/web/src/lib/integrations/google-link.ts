import type { GoogleProduct } from "@substrate/contracts/integrations/google";

import {
  createBrowserGoogleLinkTicket,
  createGoogleLinkTicket,
} from "@/api/integrations/google-link";
import { isDesktop } from "@/lib/desktop/auth";
import { windowBridge } from "@/lib/desktop/bridges";

export async function startGoogleLink(product: GoogleProduct) {
  if (isDesktop()) {
    const bridge = windowBridge();
    if (!bridge) throw new Error("Desktop Google linking is unavailable.");
    const { ticket } = await createGoogleLinkTicket({ data: { product } });
    return bridge.openGoogleLink({ ticket });
  }
  const { url } = await createBrowserGoogleLinkTicket({ data: { product } });
  window.location.assign(url);
}

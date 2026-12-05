import { googleProductScopes, type GoogleProduct } from "@substrate/contracts/integrations/google";
import {
  googleLinkReturnPath,
  type GoogleLinkOutcome,
} from "@substrate/contracts/integrations/google-link";

import { googleConsentURL } from "./google-consent";
import { authClient } from "@/api/auth/client";
import { createGoogleLinkTicket } from "@/api/integrations/google-link";
import { isDesktop } from "@/lib/desktop/auth";
import { windowBridge } from "@/lib/desktop/bridges";

async function navigateToGoogleConsent(product: GoogleProduct) {
  const returnURL = (outcome: GoogleLinkOutcome) =>
    new URL(googleLinkReturnPath(product, outcome), window.location.origin).toString();
  const result = await authClient.linkSocial({
    provider: "google",
    scopes: [...googleProductScopes[product]],
    callbackURL: returnURL("connected"),
    errorCallbackURL: returnURL("failed"),
  });
  if (result.error) throw new Error("Google link failed.");
  window.location.assign(googleConsentURL(result.data.url));
}

export async function startGoogleLink(product: GoogleProduct) {
  if (isDesktop()) {
    const bridge = windowBridge();
    if (!bridge) throw new Error("Desktop Google linking is unavailable.");
    const { ticket } = await createGoogleLinkTicket({ data: { product } });
    return bridge.openGoogleLink({ ticket });
  }
  await navigateToGoogleConsent(product);
}

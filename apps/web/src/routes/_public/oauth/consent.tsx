import { createFileRoute } from "@tanstack/react-router";

import { ConsentPage } from "@/components/external-assistants/oauth/consent-page";

/**
 * Where the OAuth provider sends a signed-in owner to allow an external assistant's app. It opens
 * in a plain browser, so it is public: the page itself checks the session.
 */
export const Route = createFileRoute("/_public/oauth/consent")({
  ssr: false,
  component: Consent,
});

function Consent() {
  // The signed request exactly as the browser received it: the router parses and re-serializes
  // search values, which would change the bytes the provider signed.
  return <ConsentPage search={window.location.search} />;
}

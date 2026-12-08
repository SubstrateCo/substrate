import { createFileRoute } from "@tanstack/react-router";

import { ConsentPage } from "@/components/external-assistants/oauth/consent-page";

/**
 * Where the OAuth provider sends a signed-in owner to allow an external assistant's app, through
 * the API's consent page, which passes the signed request as the one `oauth` parameter. It opens
 * in a plain browser, so it is public: the page itself checks the session.
 */
export const Route = createFileRoute("/_public/oauth/consent")({
  ssr: false,
  component: Consent,
});

function Consent() {
  return <ConsentPage oauth={Route.useSearch().oauth} />;
}

import { createFileRoute } from "@tanstack/react-router";

import { BrowserLoginForm } from "@/components/auth/login/browser-login-form";
import { signedRequest } from "@/lib/auth/oauth-query";

export const Route = createFileRoute("/_public/_guest/login")({ component: Login });
function Login() {
  const { redirect, email, oauth } = Route.useSearch();
  return <BrowserLoginForm redirect={redirect} email={email} oauthQuery={signedRequest(oauth)} />;
}

import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

import { readRequestStatus } from "@/api/external-assistants/oauth-requests";
import { BrowserLoginForm } from "@/components/auth/login/browser-login-form";
import { signedRequest } from "@/lib/auth/oauth-query";
import { queryKeys } from "@/queries/keys";

export const Route = createFileRoute("/_public/_guest/login")({ component: Login });
function Login() {
  const { redirect, email, oauth } = Route.useSearch();
  const request = signedRequest(oauth);
  // An assistant's connection request is checked before the owner types anything: a request the
  // provider no longer accepts must not block or mislabel a correct sign-in.
  const status = useQuery({
    queryKey: queryKeys.externalAssistantRequest(request ?? ""),
    queryFn: ({ signal }) => readRequestStatus(request ?? "", signal),
    enabled: !!request,
    retry: false,
    staleTime: Infinity,
  });
  // A failed check is treated as a refused request: the owner still signs in normally.
  const checked = status.isPending ? "checking" : (status.data?.status ?? "invalid");
  return (
    <BrowserLoginForm
      redirect={redirect}
      email={email}
      connection={request ? { request, status: checked } : undefined}
    />
  );
}

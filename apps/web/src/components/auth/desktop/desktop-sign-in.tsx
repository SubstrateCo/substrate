import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";

import { AuthFrame } from "../auth-frame";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { safeRedirect } from "@/lib/auth/navigation";
import "@/lib/desktop/bridges";
import { useDesktopSignIn } from "@/queries/auth/desktop-mutations";

export function DesktopSignIn({ redirect }: { redirect: string }) {
  const request = useDesktopSignIn();
  const client = useQueryClient();
  const router = useRouter();
  const waiting = request.isPending && !request.opening;
  return (
    <AuthFrame
      title="Sign in"
      description="Sign in securely in your browser, then return to Substrate."
    >
      {waiting && (
        <p role="status" className="text-sm text-muted-foreground">
          Finish signing in in your browser. You can open it again if you closed it.
        </p>
      )}
      <FormMessage
        error={request.error}
        errorDescription={
          request.isError
            ? "Could not complete sign-in. Please try again."
            : "Could not open sign-in. Please try again."
        }
      />
      <div className="grid grid-cols-1">
        <PendingButton
          size="lg"
          pending={request.isPending && request.opening}
          onClick={() => {
            request.mutate(undefined, {
              onSuccess: () => {
                client.clear();
                return router.navigate({ href: safeRedirect(redirect) });
              },
            });
          }}
        >
          {waiting ? "Open browser again" : "Sign in with browser"}
        </PendingButton>
      </div>
    </AuthFrame>
  );
}

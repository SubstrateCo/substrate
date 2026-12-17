import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { useAuthHref } from "@/hooks/navigation/use-auth-href";
import { confirmDiscardDrafts } from "@/lib/navigation/unsaved-drafts";
import { useSignOut } from "@/queries/auth/mutations";
import { LogOut } from "lucide-react";
import { toast } from "sonner";

export function SignOutButton({ destination }: { destination?: string }) {
  const signOut = useSignOut();
  const authHref = useAuthHref();
  async function leave() {
    if (!(await confirmDiscardDrafts("sign-out"))) return;
    const { revocationError } = await signOut.mutateAsync();
    if (revocationError)
      toast.warning("Signed out on this device. Could not confirm server sign-out.");
    window.location.assign(authHref("/login", destination ?? "/messages"));
  }
  return (
    <PendingButton
      variant="ghost"
      pending={signOut.isPending}
      onClick={() =>
        void leave().catch((error: Error) =>
          toast.error(actionErrorMessage(error, "We couldn't sign you out. Please try again.")),
        )
      }
    >
      <LogOut aria-hidden="true" />
      Sign out
    </PendingButton>
  );
}

import { actionErrorMessage } from "@substrate/contracts/results/action-message";

import { PendingButton } from "../../feedback/actions/pending-button";
import { useAuthHref } from "@/hooks/use-auth-href";
import { leaveDocument } from "@/lib/navigation/unsaved-drafts";
import { useSignOut } from "@/queries/auth/mutations";
import { LogOut } from "lucide-react";
import { toast } from "sonner";

export function SignOutButton({ destination }: { destination?: string }) {
  const signOut = useSignOut();
  const authHref = useAuthHref();
  return (
    <PendingButton
      variant="ghost"
      pending={signOut.isPending}
      onClick={() =>
        void leaveDocument(authHref("/login", destination ?? "/messages"), async () => {
          const { revocationError } = await signOut.mutateAsync();
          if (revocationError)
            toast.warning("Signed out on this device. Could not confirm server sign-out.");
        }).catch((error: Error) =>
          toast.error(actionErrorMessage(error, "We couldn't sign you out. Please try again.")),
        )
      }
    >
      <LogOut aria-hidden="true" />
      Sign out
    </PendingButton>
  );
}

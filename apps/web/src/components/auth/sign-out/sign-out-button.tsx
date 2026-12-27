import { useQueryClient } from "@tanstack/react-query";

import { PendingButton } from "@/components/feedback/actions/pending-button";
import { useAuthHref } from "@/hooks/navigation/use-auth-href";
import { confirmDiscardDrafts } from "@/lib/navigation/unsaved-drafts";
import { useSignOut } from "@/queries/auth/mutations";
import { sessionQueryOptions } from "@/queries/auth/session";
import { LogOut } from "lucide-react";
import { toast } from "sonner";

export function SignOutButton({ destination }: { destination?: string }) {
  const signOut = useSignOut();
  const authHref = useAuthHref();
  const client = useQueryClient();
  async function leave() {
    const user = client.getQueryData(sessionQueryOptions().queryKey)?.user;
    const account = user ? `${user.name} (${user.email})` : undefined;
    if (!(await confirmDiscardDrafts("sign-out", account))) return;
    try {
      const { revocationError } = await signOut.mutateAsync();
      if (revocationError)
        toast.warning("Signed out on this device. Could not confirm server sign-out.");
      window.location.assign(authHref("/login", destination ?? "/messages"));
    } catch {
      // The mutation reports the error and leaves the current account open.
    }
  }
  return (
    <PendingButton variant="ghost" pending={signOut.isPending} onClick={() => void leave()}>
      <LogOut aria-hidden="true" />
      Sign out
    </PendingButton>
  );
}

import { Link } from "@tanstack/react-router";

import type { ReactNode } from "react";

import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { Button } from "@/components/ui/button";
import { LogOut } from "lucide-react";

export function AdminShell({
  email,
  pending,
  error,
  onSignOut,
  children,
}: {
  email: string;
  pending: boolean;
  error: Error | null;
  onSignOut: () => void;
  children: ReactNode;
}) {
  return (
    <div className="flex h-dvh flex-col bg-background text-foreground [&_[data-slot=button]]:min-h-11 [&_[data-slot=input]]:min-h-11 sm:[&_[data-slot=button]]:min-h-0 sm:[&_[data-slot=input]]:min-h-0">
      <header className="grid shrink-0 grid-cols-2 items-center gap-x-4 gap-y-1 border-b bg-surface px-4 py-3 sm:flex sm:gap-4 sm:px-6">
        <Button asChild variant="ghost">
          <Link to="/">Substrate admin</Link>
        </Button>
        <Button asChild variant="ghost">
          <Link to="/feature-flags">Feature flags</Link>
        </Button>
        <span className="col-span-2 row-start-2 truncate text-sm text-muted-foreground sm:ml-auto">
          {email}
        </span>
        <PendingButton
          className="col-start-2 row-start-1 justify-self-end"
          variant="outline"
          size="sm"
          onClick={onSignOut}
          pending={pending}
        >
          <LogOut aria-hidden="true" />
          Sign out
        </PendingButton>
      </header>
      <FormMessage error={error} />
      <main className="flex min-h-0 flex-1 flex-col">{children}</main>
    </div>
  );
}

import { Link } from "@tanstack/react-router";

import type { ReactNode } from "react";

import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { Button } from "@/components/ui/button";
import { ControlTarget } from "@/components/ui/control-target";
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
    <ControlTarget asChild mode="mobile">
      <div className="flex h-dvh flex-col bg-background text-foreground">
        <header className="grid shrink-0 grid-cols-2 items-center gap-x-4 gap-y-1 border-b bg-surface px-4 py-3 sm:flex sm:gap-4 sm:px-6">
          <Button asChild variant="ghost">
            <Link to="/">Substrate admin</Link>
          </Button>
          <Button asChild variant="ghost">
            <Link to="/users">Users</Link>
          </Button>
          <Button asChild variant="ghost">
            <Link to="/feature-flags">Feature flags</Link>
          </Button>
          <span className="col-span-2 row-start-2 truncate text-sm text-muted-foreground sm:ml-auto">
            {email}
          </span>
          <div className="col-start-2 row-start-1 flex shrink-0 justify-self-end">
            <PendingButton variant="outline" size="sm" onClick={onSignOut} pending={pending}>
              <LogOut aria-hidden="true" data-icon="inline-start" />
              Sign out
            </PendingButton>
          </div>
        </header>
        <FormMessage error={error} />
        <main className="flex min-h-0 flex-1 flex-col">{children}</main>
      </div>
    </ControlTarget>
  );
}

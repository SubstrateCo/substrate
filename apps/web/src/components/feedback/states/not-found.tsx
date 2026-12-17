import type { ReactNode } from "react";

import { AuthFrame } from "../../auth/auth-frame";
import { NonWorkspaceLayout } from "../../theme/non-workspace-layout";
import { Button } from "@/components/ui/button";

export function NotFound({ homeLink }: { homeLink: ReactNode }) {
  return (
    <NonWorkspaceLayout>
      <AuthFrame
        title="Page not found"
        description="This page may have moved, or the link may be wrong."
      >
        <div className="grid min-w-0 grid-cols-1">
          <Button asChild size="lg">
            {homeLink}
          </Button>
        </div>
      </AuthFrame>
    </NonWorkspaceLayout>
  );
}

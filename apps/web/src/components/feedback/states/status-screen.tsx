import type { ReactNode } from "react";

import { AuthFrame } from "../../auth/auth-frame";
import { NonWorkspaceLayout } from "../../theme/non-workspace-layout";

export function StatusScreen({
  title,
  description,
  action,
}: {
  title: string;
  description: ReactNode;
  action: ReactNode;
}) {
  return (
    <NonWorkspaceLayout>
      <AuthFrame title={title} description={description}>
        <div className="grid min-w-0 grid-cols-1">{action}</div>
      </AuthFrame>
    </NonWorkspaceLayout>
  );
}

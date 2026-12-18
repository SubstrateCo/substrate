import type { ReactNode } from "react";

import { ThemeControl } from "./theme-control";
import { ControlTarget } from "@/components/ui/control-target";

export function NonWorkspaceLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <ControlTarget asChild mode="auth">
        <main className="fixed inset-0 overflow-y-auto bg-background">{children}</main>
      </ControlTarget>
      <div className="fixed top-4 right-4 z-40" data-theme-control>
        <ThemeControl iconOnly />
      </div>
    </>
  );
}

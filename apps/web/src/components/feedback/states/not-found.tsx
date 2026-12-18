import type { ReactNode } from "react";

import { StatusScreen } from "./status-screen";
import { Button } from "@/components/ui/button";

export function NotFound({ homeLink }: { homeLink: ReactNode }) {
  return (
    <StatusScreen
      title="Page not found"
      description="This page may have moved, or the link may be wrong."
      action={
        <Button asChild size="lg">
          {homeLink}
        </Button>
      }
    />
  );
}

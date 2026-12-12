import { Link } from "@tanstack/react-router";

import { AuthFrame } from "@/components/auth/auth-frame";
import { ContentNotice } from "@/components/feedback/content-notice";
import { Button } from "@/components/ui/button";
import { Share2 } from "lucide-react";

export function ShareUnavailable({ description }: { description?: string }) {
  return (
    <AuthFrame title="Share to Substrate">
      <ContentNotice
        variant="compact"
        icon={Share2}
        title="Couldn’t open this share"
        description={
          description ??
          "Try sharing a link, text, or up to 10 files (20 MiB total). Pending shares expire after one hour. If storage is full, finish or cancel a pending share first."
        }
        action={
          <Button asChild variant="outline">
            <Link to="/messages">Open Substrate</Link>
          </Button>
        }
      />
    </AuthFrame>
  );
}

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
          "Share a link or up to 20,000 characters of text again. Pending shares expire after one hour. Files are not supported yet. If storage is full, finish or cancel a pending share first."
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

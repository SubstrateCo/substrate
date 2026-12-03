import { recognizeUrl } from "@substrate/contracts/urls";

import { useState, type ReactNode } from "react";

import { LinkPreview } from "./link-preview";
import { Button } from "@/components/ui/button";

export function StandaloneLink({ href, children }: { href: string; children: ReactNode }) {
  const [hidden, setHidden] = useState(false);
  const link = recognizeUrl(href);
  if (!link || link.provider === "web" || hidden) return <p>{children}</p>;
  return (
    <div className="not-typeset">
      <LinkPreview link={link} />
      <Button variant="ghost" size="xs" onClick={() => setHidden(true)}>
        Hide preview
      </Button>
    </div>
  );
}

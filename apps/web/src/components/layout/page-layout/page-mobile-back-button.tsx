import { useContext } from "react";

import { PageLayoutContext } from "./page-layout-context";
import { Button } from "@/components/ui/button";
import { ArrowLeft } from "lucide-react";

/** On phones, returns from the content to the page's sidebar list. Hidden on wider screens. */
export function PageMobileBackButton({ label }: { label: string }) {
  const onBack = useContext(PageLayoutContext)?.onMobileBack;
  if (!onBack) return null;
  return (
    <span className="-ml-2 inline-grid min-w-11 shrink-0 grid-cols-1 md:hidden">
      <Button variant="ghost" size="selection" aria-label={label} onClick={onBack}>
        <ArrowLeft aria-hidden="true" className="size-5" />
      </Button>
    </span>
  );
}

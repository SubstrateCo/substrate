import { useContext } from "react";

import { PageLayoutContext } from "./page-layout-context";
import { Button } from "@/components/ui/button";
import { ArrowLeft } from "lucide-react";

/** On phones, returns from the content to the page's sidebar list. Hidden on wider screens. */
export function MobileBackButton({ label }: { label: string }) {
  const onBack = useContext(PageLayoutContext)?.onMobileBack;
  if (!onBack) return null;
  return (
    <Button
      variant="ghost"
      size="selection"
      className="-ml-2 min-w-11 md:hidden"
      aria-label={label}
      onClick={onBack}
    >
      <ArrowLeft aria-hidden="true" className="size-5" />
    </Button>
  );
}

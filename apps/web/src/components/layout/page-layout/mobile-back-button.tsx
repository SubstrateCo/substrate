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
      size="icon-sm"
      className="-ml-2 md:hidden"
      aria-label={label}
      onClick={onBack}
    >
      <ArrowLeft aria-hidden="true" />
    </Button>
  );
}

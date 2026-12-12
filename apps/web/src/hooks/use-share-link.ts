import { useRouter } from "@tanstack/react-router";

import type { RecordLink } from "@/lib/navigation/record-links";
import { toast } from "sonner";

export function useShareLink() {
  const router = useRouter();
  if (!("share" in navigator)) return;
  return async (target: RecordLink, failure: string) => {
    try {
      const { href } = router.buildLocation(target);
      await navigator.share({ url: new URL(href, window.location.origin).href });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      toast.error(failure);
    }
  };
}

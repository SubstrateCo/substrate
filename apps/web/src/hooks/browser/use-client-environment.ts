import { useMediaQuery } from "@/hooks/media/use-media-query";
import { getClientEnvironment } from "@/lib/browser/client-environment";
import type { ClientDisplayMode } from "@/lib/browser/client-environment";

export function useClientEnvironment() {
  const standalone = useMediaQuery("(display-mode: standalone)");
  const fullscreen = useMediaQuery("(display-mode: fullscreen)");
  let displayMode: ClientDisplayMode = "browser";
  if (standalone) displayMode = "standalone";
  if (fullscreen) displayMode = "fullscreen";
  return getClientEnvironment(displayMode);
}

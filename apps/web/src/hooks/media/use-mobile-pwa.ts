import { useMediaQuery, usePhone } from "./use-media-query";
import { isDesktop } from "@/lib/desktop/bridges";

export function useMobilePwa() {
  const phone = usePhone();
  const standalone = useMediaQuery("(display-mode: standalone)");
  return phone && standalone && !isDesktop();
}

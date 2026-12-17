import { useMediaQuery } from "./use-media-query";

export function useCoarsePointer() {
  return useMediaQuery("(pointer: coarse)");
}

import { useMediaQuery } from "./use-media-query";

const widths = {
  sm: "(width >= 40rem)",
  md: "(width >= 48rem)",
  lg: "(width >= 64rem)",
} as const;

export function useMinWidth(breakpoint: keyof typeof widths) {
  return useMediaQuery(widths[breakpoint]);
}

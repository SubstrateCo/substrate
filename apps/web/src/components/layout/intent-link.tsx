import { Link, type LinkComponentProps } from "@tanstack/react-router";

import { useNavigationPrefetch, type NavigationIntent } from "./use-navigation-prefetch";

/** Explicit, access-resolved targets share one speculative data budget. */
export function IntentLink({
  intent,
  onMouseEnter,
  onMouseLeave,
  onFocus,
  onBlur,
  onClick,
  ...props
}: Omit<LinkComponentProps, "preload" | "preloadDelay"> & {
  intent: NavigationIntent;
}) {
  const prefetch = useNavigationPrefetch(
    intent.organizationId,
    intent.kind,
    intent.id,
    (intent.enabled ?? true) &&
      (!props.target || props.target === "_self") &&
      (props.download === undefined || props.download === false),
  );
  return (
    <Link
      {...props}
      {...prefetch}
      onMouseEnter={(event) => {
        onMouseEnter?.(event);
        if (!event.defaultPrevented && !event.buttons) prefetch.onMouseEnter();
      }}
      onMouseLeave={(event) => {
        onMouseLeave?.(event);
        prefetch.onMouseLeave();
      }}
      onFocus={(event) => {
        onFocus?.(event);
        if (!event.defaultPrevented) prefetch.onFocus();
      }}
      onBlur={(event) => {
        onBlur?.(event);
        prefetch.onBlur();
      }}
      onClick={(event) => {
        onClick?.(event);
        const modified = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
        if (event.defaultPrevented || event.button !== 0 || modified) return;
        const target = event.currentTarget.target;
        if (target && target !== "_self") return;
        if (!event.currentTarget.hasAttribute("download")) prefetch.onClick();
      }}
    />
  );
}

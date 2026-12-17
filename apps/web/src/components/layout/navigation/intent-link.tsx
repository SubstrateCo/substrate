import { Link, type LinkComponentProps } from "@tanstack/react-router";

import { useNavigationPrefetch } from "./use-navigation-prefetch";
import type { NavigationIntent } from "@/queries/navigation/intent-prefetch";

/** Explicit, access-resolved targets share one speculative data budget. */
type IntentLinkProps = Omit<LinkComponentProps, "preload" | "preloadDelay"> & {
  intent?: NavigationIntent;
  /** A command-menu selection can express intent while focus stays in its input. */
  active?: boolean;
};

export function IntentLink({ intent, active, ...props }: IntentLinkProps) {
  if (!intent) return <Link {...props} preload={false} />;
  return <PrefetchedLink {...props} intent={intent} active={active} />;
}

function PrefetchedLink({
  intent,
  active,
  onMouseEnter,
  onMouseLeave,
  onFocus,
  onBlur,
  onClick,
  ...props
}: IntentLinkProps & { intent: NavigationIntent }) {
  const prefetch = useNavigationPrefetch(
    intent.organizationId,
    intent.kind,
    intent.id,
    (intent.enabled ?? true) &&
      (!props.target || props.target === "_self") &&
      (props.download === undefined || props.download === false),
    active,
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

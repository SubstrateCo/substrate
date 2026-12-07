import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

/**
 * A link inside running text, as the web `AuthLink`: medium foreground words. Nest it in a `Text`.
 * The muted variant is the quiet "Forgot password?" beside a label.
 */
export function AuthLink({
  label,
  muted = false,
  onPress,
}: {
  label: string;
  muted?: boolean;
  onPress: () => void;
}) {
  return (
    <Text
      role="link"
      onPress={onPress}
      className={cn(
        muted ? "text-xs text-muted-foreground" : "text-sm font-medium text-foreground",
      )}
    >
      {label}
    </Text>
  );
}

/** A line of text with a link at its end, such as "New to Substrate? Create account". */
export function AuthLinkLine({
  text,
  link,
  onPress,
}: {
  text: string;
  link: string;
  onPress: () => void;
}) {
  return (
    <Text className="text-center text-sm text-muted-foreground">
      {`${text} `}
      <AuthLink label={link} onPress={onPress} />
    </Text>
  );
}

/** An account action in the frame's header, such as "Workspaces" or "Sign out". */
export function AuthNavButton({
  children,
  onPress,
  disabled,
  accessibilityLabel,
}: {
  children: ReactNode;
  onPress: () => void;
  disabled?: boolean;
  accessibilityLabel?: string;
}) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className="min-h-9 px-2.5"
      disabled={disabled}
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
    >
      {children}
    </Button>
  );
}

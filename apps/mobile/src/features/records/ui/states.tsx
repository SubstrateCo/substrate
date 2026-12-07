import type { ReactNode } from "react";
import { View } from "react-native";

import { errorText, isAccessError } from "../format";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Skeleton } from "@/components/ui/skeleton";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { AlertCircle, CircleAlert, Inbox, Lock, RefreshCw } from "lucide-react-native";
import type { LucideIcon } from "lucide-react-native";

/** The web `LoadingState variant="list"`: a 36dp avatar, two short lines, and a trailing control. */
export function LoadingRows({ rows = 3, label }: { rows?: number; label: string }) {
  return (
    <View accessibilityRole="progressbar" accessibilityLabel={label} className="gap-2 px-1 py-2">
      {Array.from({ length: rows }, (_, index) => (
        <View key={index} className="flex-row items-center gap-3 p-3">
          <Skeleton className="size-9" />
          <View className="min-w-0 flex-1 gap-2">
            <Skeleton className={cn("h-3", index % 2 === 0 ? "w-2/5" : "w-1/3")} />
            <Skeleton className="h-3 w-3/4" />
          </View>
          <Skeleton className="h-7 w-16" />
        </View>
      ))}
    </View>
  );
}

/** The web `Empty` media: the icon in a 32dp muted tile. */
function NoticeMedia({ icon, error = false }: { icon: LucideIcon; error?: boolean }) {
  return (
    <View className="mb-2 size-8 items-center justify-center rounded-lg bg-muted">
      <Icon as={icon} className={cn("size-4", error ? "text-destructive" : "text-foreground")} />
    </View>
  );
}

/** The web `ContentNotice` pane: media, a 14px medium title, the description, then the action. */
export function EmptyState({
  title,
  description,
  icon = Inbox,
  action,
}: {
  title: string;
  description?: string;
  icon?: LucideIcon;
  action?: ReactNode;
}) {
  return (
    <View className="items-center gap-4 p-6" accessibilityRole="summary">
      <View className="items-center gap-2">
        <NoticeMedia icon={icon} />
        <Text className="text-center text-sm font-medium">{title}</Text>
        {description ? (
          <Text className="text-center text-sm leading-[22.75px] text-muted-foreground">
            {description}
          </Text>
        ) : null}
      </View>
      {action ? <View className="items-center gap-2.5">{action}</View> : null}
    </View>
  );
}

/**
 * The web `ErrorState`: the pane notice with the error media and an outline `sm` Try again, or
 * the inline variant (a line of destructive text and a `link` `xs` Try again) when `compact`.
 */
export function ErrorState({
  error,
  noun,
  onRetry,
  compact = false,
}: {
  error: unknown;
  noun: string;
  onRetry?: () => void;
  compact?: boolean;
}) {
  const failure = error instanceof Error ? error : null;
  const access = isAccessError(failure);
  const message = errorText(failure, `Couldn't load ${noun}.`);
  if (compact)
    return (
      <View className="flex-row flex-wrap items-center gap-x-2 px-4 py-2" accessibilityRole="alert">
        <Text className="text-sm text-destructive">{message}</Text>
        {onRetry && !access ? (
          <Button
            variant="link"
            size="xs"
            className="-mx-2"
            onPress={onRetry}
            accessibilityLabel={`Retry ${noun}`}
          >
            <Text>Try again</Text>
          </Button>
        ) : null}
      </View>
    );
  return (
    <View className="items-center gap-4 p-6" accessibilityRole="alert">
      <View className="items-center gap-2">
        <NoticeMedia icon={access ? Lock : CircleAlert} error={!access} />
        <Text className="text-center text-sm font-medium">{message}</Text>
      </View>
      {onRetry && !access ? (
        <Button variant="outline" size="sm" onPress={onRetry}>
          <Icon as={RefreshCw} />
          <Text>Try again</Text>
        </Button>
      ) : null}
    </View>
  );
}
export function Notice({ icon = Lock, children }: { icon?: LucideIcon; children: string }) {
  return (
    <View className="flex-row items-center gap-2 border-b border-border bg-muted/50 px-4 py-2">
      <Icon as={icon} className="size-3.5 text-muted-foreground" />
      <Text className="flex-1 text-xs text-muted-foreground">{children}</Text>
    </View>
  );
}

export function MutationError({ error }: { error: unknown }) {
  if (!error) return null;
  const failure = error instanceof Error ? error : null;
  return (
    <View
      accessibilityRole="alert"
      className="flex-row items-center gap-2 rounded-md bg-destructive/10 px-3 py-2"
    >
      <Icon as={AlertCircle} className="size-4 text-destructive" />
      <Text className="flex-1 text-sm text-destructive">
        {errorText(failure, "Couldn't save. Try again.")}
      </Text>
    </View>
  );
}

export function ShowMoreButton({
  query,
  label,
}: {
  query: { hasNextPage: boolean; isFetchingNextPage: boolean; fetchNextPage: () => void };
  label: string;
}) {
  if (!query.hasNextPage) return null;
  return (
    <Button
      variant="ghost"
      disabled={query.isFetchingNextPage}
      onPress={() => query.fetchNextPage()}
    >
      <Text>{label}</Text>
    </Button>
  );
}

export function SectionQuery({
  pending,
  error,
  noun,
  onRetry,
  emptyText,
  children,
}: {
  pending: boolean;
  error: Error | null;
  noun: string;
  onRetry: () => void;
  emptyText: string | null;
  children: ReactNode;
}) {
  if (pending) return <LoadingRows rows={2} label={`Loading ${noun}`} />;
  if (error) return <ErrorState compact error={error} noun={noun} onRetry={onRetry} />;
  if (emptyText)
    return <Text className="px-4 py-3 text-sm text-muted-foreground">{emptyText}</Text>;
  return <>{children}</>;
}

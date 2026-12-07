import { useEffect, useRef } from "react";
import { ScrollView, View } from "react-native";

import { haptic } from "@/components/ui/haptics";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import { searchKindLabels, type SearchKind } from "@/features/search/workspace-search";
import { cn } from "@/lib/utils";

/**
 * The search type tabs, as the web `TabsList` on phones: one row that scrolls sideways when the
 * tabs do not fit, and keeps the chosen tab in view.
 */
export function SearchKindTabs({
  kinds,
  value,
  onChange,
}: {
  kinds: SearchKind[];
  value: SearchKind;
  onChange: (kind: SearchKind) => void;
}) {
  const scroll = useRef<ScrollView>(null);
  const offsets = useRef<Partial<Record<SearchKind, number>>>({});
  useEffect(() => {
    const x = offsets.current[value];
    if (x !== undefined) scroll.current?.scrollTo({ x: Math.max(0, x - 16), animated: true });
  }, [value]);
  return (
    <ScrollView
      ref={scroll}
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      contentContainerClassName="p-2"
    >
      <View
        role="tablist"
        accessibilityLabel="Search type"
        className="flex-row rounded-lg bg-muted p-0.5"
      >
        {kinds.map((kind) => {
          const selected = kind === value;
          return (
            <Pressable
              key={kind}
              role="tab"
              pressScale={false}
              accessibilityState={{ selected }}
              onLayout={(event) => {
                offsets.current[kind] = event.nativeEvent.layout.x;
              }}
              onPress={() => {
                if (selected) return;
                haptic("selection");
                onChange(kind);
              }}
              className={cn(
                "min-h-11 min-w-11 items-center justify-center rounded-md px-3",
                selected && "bg-background shadow-sm",
              )}
            >
              <Text
                className={cn(
                  "text-sm font-medium",
                  selected ? "text-foreground" : "text-muted-foreground",
                )}
              >
                {searchKindLabels[kind]}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </ScrollView>
  );
}

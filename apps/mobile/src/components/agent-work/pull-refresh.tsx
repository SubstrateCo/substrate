import { useState } from "react";
import { RefreshControl } from "react-native";

import { useTheme } from "@/theme/provider";

/**
 * Pull to refresh that spins only for the pull itself, not for background reads that realtime
 * hints start.
 */
export function usePullRefresh<T>(read: () => Promise<T>) {
  const [refreshing, setRefreshing] = useState(false);
  const { colors } = useTheme();
  return (
    <RefreshControl
      refreshing={refreshing}
      tintColor={colors["muted-foreground"]}
      colors={[colors.primary]}
      progressBackgroundColor={colors.surface}
      onRefresh={() => {
        setRefreshing(true);
        void read().finally(() => setRefreshing(false));
      }}
    />
  );
}

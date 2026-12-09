import { useQueryClient } from "@tanstack/react-query";

import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { ActivityIndicator, AppState, Modal, View } from "react-native";

import { mobileCompatibility } from "@/api/compatibility";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { addNetworkStateListener } from "expo-network";
import { SafeAreaView } from "react-native-safe-area-context";

export function CompatibilityGate({ children }: { children: ReactNode }) {
  const state = useSyncExternalStore(
    mobileCompatibility.subscribe,
    mobileCompatibility.getSnapshot,
    mobileCompatibility.getSnapshot,
  );
  const client = useQueryClient();
  const [mounted, setMounted] = useState(false);
  if (state.status === "ready" && !mounted) setMounted(true);
  useEffect(() => {
    void mobileCompatibility.check();
    let active = AppState.currentState === "active";
    let online: boolean | undefined;
    const appSubscription = AppState.addEventListener("change", (next) => {
      const returning = !active && next === "active";
      active = next === "active";
      if (returning && online !== false) void mobileCompatibility.check();
    });
    const networkSubscription = addNetworkStateListener((next) => {
      const connected = next.isConnected === true && next.isInternetReachable !== false;
      const returning = online === false && connected;
      online = connected;
      if (returning && active) void mobileCompatibility.check();
    });
    return () => {
      appSubscription.remove();
      networkSubscription.remove();
    };
  }, []);
  useEffect(() => {
    if (state.status !== "ready") void client.cancelQueries();
  }, [client, state.status]);
  const ready = state.status === "ready";
  let title = "Checking app compatibility";
  let body = "Please wait before signing in or opening your workspace.";
  if (state.status === "incompatible") {
    title = "App update required";
    body =
      "This app cannot work with the server. Install the latest Substrate app from the source that provided your current app, then reopen it. If no update is available, contact your workspace administrator. Your local data has not been cleared.";
  } else if (state.status === "unreachable") {
    title = "Cannot reach the server";
    body =
      "Connect to the internet and check again. A failed connection does not mean your app is out of date.";
  }
  return (
    <View className="flex-1">
      <View
        className="flex-1"
        style={{ opacity: ready ? 1 : 0 }}
        pointerEvents={ready ? "auto" : "none"}
        importantForAccessibility={ready ? "auto" : "no-hide-descendants"}
        accessibilityElementsHidden={!ready}
      >
        {mounted ? children : null}
      </View>
      {!ready ? (
        <Modal visible animationType="none" onRequestClose={() => {}}>
          <SafeAreaView className="flex-1 bg-background">
            <View className="flex-1 justify-center gap-4 px-6">
              <Text className="text-2xl font-semibold">{title}</Text>
              <Text className="text-muted-foreground">{body}</Text>
              {state.checking ? (
                <ActivityIndicator accessibilityLabel="Checking app compatibility" />
              ) : (
                <Button className="self-start" onPress={() => void mobileCompatibility.check()}>
                  <Text>Check again</Text>
                </Button>
              )}
            </View>
          </SafeAreaView>
        </Modal>
      ) : null}
    </View>
  );
}

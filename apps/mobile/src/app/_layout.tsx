import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { useState } from "react";

import { AuthProvider } from "@/auth/provider";
import { AppErrorScreen } from "@/components/layout/error-screen";
import { queryDefaults } from "@/queries/defaults";
import { MobileThemeProvider } from "@/theme";
import { BottomSheetModalProvider } from "@gorhom/bottom-sheet";
import { Stack, type ErrorBoundaryProps } from "expo-router";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { SafeAreaProvider } from "react-native-safe-area-context";

export function ErrorBoundary(props: ErrorBoundaryProps) {
  return <AppErrorScreen {...props} />;
}

export default function RootLayout() {
  const [client] = useState(() => new QueryClient({ defaultOptions: queryDefaults }));

  return (
    <GestureHandlerRootView className="flex-1">
      <KeyboardProvider>
        <SafeAreaProvider>
          <QueryClientProvider client={client}>
            <MobileThemeProvider>
              <BottomSheetModalProvider>
                <AuthProvider>
                  <Stack screenOptions={{ headerShown: false, animation: "slide_from_right" }} />
                </AuthProvider>
              </BottomSheetModalProvider>
            </MobileThemeProvider>
          </QueryClientProvider>
        </SafeAreaProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}

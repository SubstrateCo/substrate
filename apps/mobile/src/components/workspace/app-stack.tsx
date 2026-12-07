import type { AppId } from "@substrate/contracts/apps";

import { Platform } from "react-native";

import { AppAvailability } from "./app-availability";
import { useWorkspace } from "@/features/workspace/context";
import { drillInAnimation } from "@/features/workspace/motion";
import { Stack } from "expo-router";
import { useReducedMotion } from "react-native-reanimated";

/**
 * One app's native stack: its start screen, then conversations, threads and records pushed on
 * top with the drill-in animation and swipe-back. Its state stays while the person uses other
 * tabs, so the app reopens where they left it. An app the workspace turned off shows why instead.
 */
export function AppStack({ app }: { app?: AppId }) {
  const { userId, organizationId } = useWorkspace();
  const reduceMotion = useReducedMotion();
  const stack = (
    <Stack
      screenOptions={{
        headerShown: false,
        animation: drillInAnimation(Platform.OS, reduceMotion),
        gestureEnabled: true,
      }}
    />
  );
  if (!app) return stack;
  return (
    <AppAvailability app={app} scope={{ userId, organizationId }}>
      {stack}
    </AppAvailability>
  );
}

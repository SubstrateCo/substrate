import { Platform } from "react-native";

import { MeetingCallProvider } from "@/components/meetings/call-provider";
import { WorkspaceGate } from "@/components/workspace/workspace-gate";
import { useWorkspace } from "@/features/workspace/context";
import { drillInAnimation } from "@/features/workspace/motion";
import { Stack } from "expo-router";
import { useReducedMotion } from "react-native-reanimated";

export const unstable_settings = { initialRouteName: "(tabs)" };

/** A new workspace starts fresh: no screen of the previous one stays in any tab. */
function WorkspaceStack() {
  const { userId, organizationId } = useWorkspace();
  const reduceMotion = useReducedMotion();
  return (
    <Stack
      key={`${userId}:${organizationId}`}
      screenOptions={{ headerShown: false, animation: drillInAnimation(Platform.OS, reduceMotion) }}
    >
      <Stack.Screen name="(tabs)" />
      <Stack.Screen
        name="search"
        options={{
          presentation: "modal",
          animation: reduceMotion ? "none" : "slide_from_bottom",
        }}
      />
    </Stack>
  );
}

export default function WorkspaceLayout() {
  return (
    <WorkspaceGate>
      <MeetingCallProvider>
        <WorkspaceStack />
      </MeetingCallProvider>
    </WorkspaceGate>
  );
}

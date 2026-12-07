import { AppStack } from "@/components/workspace/app-stack";

export const unstable_settings = { initialRouteName: "index" };

export default function CalendarLayout() {
  return <AppStack app="calendar" />;
}

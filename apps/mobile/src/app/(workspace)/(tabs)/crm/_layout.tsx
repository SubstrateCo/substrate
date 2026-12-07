import { AppStack } from "@/components/workspace/app-stack";

export const unstable_settings = { initialRouteName: "index" };

export default function CrmLayout() {
  return <AppStack app="crm" />;
}

import { AppPlaceholder } from "./app-placeholder";
import { organizationSettingsSections, userSettingsSections } from "@/features/workspace/routes";
import { firstParam } from "@/lib/navigation";
import { useLocalSearchParams } from "expo-router";
import { Settings } from "lucide-react-native";

type Section =
  | (typeof userSettingsSections)[number]
  | (typeof organizationSettingsSections)[number];
const titles = {
  invitations: "Invitations",
  media: "Media",
  notifications: "Notifications",
  preferences: "Preferences",
  apps: "Apps",
  conversations: "Conversations",
  members: "Members",
  sharing: "Sharing",
} satisfies Record<Section, string>;

/** Account settings, the start of the Settings stack. */
export function UserSettingsRoute() {
  return <AppPlaceholder title="Settings" icon={Settings} />;
}

export function OrganizationSettingsRoute() {
  return <AppPlaceholder title="Workspace settings" icon={Settings} back />;
}

function SectionRoute({ sections }: { sections: readonly Section[] }) {
  const value = firstParam(useLocalSearchParams<{ section: string }>().section);
  const section = sections.find((item) => item === value);
  return <AppPlaceholder title={section ? titles[section] : "Settings"} icon={Settings} back />;
}

export function UserSettingsSectionRoute() {
  return <SectionRoute sections={userSettingsSections} />;
}

export function OrganizationSettingsSectionRoute() {
  return <SectionRoute sections={organizationSettingsSections} />;
}

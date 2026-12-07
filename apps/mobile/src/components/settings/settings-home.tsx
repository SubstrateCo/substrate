import { SettingsPage } from "./settings-page";
import { SettingsRow, SettingsSection } from "@/components/ui/settings-list";
import { useOrganizationAdmin } from "@/features/organizations/use-organization-admin";
import { useWorkspace } from "@/features/workspace/context";
import { asHref } from "@/features/workspace/routes";
import { router } from "expo-router";
import {
  Archive,
  Bell,
  Blocks,
  Building2,
  Globe,
  Mail,
  Send,
  SlidersHorizontal,
  UserRound,
  Users,
  Video,
  type LucideIcon,
} from "lucide-react-native";

type Item = { href: string; label: string; icon: LucideIcon };

const accountItems: Item[] = [
  { href: "/settings/user/profile", label: "Profile", icon: UserRound },
  { href: "/settings/user/preferences", label: "Preferences", icon: SlidersHorizontal },
  { href: "/settings/user/media", label: "Audio & video", icon: Video },
  { href: "/settings/user/notifications", label: "Notifications", icon: Bell },
  { href: "/settings/user/invitations", label: "Your invitations", icon: Mail },
];

const adminItems: Item[] = [
  { href: "/settings/organization/apps", label: "Apps", icon: Blocks },
  { href: "/settings/organization", label: "General", icon: Building2 },
  { href: "/settings/organization/members", label: "Members", icon: Users },
  { href: "/settings/organization/invitations", label: "Invitations", icon: Send },
  { href: "/settings/organization/conversations", label: "Resources", icon: Archive },
  { href: "/settings/organization/sharing", label: "External collaboration", icon: Globe },
];

const memberItems: Item[] = [{ href: "/settings/organization/apps", label: "Apps", icon: Blocks }];

/**
 * The start of Settings: the web settings navigation as a native list. Account settings, then
 * the workspace's settings, which only owners and admins see beyond Apps.
 */
export function SettingsHome() {
  const workspace = useWorkspace();
  const admin = useOrganizationAdmin(workspace.organizationId);
  const organizationItems = admin.allowed ? adminItems : memberItems;
  const open = (href: string) => router.push(asHref(href));
  return (
    <SettingsPage title="Settings" back={false}>
      <SettingsSection title="Account">
        {accountItems.map((item) => (
          <SettingsRow
            key={item.href}
            label={item.label}
            icon={item.icon}
            onPress={() => open(item.href)}
          />
        ))}
      </SettingsSection>
      <SettingsSection title={workspace.name || "Organization"}>
        {organizationItems.map((item) => (
          <SettingsRow
            key={item.href}
            label={item.label}
            icon={item.icon}
            disabled={admin.isPending && item.href !== "/settings/organization/apps"}
            onPress={() => open(item.href)}
          />
        ))}
      </SettingsSection>
    </SettingsPage>
  );
}

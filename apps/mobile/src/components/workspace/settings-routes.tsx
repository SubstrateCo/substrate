import { AppPlaceholder } from "./app-placeholder";
import { ScreenHeader, WorkspaceScreen } from "./screen";
import { OrganizationAppsSettings } from "@/components/organizations/settings/organization-apps";
import { OrganizationGeneralSettings } from "@/components/organizations/settings/organization-general";
import { OrganizationInvitationsSettings } from "@/components/organizations/settings/organization-invitations";
import { OrganizationMembersSettings } from "@/components/organizations/settings/organization-members";
import { OrganizationResourcesSettings } from "@/components/organizations/settings/organization-resources";
import { MediaSettings } from "@/components/settings/media-settings";
import { NotificationSettings } from "@/components/settings/notifications";
import { PreferencesSettings } from "@/components/settings/preferences-settings";
import { ProfileSettings } from "@/components/settings/profile-settings";
import { SettingsHome } from "@/components/settings/settings-home";
import { UserInvitationsSettings } from "@/components/settings/user-invitations";
import { useOrganizationAdmin } from "@/features/organizations/use-organization-admin";
import { LoadingRows } from "@/features/records/ui/states";
import { useWorkspace } from "@/features/workspace/context";
import { useWorkspaceNavigation } from "@/features/workspace/use-workspace-navigation";
import { firstParam } from "@/lib/navigation";
import { Redirect, useLocalSearchParams } from "expo-router";
import { Globe } from "lucide-react-native";

/** Account settings, the start of the Settings stack. */
export function UserSettingsRoute() {
  return <SettingsHome />;
}

function NotificationsRoute() {
  const navigation = useWorkspaceNavigation();
  return (
    <WorkspaceScreen>
      <ScreenHeader title="Notifications" onBack={() => navigation.back("/settings/user")} />
      <NotificationSettings />
    </WorkspaceScreen>
  );
}

const userSections = {
  profile: ProfileSettings,
  preferences: PreferencesSettings,
  media: MediaSettings,
  notifications: NotificationsRoute,
  invitations: UserInvitationsSettings,
};

export function UserSettingsSectionRoute() {
  const value = firstParam(useLocalSearchParams<{ section: string }>().section);
  const Section = Object.entries(userSections).find(([name]) => name === value)?.[1];
  if (!Section) return <Redirect href="/settings/user" />;
  return <Section />;
}

/**
 * Organization settings for owners and admins. Other members only see Apps, as the web sends
 * them there; a section opens once access is known so no admin page flashes for them.
 */
function AdminOnly({ children }: { children: React.ReactNode }) {
  const { organizationId } = useWorkspace();
  const admin = useOrganizationAdmin(organizationId);
  if (admin.isPending)
    return (
      <WorkspaceScreen>
        <ScreenHeader title="Settings" />
        <LoadingRows label="Checking access" />
      </WorkspaceScreen>
    );
  if (!admin.allowed) return <Redirect href="/settings/organization/apps" />;
  return children;
}

/** `/settings/organization` is General, as on the web. */
export function OrganizationSettingsRoute() {
  return (
    <AdminOnly>
      <OrganizationGeneralSettings />
    </AdminOnly>
  );
}

function SharingPlaceholder() {
  return <AppPlaceholder title="External collaboration" icon={Globe} back />;
}

const organizationSections = {
  members: OrganizationMembersSettings,
  invitations: OrganizationInvitationsSettings,
  conversations: OrganizationResourcesSettings,
  sharing: SharingPlaceholder,
};

export function OrganizationSettingsSectionRoute() {
  const value = firstParam(useLocalSearchParams<{ section: string }>().section);
  if (value === "apps") return <OrganizationAppsSettings />;
  const Section = Object.entries(organizationSections).find(([name]) => name === value)?.[1];
  if (!Section) return <Redirect href="/settings/user" />;
  return (
    <AdminOnly>
      <Section />
    </AdminOnly>
  );
}

import { organizationSettingsAccess } from "@substrate/contracts/auth/roles";

import { useQuery } from "@tanstack/react-query";
import { useLocation } from "@tanstack/react-router";

import type { ReactNode } from "react";

import {
  PageContent,
  PageLayout,
  PageSidebar,
  PageSidebarContent,
  PageSidebarHeader,
  SidebarNav,
} from "@/components/layout/page-layout";
import { SettingsSectionMenu } from "@/components/layout/settings-section-menu";
import { currentOrganizationQueryOptions } from "@/queries/organizations/options";
import {
  Bell,
  Video,
  Building2,
  CreditCard,
  Blocks,
  Globe,
  Archive,
  Mail,
  Send,
  SlidersHorizontal,
  UserRound,
  Users,
  type LucideIcon,
} from "lucide-react";

type SettingsPath =
  | "/settings/user"
  | "/settings/user/preferences"
  | "/settings/user/media"
  | "/settings/user/notifications"
  | "/settings/user/invitations"
  | "/settings/organization"
  | "/settings/organization/billing"
  | "/settings/organization/apps"
  | "/settings/organization/members"
  | "/settings/organization/invitations"
  | "/settings/organization/conversations"
  | "/settings/organization/sharing";

type SettingsNavGroup = {
  label: string;
  items: readonly { to: SettingsPath; label: string; icon: LucideIcon }[];
};

const accountGroup: SettingsNavGroup = {
  label: "Account",
  items: [
    { to: "/settings/user", label: "Profile", icon: UserRound },
    { to: "/settings/user/preferences", label: "Preferences", icon: SlidersHorizontal },
    { to: "/settings/user/media", label: "Audio & video", icon: Video },
    { to: "/settings/user/notifications", label: "Notifications", icon: Bell },
    { to: "/settings/user/invitations", label: "Your invitations", icon: Mail },
  ],
};

export function SettingsShell({
  organizationId,
  children,
}: {
  organizationId: string | null;
  children: ReactNode;
}) {
  const organization = useQuery(currentOrganizationQueryOptions(organizationId));
  const access = organizationSettingsAccess(
    organization.data?.id === organizationId ? organization.data.role : undefined,
  );
  const pathname = useLocation({ select: (location) => location.pathname });
  const resourcesPage = pathname === "/settings/organization/conversations";
  const groups: SettingsNavGroup[] = [accountGroup];
  if (organizationId)
    groups.push({
      label: organization.data?.name || "Organization",
      items: access.allowed
        ? [
            { to: "/settings/organization/apps", label: "Apps", icon: Blocks },
            { to: "/settings/organization", label: "General", icon: Building2 },
            ...(access.isOwner
              ? [
                  {
                    to: "/settings/organization/billing" as const,
                    label: "Billing",
                    icon: CreditCard,
                  },
                ]
              : []),
            { to: "/settings/organization/members", label: "Members", icon: Users },
            { to: "/settings/organization/invitations", label: "Invitations", icon: Send },
            { to: "/settings/organization/conversations", label: "Resources", icon: Archive },
            { to: "/settings/organization/sharing", label: "External collaboration", icon: Globe },
          ]
        : [{ to: "/settings/organization/apps", label: "Apps", icon: Blocks }],
    });
  const navigation = groups.map((group) => ({
    label: group.label,
    items: group.items.map(({ to, label, icon }) => ({
      key: to,
      label,
      icon,
      current: to === pathname,
      link: { to, activeOptions: { exact: true, includeSearch: false } },
    })),
  }));
  return (
    <PageLayout id="settings" aria-label="Settings">
      <PageSidebar aria-label="Settings">
        <div className="p-3 md:hidden">
          <SettingsSectionMenu groups={navigation} />
        </div>
        <PageSidebarHeader title="Settings" className="hidden md:flex" />
        <PageSidebarContent className="hidden md:block">
          <SidebarNav label="Settings sections" groups={navigation} />
        </PageSidebarContent>
      </PageSidebar>
      <PageContent
        variant="page"
        width={resourcesPage ? "full" : "reading"}
        scroll={resourcesPage ? "content" : "page"}
      >
        {children}
      </PageContent>
    </PageLayout>
  );
}

import { organizationSettingsAccess } from "@substrate/contracts/auth/settings-access";

import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "@tanstack/react-router";

import { Fragment, type ReactNode } from "react";

import {
  PageContent,
  PageLayout,
  PageSidebar,
  PageSidebarContent,
  PageSidebarHeader,
  SidebarNav,
} from "@/components/layout/page-layout";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { currentOrganizationQueryOptions } from "@/queries/organizations/options";
import {
  Bell,
  Video,
  Building2,
  Blocks,
  ChevronDown,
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
  const groups: SettingsNavGroup[] = [accountGroup];
  if (organizationId)
    groups.push({
      label: organization.data?.name || "Organization",
      items: access.allowed
        ? [
            { to: "/settings/organization/apps", label: "Apps", icon: Blocks },
            { to: "/settings/organization", label: "General", icon: Building2 },
            { to: "/settings/organization/members", label: "Members", icon: Users },
            { to: "/settings/organization/invitations", label: "Invitations", icon: Send },
            { to: "/settings/organization/conversations", label: "Resources", icon: Archive },
            { to: "/settings/organization/sharing", label: "External collaboration", icon: Globe },
          ]
        : [{ to: "/settings/organization/apps", label: "Apps", icon: Blocks }],
    });
  const active = groups.flatMap((group) => group.items).find((item) => item.to === pathname);
  return (
    <PageLayout id="settings" aria-label="Settings">
      <PageSidebar aria-label="Settings">
        <nav aria-label="Settings sections" className="p-3 md:hidden">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" className="w-full min-w-0 justify-between">
                <span className="truncate">Settings: {active?.label ?? "Choose section"}</span>
                <ChevronDown aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              {groups.map((group) => (
                <Fragment key={group.label}>
                  <DropdownMenuLabel>{group.label}</DropdownMenuLabel>
                  {group.items.map(({ to, label, icon: Icon }) => (
                    <DropdownMenuItem key={to} asChild>
                      <Link to={to} aria-current={to === pathname ? "page" : undefined}>
                        <Icon aria-hidden="true" />
                        <span className="truncate">{label}</span>
                      </Link>
                    </DropdownMenuItem>
                  ))}
                </Fragment>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </nav>
        <PageSidebarHeader title="Settings" className="hidden md:flex" />
        <PageSidebarContent className="hidden md:block">
          <SidebarNav
            label="Settings sections"
            groups={groups.map((group) => ({
              label: group.label,
              items: group.items.map(({ to, label, icon }) => ({
                key: to,
                label,
                icon,
                link: { to, activeOptions: { exact: true, includeSearch: false } },
              })),
            }))}
          />
        </PageSidebarContent>
      </PageSidebar>
      <PageContent variant="page" width="reading">
        {children}
      </PageContent>
    </PageLayout>
  );
}

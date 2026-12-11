import type { InteractionCalendarFilter } from "@substrate/contracts/context/interactions";

import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { useState } from "react";

import { InteractionDashboard } from "./dashboard/interaction-dashboard";
import { InteractionDirectory } from "./directory/interaction-directory";
import { InteractionProfile } from "./directory/interaction-profile";
import { NewInteraction } from "./editor/interaction-dialogs";
import {
  loggedByField,
  periodField,
  useSourceCalendarField,
} from "./filters/interaction-filter-fields";
import {
  interactionFiltersFrom,
  interactionFilterValue,
  interactionWindow,
  type InteractionDays,
  type InteractionLoggedBy,
  sameSourceCalendars,
} from "./filters/interaction-filters";
import { InteractionDetail } from "./interaction-detail";
import { ContactProfileLink } from "./interaction-link";
import type { InteractionProfileTab, InteractionSection } from "./interaction-types";
import { InteractionTimeline } from "./timeline/interaction-timeline";
import { ContentNotice } from "@/components/feedback/content-notice";
import { FilterBar } from "@/components/filters";
import { MobileSectionNav, type MobileSectionItem } from "@/components/layout/mobile-section-nav";
import { PageHeader } from "@/components/layout/page-header";
import {
  PageContent,
  PageLayout,
  PageSidebar,
  PageSidebarContent,
  PageSidebarHeader,
  SidebarNav,
} from "@/components/layout/page-layout";
import { PageSheet } from "@/components/layout/sheet/page-sheet";
import { usePanelReturn } from "@/components/layout/sheet/use-panel-return";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMediaQuery } from "@/hooks/use-media-query";
import { resourceState } from "@/lib/resource-state";
import { contactOptions } from "@/queries/contacts/options";
import { Building2, LayoutDashboard, Plus, Users } from "lucide-react";

const sections = [
  { value: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { value: "people", label: "People", icon: Users },
  { value: "companies", label: "Companies", icon: Building2 },
] as const;
const titles: Record<InteractionSection, string> = {
  dashboard: "Interaction dashboard",
  timeline: "Interaction timeline",
  people: "People",
  companies: "Companies",
  person: "Contact activity",
  company: "Company activity",
};

function sectionDays(section: InteractionSection, days: InteractionDays) {
  return section === "dashboard" && days === "all" ? "30" : days;
}

function directorySectionOf(section: InteractionSection): InteractionSection {
  if (section === "person") return "people";
  if (section === "company") return "companies";
  return section;
}

export function InteractionsWorkspace({
  section,
  days,
  loggedBy,
  sourceCalendars,
  profileId,
  recordId,
  tab,
}: {
  section: InteractionSection;
  days: InteractionDays;
  loggedBy: InteractionLoggedBy;
  sourceCalendars: InteractionCalendarFilter;
  profileId?: string;
  recordId?: string;
  tab?: InteractionProfileTab;
}) {
  const { organizationId } = useWorkspaceScope();
  const navigate = useNavigate({ from: "/interactions/" });
  const dismiss = usePanelReturn();
  const calendarFields = useSourceCalendarField();
  const [creating, setCreating] = useState(false);
  const mobile = useMediaQuery("(max-width: 767px)");
  const activeDays = sectionDays(section, days);
  const showsProfile = !!profileId && (section === "person" || section === "company");
  const createButton = (
    <Button size="sm" onClick={() => setCreating(true)}>
      <Plus aria-hidden />
      New interaction
    </Button>
  );
  const setSearch = (
    value:
      | InteractionCalendarFilter
      | { days: InteractionDays }
      | { loggedBy: InteractionLoggedBy },
  ) =>
    void navigate({
      to: "/interactions",
      search: (previous) => ({ ...previous, ...value }),
    });
  const setDays = (days: InteractionDays) => setSearch({ days });
  const setLoggedBy = (loggedBy: InteractionLoggedBy) => setSearch({ loggedBy });
  const sectionLink = (value: InteractionSection, linkDays: InteractionDays) => ({
    to: "/interactions" as const,
    search: {
      workspaceId: organizationId,
      section: value,
      days: linkDays,
      loggedBy,
      ...sourceCalendars,
    },
  });
  const { period, dates } = interactionWindow(
    organizationId,
    activeDays === "all" ? 30 : Number(activeDays),
  );
  const sourcePeriod = { ...period, ...sourceCalendars };
  const filter = { ...sourcePeriod, allTime: activeDays === "all" ? ("true" as const) : undefined };
  const mine = loggedBy === "me" ? ("me" as const) : undefined;
  let content;
  if (section === "dashboard") {
    const current = { days: activeDays, loggedBy, sourceCalendars };
    content = (
      <div className="flex flex-1 flex-col gap-4 md:min-h-0">
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <FilterBar
            aria-label="Dashboard filters"
            fields={[periodField({ allTime: false }), loggedByField, ...calendarFields]}
            value={interactionFilterValue(current)}
            onValueChange={(value) => {
              const next = interactionFiltersFrom(value, current);
              if (next.days !== activeDays) setDays(next.days);
              else if (next.loggedBy && next.loggedBy !== loggedBy) setLoggedBy(next.loggedBy);
              else if (
                next.sourceCalendars &&
                !sameSourceCalendars(next.sourceCalendars, sourceCalendars)
              )
                setSearch(next.sourceCalendars);
            }}
          />
        </div>
        <InteractionDashboard
          key={`${activeDays}:${loggedBy}:${JSON.stringify(sourceCalendars)}`}
          period={{ ...sourcePeriod, loggedBy: mine }}
          dates={dates}
          days={activeDays === "7" ? "7" : "30"}
          onShowEveryone={() => setLoggedBy("anyone")}
        />
      </div>
    );
  } else if (section === "timeline")
    content = (
      <InteractionTimeline
        key={activeDays}
        period={{ ...filter, loggedBy: mine }}
        days={activeDays}
        onDaysChange={setDays}
        loggedBy={loggedBy}
        onSourceCalendarChange={setSearch}
        onLoggedByChange={setLoggedBy}
      />
    );
  else if (section === "people" || section === "companies")
    content = (
      <InteractionDirectory
        key={`${section}:${activeDays}`}
        period={filter}
        days={activeDays}
        onDaysChange={setDays}
        type={section}
        onSourceCalendarChange={setSearch}
      />
    );
  else if (!profileId)
    content = (
      <ContentNotice
        title="Select a record"
        description="Choose a person or organization from the directory."
      />
    );
  else
    content = (
      <InteractionProfile
        key={`${profileId}:${activeDays}`}
        entityId={profileId}
        type={section === "person" ? "person" : "company"}
        period={filter}
        tab={tab ?? "activity"}
        days={activeDays}
        onDaysChange={setDays}
        createAction={createButton}
        onSourceCalendarChange={setSearch}
      />
    );
  return (
    <PageLayout id="interactions" aria-label="Interactions workspace">
      <PageSidebar
        aria-label="Interactions"
        mobileNavigation={
          <MobileSectionNav
            label="Interactions views"
            actions={!showsProfile ? createButton : undefined}
            current={
              sections.find((item) => item.value === directorySectionOf(section))?.label ??
              "Timeline"
            }
            items={[
              ...sections.map<MobileSectionItem>(({ value, label, icon: Icon }) => ({
                key: value,
                label,
                icon: <Icon aria-hidden="true" />,
                link: sectionLink(value, sectionDays(value, days)),
                current: directorySectionOf(section) === value,
              })),
              {
                key: "timeline",
                label: "Timeline",
                link: sectionLink("timeline", days),
                current: section === "timeline",
              },
            ]}
          />
        }
      >
        <PageSidebarHeader title="Interactions" />
        <PageSidebarContent>
          <SidebarNav
            label="Interactions views"
            items={sections.map(({ value, label, icon }) => ({
              key: value,
              label,
              icon,
              link: sectionLink(value, sectionDays(value, days)),
              current: directorySectionOf(section) === value,
            }))}
          />
        </PageSidebarContent>
      </PageSidebar>
      <PageContent className="@container">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-y-auto p-4 sm:gap-6 sm:p-6">
          {!showsProfile &&
            (mobile ? (
              <Heading level={1} variant="page" className="sr-only">
                {titles[section]}
              </Heading>
            ) : (
              <PageHeader title={titles[section]} actions={createButton} />
            ))}
          {content}
        </div>
      </PageContent>
      {creating &&
        (section === "person" && profileId ? (
          <PersonInteraction contactId={profileId} onClose={() => setCreating(false)} />
        ) : (
          <NewInteraction onClose={() => setCreating(false)} />
        ))}
      <PageSheet
        open={!!recordId}
        label="Interaction"
        onOpenChange={(open) => {
          if (!open) dismiss({ recordId: undefined });
        }}
      >
        {recordId && (
          <InteractionDetail
            key={recordId}
            entityId={recordId}
            renderContact={(contact) => (
              <ContactProfileLink
                contactEntityId={contact.entityId}
                allTime
                className="min-w-0 truncate underline-offset-4 hover:underline"
              >
                {contact.name}
              </ContactProfileLink>
            )}
          />
        )}
      </PageSheet>
    </PageLayout>
  );
}

/** A new interaction that starts with the open person. */
function PersonInteraction({ contactId, onClose }: { contactId: string; onClose: () => void }) {
  const { organizationId } = useWorkspaceScope();
  const contact = useQuery(contactOptions(organizationId, contactId));
  if (contact.isPending) return null;
  const name = resourceState(contact).data?.profile.displayName;
  return (
    <NewInteraction
      contact={name === undefined ? undefined : { contactEntityId: contactId, name }}
      onClose={onClose}
    />
  );
}

import type { InteractionCalendarFilter } from "@substrate/contracts/context/interactions";

import { useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { InteractionDashboard } from "./dashboard/interaction-dashboard";
import { InteractionDirectory } from "./directory/interaction-directory";
import { InteractionProfile } from "./directory/interaction-profile";
import { NewInteraction } from "./editor/interaction-dialogs";
import { newInteractionPrompt } from "./editor/interaction-prompt";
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
  useInteractionSearch,
} from "./filters/interaction-filters";
import { InteractionDetail } from "./interaction-detail";
import { ContactProfileLink } from "./interaction-link";
import type { InteractionProfileTab, InteractionSection } from "./interaction-types";
import { InteractionTimeline } from "./timeline/interaction-timeline";
import { useAgentAction } from "@/components/agents/prompts/use-agent-action";
import { ContentNotice } from "@/components/feedback/content-notice";
import { FilterBar } from "@/components/filters";
import { MobileSectionNav } from "@/components/layout/mobile-section-nav";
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
import { recordPrompt } from "@/lib/agents/action-prompt";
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
  const { push } = useInteractionSearch();
  const dismiss = usePanelReturn();
  const calendarFields = useSourceCalendarField();
  const [creating, setCreating] = useState(false);
  const askAgent = useAgentAction();
  const mobile = useMediaQuery("(max-width: 767px)");
  const activeDays = sectionDays(section, days);
  const showsProfile = !!profileId && (section === "person" || section === "company");
  const createInteraction = () => {
    let prompt = newInteractionPrompt();
    if (section === "person" && profileId) {
      prompt = newInteractionPrompt({ contactEntityId: profileId, name: "Selected contact" });
    } else if (section === "company" && profileId) {
      prompt = recordPrompt(
        "company",
        profileId,
        "Selected company",
        (token) =>
          `Log an interaction with contacts at ${token}. Contacts, type, date and summary: `,
      );
    }
    askAgent(prompt, () => setCreating(true));
  };
  const createButton = (
    <Button size="sm" onClick={createInteraction}>
      <Plus aria-hidden />
      New interaction
    </Button>
  );
  const sectionLink = (value: InteractionSection) => ({
    to: "/interactions" as const,
    search: {
      workspaceId: organizationId,
      section: value,
      days: sectionDays(value, days),
      loggedBy,
      ...sourceCalendars,
    },
  });
  const items = sections.map(({ value, label, icon }) => ({
    key: value,
    label,
    icon,
    link: sectionLink(value),
    current: directorySectionOf(section) === value,
  }));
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
              if (next.days !== activeDays) push({ days: next.days });
              else if (next.loggedBy && next.loggedBy !== loggedBy)
                push({ loggedBy: next.loggedBy });
              else if (
                next.sourceCalendars &&
                !sameSourceCalendars(next.sourceCalendars, sourceCalendars)
              )
                push(next.sourceCalendars);
            }}
          />
        </div>
        <InteractionDashboard
          key={`${activeDays}:${loggedBy}:${JSON.stringify(sourceCalendars)}`}
          period={{ ...sourcePeriod, loggedBy: mine }}
          dates={dates}
          days={activeDays === "7" ? "7" : "30"}
          onShowEveryone={() => push({ loggedBy: "anyone" })}
        />
      </div>
    );
  } else if (section === "timeline")
    content = (
      <InteractionTimeline
        key={activeDays}
        period={{ ...filter, loggedBy: mine }}
        loggedBy={loggedBy}
      />
    );
  else if (section === "people" || section === "companies")
    content = (
      <InteractionDirectory key={`${section}:${activeDays}`} period={filter} type={section} />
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
        createAction={createButton}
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
            current={items.find((item) => item.current)?.label ?? "Timeline"}
            items={[
              ...items.map(({ icon: Icon, ...item }) => ({
                ...item,
                icon: <Icon aria-hidden="true" />,
              })),
              {
                key: "timeline",
                label: "Timeline",
                link: sectionLink("timeline"),
                current: section === "timeline",
              },
            ]}
          />
        }
      >
        <PageSidebarHeader title="Interactions" />
        <PageSidebarContent>
          <SidebarNav label="Interactions views" items={items} />
        </PageSidebarContent>
      </PageSidebar>
      <PageContent className="@container">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-y-auto p-4 sm:gap-6 sm:p-6">
          {!showsProfile &&
            (mobile ? (
              <div className="sr-only">
                <Heading level={1} variant="page">
                  {titles[section]}
                </Heading>
              </div>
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

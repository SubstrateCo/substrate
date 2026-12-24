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
  sameSourceCalendars,
  useInteractionSearch,
  type InteractionDays,
  type InteractionLoggedBy,
} from "./filters/interaction-filters";
import { InteractionDetail } from "./interaction-detail";
import { ContactProfileLink } from "./interaction-link";
import type { InteractionProfileTab, InteractionSection } from "./interaction-types";
import { InteractionTimeline } from "./timeline/interaction-timeline";
import { useAgentAction } from "@/components/agents/prompts/use-agent-action";
import { ContentNotice } from "@/components/feedback/content-notice";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { FilterBar } from "@/components/filters";
import { PageSection, PageToolbar, PageView } from "@/components/layout/page-layout";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { PageSheet } from "@/components/layout/sheet/page-sheet";
import { usePanelReturn } from "@/components/layout/sheet/use-panel-return";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { recordPrompt } from "@/lib/agents/action-prompt";
import { resourceState } from "@/lib/resource-state";
import { contactOptions } from "@/queries/contacts/options";
import { Plus } from "lucide-react";

const titles: Record<InteractionSection, string> = {
  dashboard: "Interaction dashboard",
  timeline: "Interaction timeline",
  people: "People",
  companies: "Companies",
  person: "Contact activity",
  company: "Company activity",
};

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
  const { push, fields } = useInteractionSearch();
  const dismiss = usePanelReturn();
  const calendarFields = useSourceCalendarField();
  const [creating, setCreating] = useState(false);
  const askAgent = useAgentAction();
  const dashboard = section === "dashboard" && fields.when && fields.kind;
  const selectedDays = fields.when ? days : "all";
  const activeDays = dashboard && selectedDays === "all" ? "30" : selectedDays;
  const showsProfile = Boolean(profileId && (section === "person" || section === "company"));
  const createInteraction = () => {
    let prompt = newInteractionPrompt();
    if (section === "person" && profileId)
      prompt = newInteractionPrompt({ contactEntityId: profileId, name: "Selected contact" });
    else if (section === "company" && profileId)
      prompt = recordPrompt(
        "company",
        profileId,
        "Selected company",
        (token) =>
          `Log an interaction with contacts at ${token}. Contacts, type, date and summary: `,
      );
    askAgent(prompt, () => setCreating(true));
  };
  const createButton = fields.create && (
    <Button size="sm" onClick={createInteraction}>
      <Plus aria-hidden />
      New interaction
    </Button>
  );
  const { period, dates } = interactionWindow(
    organizationId,
    activeDays === "all" ? 30 : Number(activeDays),
  );
  const sourcePeriod = { ...period, ...sourceCalendars };
  const filter = { ...sourcePeriod, allTime: activeDays === "all" ? ("true" as const) : undefined };
  const mine = fields.actor && loggedBy === "me" ? ("me" as const) : undefined;
  let content;
  if (fields.loading) {
    content = <LoadingState label="Loading interactions" rows={5} />;
  } else if (dashboard) {
    const current = {
      days: activeDays,
      loggedBy: fields.actor ? loggedBy : undefined,
      sourceCalendars,
    };
    content = (
      <PageSection>
        <PageToolbar
          filters={
            <FilterBar
              aria-label="Dashboard filters"
              fields={[
                periodField({ allTime: false }),
                ...(fields.actor ? [loggedByField] : []),
                ...calendarFields,
              ]}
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
          }
        />
        <InteractionDashboard
          key={`${activeDays}:${loggedBy}:${JSON.stringify(sourceCalendars)}`}
          period={{ ...sourcePeriod, loggedBy: mine }}
          dates={dates}
          days={activeDays === "7" ? "7" : "30"}
          onShowEveryone={() => push({ loggedBy: "anyone" })}
        />
      </PageSection>
    );
  } else if (section === "timeline" || section === "dashboard") {
    content = <InteractionTimeline period={{ ...filter, loggedBy: mine }} loggedBy={loggedBy} />;
  } else if (section === "people" || section === "companies") {
    content = <InteractionDirectory key={section} period={filter} type={section} />;
  } else if (!profileId) {
    content = (
      <ContentNotice
        title="Select a record"
        description="Choose a person or organization from the directory."
      />
    );
  } else {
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
  }
  return (
    <>
      {showsProfile ? (
        content
      ) : (
        <PageView
          header={<PageHeader title={titles[section]} actions={createButton} collapseToMobileNav />}
        >
          {content}
        </PageView>
      )}
      {creating &&
        (section === "person" && profileId ? (
          <PersonInteraction contactId={profileId} onClose={() => setCreating(false)} />
        ) : (
          <NewInteraction onClose={() => setCreating(false)} />
        ))}
      <PageSheet
        open={Boolean(recordId)}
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
    </>
  );
}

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

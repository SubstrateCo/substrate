import { projectCapabilities } from "@substrate/contracts/access/capabilities";

import { useQuery } from "@tanstack/react-query";
import type { LinkProps } from "@tanstack/react-router";

import { useState, type Ref } from "react";

import { useProjectRestore } from "../archive/archive-actions";
import { projectName } from "../display-names";
import { ProjectIcon } from "../projects/project-icon";
import type { Project } from "../types";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ListBody } from "@/components/feedback/list-body";
import { ErrorState } from "@/components/feedback/states/error-state";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { actionRow, RowAction, RowActions } from "@/components/layout/actions/row-actions";
import {
  PageSidebar,
  PageSidebarContent,
  PageSidebarHeader,
  PageToolbar,
} from "@/components/layout/page-layout";
import { IntentLink } from "@/components/links/intent-link";
import { RecordSidebarGroups } from "@/components/record-sidebar/record-sidebar-groups";
import { useRecordGroupDialog } from "@/components/record-sidebar/use-record-group-dialog";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Heading } from "@/components/ui/heading";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { preferences } from "@/lib/device-preferences";
import { workLink } from "@/lib/navigation/record-links";
import { listPhase, resourceState } from "@/lib/resource-state";
import { archivedProjectsQueryOptions } from "@/queries/tasks/options";
import { cn } from "cn";
import { ChevronRight, Plus, RotateCcw } from "lucide-react";

export function ProjectSidebar({
  projects,
  selectedId,
  loading,
  error,
  onRetry,
  onCreate,
  onSelect,
  createButtonRef,
}: {
  projects: Project[];
  selectedId?: string;
  loading: boolean;
  error?: Error | null;
  onRetry?: () => void;
  onCreate: () => void;
  onSelect: (id: string) => void;
  createButtonRef?: Ref<HTMLButtonElement>;
}) {
  const { organizationId } = useWorkspaceScope();
  const mobile = !useMinWidth("md");
  const groupDialog = useRecordGroupDialog();
  const [search, setSearch] = useState("");
  const query = mobile ? search.trim().toLocaleLowerCase() : "";
  const matches = (project: Project) => projectName(project).toLocaleLowerCase().includes(query);
  const archivedProjects =
    resourceState(useQuery(archivedProjectsQueryOptions(organizationId))).data ?? [];
  const restore = useProjectRestore(organizationId);
  const projectLink = (id: string) => workLink(organizationId, id);
  const visibleArchived = archivedProjects.filter(matches);
  const phase = listPhase({ items: projects.filter(matches), loading, error });
  let emptyTitle = "No projects yet";
  if (query) emptyTitle = "No matching projects";
  else if (archivedProjects.length) emptyTitle = "No active projects";
  return (
    <PageSidebar aria-label="Projects">
      <PageSidebarHeader
        title="Projects"
        desktopOnly
        actions={
          <IconAction
            label="New project"
            ref={mobile ? undefined : createButtonRef}
            onClick={onCreate}
          >
            <Plus aria-hidden="true" />
          </IconAction>
        }
      />
      <div className="md:hidden">
        <div className="sr-only">
          <Heading level={1} variant="title">
            Projects
          </Heading>
        </div>
        <PageToolbar
          variant="pane"
          search={{ label: "Search projects", value: search, onChange: setSearch }}
          actions={
            <>
              {mobile && groupDialog.mobileAction}
              <IconAction
                label="New project"
                ref={mobile ? createButtonRef : undefined}
                onClick={onCreate}
              >
                <Plus aria-hidden="true" />
              </IconAction>
            </>
          }
        />
      </div>
      <PageSidebarContent>
        <ListBody
          phase={phase}
          loading={
            <div role="status" aria-label="Loading projects" className="flex flex-col gap-0.5">
              {[96, 128, 80].map((width) => (
                <div
                  key={width}
                  aria-hidden="true"
                  className={cn(
                    buttonVariants({ variant: "sidebar" }),
                    "pointer-events-none max-w-full min-w-0 shrink-0 justify-start md:w-full",
                  )}
                >
                  <div className="size-4 shrink-0">
                    <Skeleton />
                  </div>
                  <span className="truncate">
                    <SkeletonText width={width} />
                  </span>
                </div>
              ))}
            </div>
          }
          error={<ErrorState variant="inline" title="Couldn’t load projects" onRetry={onRetry} />}
          empty={
            query && visibleArchived.length ? null : (
              <div className="flex flex-1 items-center justify-center px-2">
                <ContentNotice variant="inline" title={emptyTitle} />
              </div>
            )
          }
        >
          {() => null}
        </ListBody>
        <RecordSidebarGroups
          dialog={groupDialog}
          entityType="project"
          selectedId={selectedId}
          onSelect={onSelect}
          search={query}
          items={projects.map((project) => ({
            id: project.entityId,
            name: projectName(project),
            icon: <ProjectIcon image={project.image} />,
            link: projectLink(project.entityId),
            intent: {
              organizationId,
              kind: "project" as const,
              id: project.entityId,
              enabled: selectedId !== project.entityId && !!project.level,
            },
          }))}
        />
        {visibleArchived.length > 0 && (
          <ArchivedProjects
            organizationId={organizationId}
            projects={visibleArchived}
            selectedId={selectedId}
            onSelect={onSelect}
            onRestore={restore.restore}
            restoringId={restore.pendingId}
            projectLink={projectLink}
            searching={!!query}
          />
        )}
      </PageSidebarContent>
    </PageSidebar>
  );
}

function ArchivedProjects({
  organizationId,
  projects,
  selectedId,
  onSelect,
  onRestore,
  restoringId,
  projectLink,
  searching,
}: {
  organizationId: string;
  projects: Project[];
  selectedId?: string;
  onSelect: (id: string) => void;
  onRestore: (id: string) => void;
  restoringId?: string;
  projectLink: (id: string) => LinkProps;
  searching: boolean;
}) {
  const containsSelected = projects.some((p) => p.entityId === selectedId);
  const [open, setOpen] = useState(
    () => containsSelected || preferences.archivedProjectsOpen.read(),
  );
  const [openedFor, setOpenedFor] = useState(containsSelected ? selectedId : undefined);
  if (containsSelected && openedFor !== selectedId) {
    setOpenedFor(selectedId);
    setOpen(true);
  } else if (!containsSelected && openedFor) setOpenedFor(undefined);
  return (
    <Collapsible
      asChild
      open={searching || open}
      onOpenChange={(next) => {
        setOpen(next);
        preferences.archivedProjectsOpen.write(next);
      }}
    >
      <section aria-label="Archived projects" className="group/archived flex flex-col gap-0.5">
        <div className="flex h-7 items-center px-2">
          <Heading level={3} variant="inherit">
            <span className="-ml-2 inline-flex">
              <CollapsibleTrigger asChild>
                <Button type="button" variant="disclosure" size="xs">
                  Archived
                  <span className="font-normal tabular-nums">{projects.length}</span>
                  <ChevronRight
                    aria-hidden="true"
                    className="transition-transform duration-150 ease-out group-data-[state=open]/archived:rotate-90"
                  />
                </Button>
              </CollapsibleTrigger>
            </span>
          </Heading>
        </div>
        <CollapsibleContent>
          <div className="flex flex-col gap-0.5">
            {projects.map((project) => (
              <div key={project.entityId} className={cn(actionRow, "flex min-w-0 items-center")}>
                <ProjectNavItem
                  organizationId={organizationId}
                  project={project}
                  selected={selectedId === project.entityId}
                  onClick={() => onSelect(project.entityId)}
                  link={projectLink(project.entityId)}
                  fill
                />
                {projectCapabilities({ level: project.level, archived: true }).canArchive && (
                  <RowActions label={`Actions for ${projectName(project)}`}>
                    <RowAction
                      label={`Restore ${projectName(project)}`}
                      disabled={restoringId === project.entityId}
                      onClick={() => onRestore(project.entityId)}
                    >
                      <RotateCcw aria-hidden="true" />
                    </RowAction>
                  </RowActions>
                )}
              </div>
            ))}
          </div>
        </CollapsibleContent>
      </section>
    </Collapsible>
  );
}

function ProjectNavItem({
  organizationId,
  project,
  selected,
  onClick,
  link,
  fill,
}: {
  organizationId: string;
  project: Project;
  selected: boolean;
  onClick: () => void;
  link: LinkProps;
  fill?: boolean;
}) {
  const mobile = !useMinWidth("md");
  return (
    <div
      className={cn(
        "grid max-w-full min-w-0 shrink-0 grid-cols-1 md:w-full",
        fill && "flex-1 shrink",
      )}
    >
      <Button asChild variant="sidebar" size={mobile ? "selection" : "default"}>
        <IntentLink
          {...link}
          intent={{
            organizationId,
            kind: "project",
            id: project.entityId,
            enabled: !selected && !!project.level,
          }}
          aria-current={selected ? "page" : undefined}
          onClick={onClick}
        >
          {/* oxlint-disable-next-line shadcn/no-arbitrary-values -- Inherit the Button size's row and column gaps while the native row owns start alignment. */}
          <span className="flex w-full min-w-0 items-center gap-[inherit]">
            <ProjectIcon image={project.image} />
            <span className="min-w-0 flex-1 truncate">{projectName(project)}</span>
            <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground md:hidden" />
          </span>
        </IntentLink>
      </Button>
    </div>
  );
}

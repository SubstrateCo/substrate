import { projectCapabilities } from "@substrate/contracts/access/capabilities";

import { useQuery } from "@tanstack/react-query";
import type { LinkProps } from "@tanstack/react-router";

import { useState, type Ref } from "react";

import { SkeletonText } from "../../feedback/states/skeleton-text";
import { useProjectRestore } from "../archive/archive-actions";
import { ProjectIcon } from "../projects/project-icon";
import type { Project } from "../types";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ListBody } from "@/components/feedback/list-body";
import { actionRow, RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { IntentLink } from "@/components/layout/navigation/intent-link";
import { MobileSectionNav } from "@/components/layout/navigation/mobile-section-nav";
import {
  PageSidebar,
  PageSidebarContent,
  PageSidebarHeader,
} from "@/components/layout/page-layout";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Heading } from "@/components/ui/heading";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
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
  onCreate,
  onSelect,
  createButtonRef,
}: {
  projects: Project[];
  selectedId?: string;
  loading: boolean;
  error?: Error | null;
  onCreate: () => void;
  onSelect: (id: string) => void;
  createButtonRef?: Ref<HTMLButtonElement>;
}) {
  const { organizationId } = useWorkspaceScope();
  const archivedProjects =
    resourceState(useQuery(archivedProjectsQueryOptions(organizationId))).data ?? [];
  const restore = useProjectRestore(organizationId);
  const projectLink = (id: string) => workLink(organizationId, id);
  const phase = listPhase({ items: projects, loading, error });
  const selected = [...projects, ...archivedProjects].find(
    (project) => project.entityId === selectedId,
  );
  const navItem = (project: Project, label: string) => ({
    key: project.entityId,
    label,
    icon: <ProjectIcon image={project.image} />,
    current: selectedId === project.entityId,
    link: { ...projectLink(project.entityId), onClick: () => onSelect(project.entityId) },
  });
  return (
    <PageSidebar
      aria-label="Projects"
      mobileNavigation={
        // The selected project names the bar, so the project needs no header row of its own.
        <MobileSectionNav
          label="Projects"
          current={selected?.name ?? "Projects"}
          icon={selected && <ProjectIcon image={selected.image} />}
          items={[
            ...projects.map((project) => navItem(project, project.name)),
            ...archivedProjects.map((project) => navItem(project, `${project.name} (Archived)`)),
          ]}
          menuFooter={
            <DropdownMenuItem onSelect={onCreate}>
              <Plus aria-hidden="true" />
              New project
            </DropdownMenuItem>
          }
          actions={
            !selected && (
              <IconAction label="New project" ref={createButtonRef} onClick={onCreate}>
                <Plus aria-hidden="true" />
              </IconAction>
            )
          }
        />
      }
    >
      <PageSidebarHeader
        title="Projects"
        actions={
          <IconAction label="New project" ref={createButtonRef} onClick={onCreate}>
            <Plus aria-hidden="true" />
          </IconAction>
        }
      />
      {phase.status === "error" ? null : (
        <PageSidebarContent
          className={cn(phase.status === "empty" && !archivedProjects.length && "flex flex-col")}
        >
          <ListBody
            phase={phase}
            loading={
              <div
                role="status"
                aria-label="Loading projects"
                className="flex gap-0.5 overflow-x-auto md:flex-col"
              >
                {[96, 128, 80].map((width) => (
                  <ProjectSidebarItem key={width} loading width={width} />
                ))}
              </div>
            }
            error={null}
            empty={
              <div className="flex flex-1 items-center justify-center px-2">
                <ContentNotice
                  variant="inline"
                  title={archivedProjects.length ? "No active projects" : "No projects yet"}
                />
              </div>
            }
          >
            {(rows) => (
              <div className="flex gap-0.5 overflow-x-auto md:flex-col">
                {rows.map((project) => (
                  <ProjectSidebarItem
                    key={project.entityId}
                    project={project}
                    selected={selectedId === project.entityId}
                    onClick={() => onSelect(project.entityId)}
                    link={projectLink(project.entityId)}
                  />
                ))}
              </div>
            )}
          </ListBody>
          {archivedProjects.length > 0 && (
            <ArchivedProjects
              projects={archivedProjects}
              selectedId={selectedId}
              onSelect={onSelect}
              onRestore={restore.restore}
              restoringId={restore.pendingId}
              projectLink={projectLink}
            />
          )}
        </PageSidebarContent>
      )}
    </PageSidebar>
  );
}

function ArchivedProjects({
  projects,
  selectedId,
  onSelect,
  onRestore,
  restoringId,
  projectLink,
}: {
  projects: Project[];
  selectedId?: string;
  onSelect: (id: string) => void;
  onRestore: (id: string) => void;
  restoringId?: string;
  projectLink: (id: string) => LinkProps;
}) {
  const containsSelected = projects.some((project) => project.entityId === selectedId);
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
      open={open}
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
                <ProjectSidebarItem
                  project={project}
                  selected={selectedId === project.entityId}
                  onClick={() => onSelect(project.entityId)}
                  link={projectLink(project.entityId)}
                  fill
                />
                {projectCapabilities({ level: project.level, archived: true }).canArchive && (
                  <RowActions label={`Actions for ${project.name}`} className="mr-1">
                    <RowAction
                      label={`Restore ${project.name}`}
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

function ProjectSidebarItem(
  props:
    | { loading: true; width: number }
    | {
        loading?: false;
        project: Project;
        selected: boolean;
        onClick: () => void;
        link: LinkProps;
        fill?: boolean;
      },
) {
  const className = "max-w-full min-w-0 shrink-0 justify-start md:w-full";
  if (props.loading) {
    return (
      <div
        aria-hidden="true"
        className={cn(buttonVariants({ variant: "sidebar" }), className, "pointer-events-none")}
      >
        <div className="size-4 shrink-0">
          <Skeleton />
        </div>
        <span className="truncate">
          <SkeletonText width={props.width} />
        </span>
      </div>
    );
  }
  return <ProjectNavigationItem {...props} />;
}

function ProjectNavigationItem({
  project,
  selected,
  onClick,
  link,
  fill,
}: {
  project: Project;
  selected: boolean;
  onClick: () => void;
  link: LinkProps;
  fill?: boolean;
}) {
  const { organizationId } = useWorkspaceScope();
  return (
    <div
      className={cn(
        "grid max-w-full min-w-0 shrink-0 grid-cols-1 md:w-full",
        fill && "flex-1 shrink",
      )}
    >
      <Button asChild variant="sidebar">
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
            <span className="truncate">{project.name}</span>
          </span>
        </IntentLink>
      </Button>
    </div>
  );
}

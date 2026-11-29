import { projectCapabilities } from "@substrate/contracts/access/capabilities";

import { Link, type LinkProps } from "@tanstack/react-router";

import { useState, type Ref } from "react";

import { SkeletonText } from "../../feedback/skeleton-text";
import { ProjectIcon } from "../projects/project-icon";
import type { Project } from "../types";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ListBody } from "@/components/feedback/list-body";
import { StaleNotice } from "@/components/feedback/stale-notice";
import { MobileSectionNav } from "@/components/layout/mobile-section-nav";
import {
  PageSidebar,
  PageSidebarContent,
  PageSidebarHeader,
} from "@/components/layout/page-layout";
import { actionRow, RowAction, RowActions } from "@/components/layout/row-actions";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Heading } from "@/components/ui/heading";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { preferences } from "@/lib/device-preferences";
import { listPhase } from "@/lib/resource-state";
import { cn } from "cn";
import { ChevronRight, Plus, RotateCcw } from "lucide-react";

export function ProjectSidebar({
  projects,
  archivedProjects = [],
  selectedId,
  loading,
  error,
  onRetry,
  onCreate,
  onSelect,
  onRestore,
  restoringId,
  projectLink,
  createButtonRef,
}: {
  projects: Project[];
  archivedProjects?: Project[];
  selectedId?: string;
  loading: boolean;
  error?: Error | null;
  onRetry: () => void;
  onCreate: () => void;
  onSelect: (id: string) => void;
  onRestore?: (id: string) => void;
  restoringId?: string;
  projectLink: (id: string) => LinkProps;
  createButtonRef?: Ref<HTMLButtonElement>;
}) {
  const phase = listPhase({ items: projects, loading, error });
  const selected = [...projects, ...archivedProjects].find(
    (project) => project.entityId === selectedId,
  );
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
            ...projects.map((project) => ({
              key: project.entityId,
              label: project.name,
              icon: <ProjectIcon image={project.image} />,
              current: selectedId === project.entityId,
              link: { ...projectLink(project.entityId), onClick: () => onSelect(project.entityId) },
            })),
            ...archivedProjects.map((project) => ({
              key: project.entityId,
              label: `${project.name} (Archived)`,
              icon: <ProjectIcon image={project.image} />,
              current: selectedId === project.entityId,
              link: { ...projectLink(project.entityId), onClick: () => onSelect(project.entityId) },
            })),
          ]}
          menuFooter={
            <DropdownMenuItem onSelect={onCreate}>
              <Plus aria-hidden="true" />
              New project
            </DropdownMenuItem>
          }
          actions={
            !selected && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    ref={createButtonRef}
                    size="icon-sm"
                    variant="ghost"
                    aria-label="New project"
                    onClick={onCreate}
                  >
                    <Plus aria-hidden="true" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>New project</TooltipContent>
              </Tooltip>
            )
          }
        />
      }
    >
      <PageSidebarHeader
        title="Projects"
        actions={
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                ref={createButtonRef}
                size="icon-sm"
                variant="ghost"
                aria-label="New project"
                onClick={onCreate}
              >
                <Plus aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>New project</TooltipContent>
          </Tooltip>
        }
      />
      {phase.status === "error" ? null : (
        <PageSidebarContent>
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
              <div className="px-2">
                <ContentNotice
                  variant="inline"
                  title={archivedProjects.length ? "No active projects" : "No projects yet"}
                />
              </div>
            }
            stale={
              <StaleNotice className="px-2" title="Couldn’t load projects" onRetry={onRetry} />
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
              onRestore={onRestore}
              restoringId={restoringId}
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
  onRestore?: (id: string) => void;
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
        <Heading level={3} variant="inherit" className="flex h-7 items-center px-2">
          <CollapsibleTrigger asChild>
            <Button type="button" variant="disclosure" size="xs" className="-ml-2">
              Archived
              <span className="font-normal tabular-nums">{projects.length}</span>
              <ChevronRight
                aria-hidden="true"
                className="transition-transform duration-150 ease-out group-data-[state=open]/archived:rotate-90"
              />
            </Button>
          </CollapsibleTrigger>
        </Heading>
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
                {onRestore &&
                  projectCapabilities({ level: project.level, archived: true }).canArchive && (
                    <RowActions label={`Actions for ${project.name}`} className="pr-1">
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
        <Skeleton className="size-4 shrink-0" />
        <span className="truncate">
          <SkeletonText width={props.width} />
        </span>
      </div>
    );
  }
  return (
    <Button asChild variant="sidebar" className={cn(className, props.fill && "flex-1 shrink")}>
      <Link
        {...props.link}
        aria-current={props.selected ? "page" : undefined}
        onClick={props.onClick}
      >
        <ProjectIcon image={props.project.image} />
        <span className="truncate">{props.project.name}</span>
      </Link>
    </Button>
  );
}

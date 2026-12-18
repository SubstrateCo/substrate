import { skillRepositoryFormSchema } from "@substrate/contracts/agents/forms";
import type { CatalogSkill } from "@substrate/contracts/agents/skill-catalog";
import {
  skillRepositorySchema,
  type SkillSourcePreview,
} from "@substrate/contracts/harness-runtime";

import { revalidateLogic, useForm } from "@tanstack/react-form";

import { DesktopResourceBoundary } from "./configuration-page";
import { CatalogRow } from "@/components/agents/catalog/catalog-row";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ContentNotice } from "@/components/feedback/content-notice";
import { GroupTitle, SettingsList } from "@/components/layout/settings";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TextLink } from "@/components/ui/text-link";
import { ArrowLeft, ArrowRight, Check, Link2, Search } from "lucide-react";

const communitySkillNotice = (
  <p className="text-xs text-muted-foreground">
    Community skills can contain instructions and scripts. Review the source before adding. Adding a
    skill does not grant new permissions.
  </p>
);

export function SkillCatalogBrowser(props: {
  query: string;
  onQuery: (value: string) => void;
  results: CatalogSkill[];
  searching: boolean;
  searchError: string | null;
  selected: { source: string; name?: string } | null;
  onSelect: (value: { source: string; name?: string } | null) => void;
  preview?: SkillSourcePreview;
  previewPending: boolean;
  previewError: string | null;
  onInstall: (source: string, name: string) => void;
  installing: string | null;
  installed: string[];
  available: boolean;
}) {
  const form = useForm({
    defaultValues: { repository: "" },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: { onDynamic: skillRepositoryFormSchema },
    onSubmit: ({ value }) =>
      props.onSelect({ source: skillRepositorySchema.parse(value.repository) }),
  });

  const installButton = (source: string, name: string, namedAria = false) => {
    const added = props.installed.includes(name);
    const label = added ? `${name} added` : `Add ${name}`;
    return (
      <PendingButton
        size="sm"
        aria-label={namedAria ? label : undefined}
        pending={props.installing === name}
        disabled={!!props.installing || added || !props.available}
        onClick={() => props.onInstall(source, name)}
      >
        {added ? <Check /> : undefined}
        {added ? "Added" : "Add skill"}
      </PendingButton>
    );
  };

  if (props.selected) {
    const { source, name: filterName } = props.selected;
    const skills = props.preview?.skills.filter(
      (skill) => !filterName || skill.name === filterName,
    );
    return (
      <div className="grid min-w-0 gap-6">
        <div className="grid gap-3">
          <div className="flex justify-self-start">
            <Button variant="ghost" size="sm" onClick={() => props.onSelect(null)}>
              <ArrowLeft /> Back to search
            </Button>
          </div>
          <GroupTitle
            title={filterName ?? "Repository skills"}
            description={<TextLink href={`https://github.com/${source}`}>{source}</TextLink>}
          />
        </div>
        <DesktopResourceBoundary
          available={props.available}
          variant="inline"
          unavailableTitle="Open this agent on its home desktop to preview and add skills."
          loading={props.previewPending}
          loadingLabel="Reading skills from GitHub…"
          error={!!props.previewError}
          errorTitle={props.previewError ?? ""}
        >
          {skills && (
            <SettingsList label="Skills from this repository">
              {skills.map((skill) => (
                <CatalogRow
                  key={skill.name}
                  name={skill.name}
                  detail={skill.description}
                  actions={installButton(source, skill.name)}
                />
              ))}
              {!skills.length && (
                <li className="px-3 py-4 text-center text-sm text-muted-foreground">
                  No matching skills in this repository.
                </li>
              )}
            </SettingsList>
          )}
        </DesktopResourceBoundary>
        {communitySkillNotice}
      </div>
    );
  }

  const notice = (() => {
    if (props.searchError)
      return { title: "Search is unavailable", description: props.searchError };
    if (props.searching) return { title: "Searching skills…", inline: true };
    if (props.query.trim().length < 2)
      return {
        title: "What would you like your agent to do?",
        description: "Enter at least two characters to find community skills.",
      };
    if (props.results.length === 0)
      return {
        title: "No skills found",
        description: "Try a different search, or import a repository below.",
      };
    return null;
  })();

  return (
    <div className="grid min-w-0 gap-6">
      <div className="grid gap-3">
        <GroupTitle title="Find a skill" />
        <Input
          type="search"
          aria-label="Search skill catalog"
          placeholder="Try design, testing, or writing…"
          value={props.query}
          maxLength={120}
          onChange={(event) => props.onQuery(event.target.value)}
        />
        <p className="text-xs text-muted-foreground">
          Search terms are sent to skills.sh. Telemetry is off.
        </p>
      </div>
      {notice ? (
        <ContentNotice
          variant={notice.inline ? "inline" : "compact"}
          icon={notice.inline ? undefined : Search}
          title={notice.title}
          description={notice.description}
        />
      ) : (
        <>
          {!props.available && (
            <ContentNotice
              variant="inline"
              title="Open this agent on its home desktop to add skills."
            />
          )}
          <SettingsList label="Skill search results">
            {props.results.map((skill) => (
              <CatalogRow
                key={`${skill.source}/${skill.name}`}
                name={skill.name}
                detail={
                  <>
                    <span className="block">{skill.source}</span>
                    <span className="block text-xs">
                      {skill.installs.toLocaleString()} installs
                    </span>
                  </>
                }
                actions={
                  <>
                    <Button variant="outline" size="sm" onClick={() => props.onSelect(skill)}>
                      View <ArrowRight />
                    </Button>
                    {installButton(skill.source, skill.name, true)}
                  </>
                }
              />
            ))}
          </SettingsList>
          {communitySkillNotice}
        </>
      )}
      <div className="grid gap-3 border-t pt-6">
        <GroupTitle
          title="Have a repository?"
          description="Import skills directly from a public GitHub repository."
        />
        <form
          className="flex flex-wrap items-start gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void form.handleSubmit();
          }}
        >
          <form.Field name="repository">
            {(field) => {
              const message = field.state.meta.errors.find(Boolean)?.message;
              return (
                <div className="min-w-0 flex-1 basis-48">
                  <Input
                    aria-label="GitHub repository"
                    placeholder="owner/repository"
                    value={field.state.value}
                    aria-invalid={!!message}
                    onChange={(event) => field.handleChange(event.target.value)}
                  />
                  {message && (
                    <p role="alert" className="mt-2 text-sm text-destructive">
                      {message}
                    </p>
                  )}
                </div>
              );
            }}
          </form.Field>
          <Button type="submit" variant="outline">
            <Link2 /> Import
          </Button>
        </form>
      </div>
    </div>
  );
}

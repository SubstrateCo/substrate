import { skillRepositoryFormSchema } from "@substrate/contracts/agents/forms";
import type { CatalogSkill } from "@substrate/contracts/agents/skill-catalog";
import {
  skillRepositorySchema,
  type SkillSourcePreview,
} from "@substrate/contracts/harness-runtime";

import { revalidateLogic, useForm } from "@tanstack/react-form";

import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ContentNotice } from "@/components/feedback/content-notice";
import { GroupTitle, SettingsList } from "@/components/layout/settings-section";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item";
import { TextLink } from "@/components/ui/text-link";
import { Check, Search, ArrowLeft, ArrowRight, Link2 } from "lucide-react";

export function SkillCatalogBrowser({
  query,
  onQuery,
  results,
  searching,
  searchError,
  selected,
  onSelect,
  preview,
  previewPending,
  previewError,
  onInstall,
  installing,
  installed,
  available,
}: {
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
    onSubmit: ({ value }) => onSelect({ source: skillRepositorySchema.parse(value.repository) }),
  });
  if (selected) {
    const skills = preview?.skills.filter(
      (skill) => !selected.name || skill.name === selected.name,
    );
    return (
      <div className="grid min-w-0 gap-6">
        <div className="grid gap-3">
          <div className="flex justify-self-start">
            <Button variant="ghost" size="sm" onClick={() => onSelect(null)}>
              <ArrowLeft /> Back to search
            </Button>
          </div>
          <GroupTitle
            title={selected.name ?? "Repository skills"}
            description={
              <TextLink href={`https://github.com/${selected.source}`}>{selected.source}</TextLink>
            }
          />
        </div>
        {!available && (
          <ContentNotice
            variant="inline"
            title="Open this agent on its home desktop to preview and add skills."
          />
        )}
        {available && previewPending && (
          <ContentNotice variant="inline" title="Reading skills from GitHub…" />
        )}
        {previewError && <ContentNotice variant="inline" tone="error" title={previewError} />}
        {skills && (
          <SettingsList label="Skills from this repository">
            {skills.map((skill) => {
              const added = installed.includes(skill.name);
              return (
                <li key={skill.name}>
                  <Item>
                    <div className="min-w-0 flex-1 wrap-anywhere">
                      <ItemContent>
                        <ItemTitle>{skill.name}</ItemTitle>
                        <p className="text-sm text-muted-foreground">{skill.description}</p>
                      </ItemContent>
                    </div>
                    <ItemActions>
                      <PendingButton
                        size="sm"
                        pending={installing === skill.name}
                        disabled={!!installing || added || !available}
                        onClick={() => onInstall(selected.source, skill.name)}
                      >
                        {added ? <Check /> : undefined}
                        {added ? "Added" : "Add skill"}
                      </PendingButton>
                    </ItemActions>
                  </Item>
                </li>
              );
            })}
            {!skills.length && (
              <li className="px-3 py-4 text-center text-sm text-muted-foreground">
                No matching skills in this repository.
              </li>
            )}
          </SettingsList>
        )}
        <p className="text-xs text-muted-foreground">
          Community skills can contain instructions and scripts. Review the source before adding.
          Adding a skill does not grant new permissions.
        </p>
      </div>
    );
  }
  return (
    <div className="grid min-w-0 gap-6">
      <div className="grid gap-3">
        <GroupTitle title="Find a skill" />
        <Input
          type="search"
          aria-label="Search skill catalog"
          placeholder="Try design, testing, or writing…"
          value={query}
          maxLength={120}
          onChange={(event) => onQuery(event.target.value)}
        />
        <p className="text-xs text-muted-foreground">
          Search terms are sent to skills.sh. Telemetry is off.
        </p>
      </div>
      {searchError && (
        <ContentNotice
          variant="compact"
          icon={Search}
          title="Search is unavailable"
          description={searchError}
        />
      )}
      {!searchError && searching && <ContentNotice variant="inline" title="Searching skills…" />}
      {!searchError && !searching && query.trim().length < 2 && (
        <ContentNotice
          variant="compact"
          icon={Search}
          title="What would you like your agent to do?"
          description="Enter at least two characters to find community skills."
        />
      )}
      {!searchError && !searching && query.trim().length >= 2 && results.length === 0 && (
        <ContentNotice
          variant="compact"
          icon={Search}
          title="No skills found"
          description="Try a different search, or import a repository below."
        />
      )}
      {!searchError && !searching && results.length > 0 && (
        <>
          {!available && (
            <ContentNotice
              variant="inline"
              title="Open this agent on its home desktop to add skills."
            />
          )}
          <SettingsList label="Skill search results">
            {results.map((skill) => (
              <li key={`${skill.source}/${skill.name}`}>
                <Item>
                  <div className="min-w-0 flex-1 wrap-anywhere">
                    <ItemContent>
                      <ItemTitle>{skill.name}</ItemTitle>
                      <ItemDescription>{skill.source}</ItemDescription>
                      <p className="text-xs text-muted-foreground">
                        {skill.installs.toLocaleString()} installs
                      </p>
                    </ItemContent>
                  </div>
                  <ItemActions>
                    <Button variant="outline" size="sm" onClick={() => onSelect(skill)}>
                      View <ArrowRight />
                    </Button>
                    <PendingButton
                      size="sm"
                      aria-label={
                        installed.includes(skill.name) ? `${skill.name} added` : `Add ${skill.name}`
                      }
                      pending={installing === skill.name}
                      disabled={!!installing || installed.includes(skill.name) || !available}
                      onClick={() => onInstall(skill.source, skill.name)}
                    >
                      {installed.includes(skill.name) ? <Check /> : undefined}
                      {installed.includes(skill.name) ? "Added" : "Add skill"}
                    </PendingButton>
                  </ItemActions>
                </Item>
              </li>
            ))}
          </SettingsList>
          <p className="text-xs text-muted-foreground">
            Community skills can contain instructions and scripts. Review the source before adding.
            Adding a skill does not grant new permissions.
          </p>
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

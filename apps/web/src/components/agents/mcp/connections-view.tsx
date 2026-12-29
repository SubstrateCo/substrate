import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { matchesSearch } from "../device/configuration-sections";
import { scopeDescription } from "./connection-labels";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { ContentNotice } from "@/components/feedback/content-notice";
import { PageSection, PageToolbar } from "@/components/layout/page-layout";
import { SettingsList } from "@/components/layout/settings";
import { Button } from "@/components/ui/button";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { Plus, Store } from "lucide-react";

export function ConnectionsView<T>(props: {
  scope: keyof typeof scopeDescription;
  mobileActions: HTMLDivElement | null;
  items: readonly T[];
  searchFields: (item: T) => string[];
  renderRow: (item: T) => ReactNode;
  canCreate: boolean;
  atLimit?: boolean;
  onCustom: () => void;
  onBrowse: () => void;
}) {
  const wide = useMinWidth("md");
  const [query, setQuery] = useState("");
  const shown = props.items.filter((item) => matchesSearch(query, ...props.searchFields(item)));
  const actions =
    props.canCreate &&
    (wide ? (
      <>
        <Button size="sm" variant="outline" disabled={props.atLimit} onClick={props.onCustom}>
          Add custom
        </Button>
        <Button size="sm" disabled={props.atLimit} onClick={props.onBrowse}>
          <Plus /> Browse catalog
        </Button>
      </>
    ) : (
      <>
        <IconAction label="Add custom" disabled={props.atLimit} onClick={props.onCustom}>
          <Plus aria-hidden />
        </IconAction>
        <IconAction label="Browse catalog" disabled={props.atLimit} onClick={props.onBrowse}>
          <Store aria-hidden />
        </IconAction>
      </>
    ));
  return (
    <PageSection>
      <p className="text-sm text-muted-foreground">{scopeDescription[props.scope]}</p>
      {!wide && props.mobileActions && createPortal(actions, props.mobileActions)}
      <PageToolbar
        search={
          props.items.length
            ? {
                label: "Search connections",
                value: query,
                onChange: setQuery,
              }
            : undefined
        }
        actions={wide || !props.mobileActions ? actions : undefined}
      />
      {props.atLimit && <ContentNotice variant="inline" title="Desktop connection limit reached" />}
      {shown.length ? (
        <SettingsList label="Configured connections">{shown.map(props.renderRow)}</SettingsList>
      ) : (
        <ContentNotice
          variant="inline"
          title={props.items.length ? "No connections match" : "No configured connections"}
        />
      )}
    </PageSection>
  );
}

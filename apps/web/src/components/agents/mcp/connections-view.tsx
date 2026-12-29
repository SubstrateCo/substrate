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
import { Plug, Plus, Search, Store } from "lucide-react";

const emptyTitle = {
  personal: "No personal connections yet",
  workspace: "No workspace connections yet",
  desktop: "No connections on this desktop",
};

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
  const empty = props.items.length === 0;
  const actions =
    props.canCreate &&
    (wide || empty ? (
      <>
        <Button size="sm" variant="outline" disabled={props.atLimit} onClick={props.onCustom}>
          Add custom
        </Button>
        <Button size="sm" disabled={props.atLimit} onClick={props.onBrowse}>
          <Store /> Browse catalog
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
  if (empty) {
    return (
      <ContentNotice
        icon={Plug}
        title={emptyTitle[props.scope]}
        description={
          props.canCreate
            ? scopeDescription[props.scope]
            : "Ask a workspace admin to add a connection for your agents."
        }
        action={actions && <div className="flex flex-wrap justify-center gap-2">{actions}</div>}
      />
    );
  }
  const shown = props.items.filter((item) => matchesSearch(query, ...props.searchFields(item)));
  return (
    <PageSection>
      <p className="text-sm text-muted-foreground">{scopeDescription[props.scope]}</p>
      {!wide && props.mobileActions && createPortal(actions, props.mobileActions)}
      <PageToolbar
        search={{ label: "Search connections", value: query, onChange: setQuery }}
        actions={wide || !props.mobileActions ? actions : undefined}
      />
      {props.atLimit && <ContentNotice variant="inline" title="Desktop connection limit reached" />}
      {shown.length ? (
        <SettingsList label="Configured connections">{shown.map(props.renderRow)}</SettingsList>
      ) : (
        <ContentNotice
          icon={Search}
          title="No matching connections"
          action={
            <Button size="sm" variant="outline" onClick={() => setQuery("")}>
              Clear search
            </Button>
          }
        />
      )}
    </PageSection>
  );
}

import {
  maxHarnessMcpServers,
  maxMcpConnections,
  type McpConnectionView,
} from "@substrate/contracts/harness-runtime";

import { useState, type ReactNode } from "react";

import {
  BuiltInGroup,
  ConfigurationList,
  ConfigurationPage,
  ConfigurationSearch,
} from "../device/configuration-page";
import { CatalogRowStatic } from "../catalog/catalog-row";
import { configurationSections, matchesSearch } from "../device/configuration-section-copy";
import { agentLimitReached, connectionDetail } from "./connection-labels";
import { ConnectionRow, type ConnectionRowActions } from "./connection-row";
import { SettingsNote } from "@/components/layout/settings-section";
import { Button } from "@/components/ui/button";
import { Blocks, Info, Plus } from "lucide-react";

function EmptyRow({ children }: { children: ReactNode }) {
  return <li className="px-3 py-2.5 text-sm text-muted-foreground">{children}</li>;
}

export function McpConnectionsSection({
  agentId,
  views,
  logos,
  available,
  status,
  busy,
  actions,
  onAdd,
}: {
  agentId: string;
  /** Undefined until the desktop lists its connections. */
  views: readonly McpConnectionView[] | undefined;
  /** Catalog logos as data URIs, by catalog ID. */
  logos?: Readonly<Record<string, string>>;
  available: boolean;
  status: ReactNode;
  busy: boolean;
  actions: ConnectionRowActions;
  onAdd: () => void;
}) {
  const [query, setQuery] = useState("");
  const all = views ?? [];
  const full = agentLimitReached(all, agentId);
  const shown = all.filter((view) => {
    const detail = connectionDetail(view.connection);
    return matchesSearch(query, view.connection.name, detail.target);
  });
  const used = shown.filter((view) => view.agentIds.includes(agentId));
  const others = shown.filter((view) => !view.agentIds.includes(agentId));
  const hasOthers = all.some((view) => !view.agentIds.includes(agentId));
  const searching = !!query.trim();
  const copy = configurationSections.mcps;
  const row = (view: McpConnectionView, isUsed: boolean) => (
    <ConnectionRow
      key={view.connection.id}
      view={view}
      logo={view.connection.catalogId ? logos?.[view.connection.catalogId] : undefined}
      used={isUsed}
      busy={busy}
      full={full}
      actions={actions}
    />
  );
  return (
    <ConfigurationPage
      toolbar={
        <>
          {all.length > 0 && (
            <ConfigurationSearch
              label="connections"
              count={all.length}
              value={query}
              onChange={setQuery}
            />
          )}
          <Button
            type="button"
            size="sm"
            className="ml-auto"
            disabled={!available || !views || full || all.length >= maxMcpConnections}
            onClick={onAdd}
          >
            <Plus />
            Add connection
          </Button>
        </>
      }
    >
      {status}
      {views && (
        <ConfigurationList title={copy.listTitle} description={copy.description}>
          {used.length ? (
            used.map((view) => row(view, true))
          ) : (
            <EmptyRow>
              {searching
                ? "No connections match."
                : "This agent uses no connections yet. Add one to give it more tools."}
            </EmptyRow>
          )}
        </ConfigurationList>
      )}
      {views && hasOthers && (
        <ConfigurationList
          title="Other connections on this desktop"
          description="Other agents use these. Use one here without setting it up again."
        >
          {others.length ? (
            others.map((view) => row(view, false))
          ) : (
            <EmptyRow>No connections match.</EmptyRow>
          )}
        </ConfigurationList>
      )}
      {full && (
        <SettingsNote icon={<Info />}>
          This agent uses {maxHarnessMcpServers} connections, the most it can use. Stop using one to
          add another.
        </SettingsNote>
      )}
      <BuiltInGroup
        title="Built-in server"
        description="Substrate connects every session to your workspace. It can't be removed."
        count={1}
        noun="server"
      >
        <ConfigurationList label="Built-in server">
          <CatalogRowStatic
            name="substrate"
            detail="Your Substrate workspace"
            picture={<Blocks aria-hidden="true" className="text-muted-foreground" />}
          />
        </ConfigurationList>
      </BuiltInGroup>
    </ConfigurationPage>
  );
}

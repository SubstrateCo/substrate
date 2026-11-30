import { Link } from "@tanstack/react-router";

import { useState } from "react";

import { ContentNotice } from "@/components/feedback/content-notice";
import { PageSection, PageToolbar, PageToolbarActions } from "@/components/layout/page-layout";
import { Timestamp } from "@/components/time/timestamp";
import { Input } from "@/components/ui/input";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { interfaceLink } from "@/lib/navigation/record-links";
import { ArrowRight, LayoutDashboard, Search } from "lucide-react";

type InterfaceListRow = {
  entityId: string;
  name: string;
  description: string;
  updatedAt: string;
};

export function InterfaceList({
  organizationId,
  interfaces,
}: {
  organizationId: string;
  interfaces: InterfaceListRow[];
}) {
  const [search, setSearch] = useState("");
  const query = search.trim().toLocaleLowerCase();
  const matches = interfaces.filter((item) =>
    `${item.name} ${item.description}`.toLocaleLowerCase().includes(query),
  );

  if (!interfaces.length) {
    return (
      <ContentNotice
        icon={LayoutDashboard}
        title="No interfaces yet"
        description="Ask an agent to build one. For example: “Make me a dashboard of open deals by stage, with a button to mark one won.”"
      />
    );
  }

  return (
    <PageSection>
      <PageToolbar>
        <Input
          type="search"
          aria-label="Search interfaces"
          placeholder="Search interfaces"
          className="w-72 max-w-full"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <PageToolbarActions>
          <span className="text-xs text-muted-foreground">
            {interfaces.length} {interfaces.length === 1 ? "interface" : "interfaces"}
          </span>
        </PageToolbarActions>
      </PageToolbar>
      {matches.length ? (
        <ul aria-label="Interfaces" className="grid gap-2">
          {matches.map((item) => (
            <li key={item.entityId}>
              <Item asChild variant="outline">
                <Link {...interfaceLink(organizationId, item.entityId)}>
                  <ItemMedia variant="icon">
                    <LayoutDashboard aria-hidden="true" />
                  </ItemMedia>
                  <ItemContent className="min-w-0">
                    <ItemTitle>{item.name}</ItemTitle>
                    {item.description && <ItemDescription>{item.description}</ItemDescription>}
                    <span className="text-xs text-muted-foreground">
                      Updated <Timestamp value={item.updatedAt} />
                    </span>
                  </ItemContent>
                  <ItemActions>
                    <ArrowRight aria-hidden="true" className="size-4 text-muted-foreground" />
                  </ItemActions>
                </Link>
              </Item>
            </li>
          ))}
        </ul>
      ) : (
        <ContentNotice
          icon={Search}
          title="No matching interfaces"
          description="Try a different name or keyword."
        />
      )}
    </PageSection>
  );
}

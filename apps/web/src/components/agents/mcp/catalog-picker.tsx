import type { McpCatalogEntry } from "@substrate/contracts/harness-runtime";

import { useState } from "react";

import { matchesSearch } from "../device/configuration-sections";
import { ConnectionBadge } from "./connection-badge";
import { scopeDescription } from "./connection-labels";
import { DialogBody, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Pressable } from "@/components/ui/pressable";
import { desktopCatalog, managedCatalogEntries } from "@/lib/agents/mcp/managed-presets";
import { Check, ChevronRight } from "lucide-react";

export function CatalogPicker(props: {
  scope: keyof typeof scopeDescription;
  logos?: Readonly<Record<string, string>>;
  added?: ReadonlySet<string>;
  onSelect: (entry: McpCatalogEntry) => void;
}) {
  const [query, setQuery] = useState("");
  const entries = props.scope === "desktop" ? desktopCatalog : managedCatalogEntries;
  const shown = entries.filter((item) =>
    matchesSearch(query, item.name, item.publisher, item.description, item.category),
  );
  return (
    <>
      <DialogHeader>
        <DialogTitle>Browse catalog</DialogTitle>
        <DialogDescription>{scopeDescription[props.scope]}</DialogDescription>
      </DialogHeader>
      <DialogBody>
        <div className="grid gap-2 pt-1">
          <Input
            type="search"
            aria-label="Search providers"
            placeholder={`Search ${entries.length} providers`}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <ul aria-label="Supported connections" className="divide-y">
            {shown.map((entry) => {
              const added = props.added?.has(entry.id);
              return (
                <li key={entry.id} className="grid py-1">
                  <Pressable
                    variant="segment"
                    disabled={added}
                    onClick={() => props.onSelect(entry)}
                  >
                    <span className="flex items-center gap-3 p-2 text-left">
                      <ConnectionBadge
                        entry={entry}
                        transport={entry.transport}
                        icon={props.logos?.[entry.id]}
                      />
                      <span className="grid min-w-0 flex-1 gap-1">
                        <span className="text-sm font-medium">{entry.name}</span>
                        <span className="text-xs text-muted-foreground">{entry.description}</span>
                      </span>
                      {added ? (
                        <Check aria-label="Added" className="size-4" />
                      ) : (
                        <ChevronRight aria-hidden className="size-4 text-muted-foreground" />
                      )}
                    </span>
                  </Pressable>
                </li>
              );
            })}
            {!shown.length && (
              <li className="py-2 text-sm text-muted-foreground">No providers match.</li>
            )}
          </ul>
        </div>
      </DialogBody>
    </>
  );
}

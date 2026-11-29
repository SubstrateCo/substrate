import {
  mcpCatalog,
  mcpCatalogCategories,
  type McpCatalogCategory,
  type McpCatalogEntry,
} from "@substrate/contracts/harness-runtime";

import { matchesSearch } from "../device/configuration-section-copy";
import { ConnectionBadge } from "./connection-badge";
import { catalogAuthTag } from "./connection-labels";
import { Tag } from "@/components/feedback/tag";
import { Input } from "@/components/ui/input";
import { Pressable } from "@/components/ui/pressable";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "cn";
import { Check, Plus } from "lucide-react";

export type CatalogCategory = McpCatalogCategory | "all";

const card =
  "flex h-full w-full min-w-0 items-start gap-3 rounded-lg border p-3 text-left transition-colors duration-100 motion-reduce:transition-none";

function CatalogCard({
  entry,
  added,
  onSelect,
}: {
  entry: McpCatalogEntry;
  added: boolean;
  onSelect: () => void;
}) {
  const tags = [...new Set(entry.auth.map(catalogAuthTag))];
  return (
    <li className="min-w-0">
      <Pressable
        className={cn(card, added ? "cursor-default bg-muted/40" : "hover:bg-row-hover")}
        disabled={added}
        onClick={onSelect}
      >
        <ConnectionBadge entry={entry} transport={entry.transport} />
        <span className="grid min-w-0 flex-1 gap-1">
          <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
            <span className="font-medium wrap-anywhere">{entry.name}</span>
            {entry.publisher !== entry.name && (
              <span className="text-xs text-muted-foreground">{entry.publisher}</span>
            )}
          </span>
          <span className="line-clamp-2 text-muted-foreground">{entry.description}</span>
          <span className="flex flex-wrap gap-1 pt-0.5">
            {added ? (
              <Tag tone="success" size="sm" icon={<Check aria-hidden="true" className="size-3" />}>
                Added
              </Tag>
            ) : (
              tags.map((tag) => (
                <Tag key={tag} size="sm">
                  {tag}
                </Tag>
              ))
            )}
            {entry.preview && (
              <Tag tone="warning" size="sm">
                Preview
              </Tag>
            )}
          </span>
        </span>
      </Pressable>
    </li>
  );
}

export function CatalogBrowser({
  query,
  onQuery,
  category,
  onCategory,
  addedIds,
  onSelect,
  onCustom,
}: {
  query: string;
  onQuery: (value: string) => void;
  category: CatalogCategory;
  onCategory: (value: CatalogCategory) => void;
  addedIds: ReadonlySet<string>;
  onSelect: (entry: McpCatalogEntry) => void;
  onCustom: () => void;
}) {
  const shown = mcpCatalog.filter(
    (entry) =>
      (category === "all" || entry.category === category) &&
      matchesSearch(query, entry.name, entry.publisher, entry.description, entry.category),
  );
  // Entries already on this desktop go last, so new choices come first.
  shown.sort((a, b) => Number(addedIds.has(a.id)) - Number(addedIds.has(b.id)));
  const categories: { value: CatalogCategory; label: string }[] = [
    { value: "all", label: "All categories" },
    ...mcpCatalogCategories.map((value) => ({ value, label: value })),
  ];
  return (
    <div className="grid min-w-0 gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="search"
          aria-label="Search MCP servers"
          placeholder={`Search ${mcpCatalog.length} servers`}
          className="min-w-0 flex-1 basis-48"
          value={query}
          maxLength={120}
          onChange={(event) => onQuery(event.target.value)}
        />
        <Select
          value={category}
          onValueChange={(value) =>
            onCategory(categories.find((option) => option.value === value)?.value ?? "all")
          }
        >
          <SelectTrigger aria-label="Category" className="max-w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {categories.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <ul aria-label="MCP servers" className="grid min-w-0 gap-2 sm:grid-cols-2">
        {shown.map((entry) => (
          <CatalogCard
            key={entry.id}
            entry={entry}
            added={addedIds.has(entry.id)}
            onSelect={() => onSelect(entry)}
          />
        ))}
        {shown.length === 0 && (
          <li className="text-sm text-muted-foreground sm:col-span-2">
            No servers match. Add it as a custom server.
          </li>
        )}
        <li className="min-w-0">
          <Pressable className={cn(card, "border-dashed hover:bg-row-hover")} onClick={onCustom}>
            <span
              aria-hidden="true"
              className="grid size-8 shrink-0 place-items-center rounded-md border bg-muted text-muted-foreground"
            >
              <Plus className="size-4" />
            </span>
            <span className="grid min-w-0 flex-1 gap-1">
              <span className="font-medium">Custom server</span>
              <span className="text-muted-foreground">
                Connect any MCP server by URL or by a command on this desktop.
              </span>
            </span>
          </Pressable>
        </li>
      </ul>
    </div>
  );
}

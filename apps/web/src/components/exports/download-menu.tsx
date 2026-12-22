import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Download, FileJson, FileSpreadsheet } from "lucide-react";

export function DownloadMenu({
  label,
  scope,
  urls,
}: {
  label: string;
  scope: string;
  urls: { csv: string; json: string };
}) {
  return (
    <DropdownMenu>
      <ActionTooltip label={label}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={label}>
            <Download aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
      </ActionTooltip>
      <DropdownMenuContent align="end">
        <DownloadMenuItems scope={scope} urls={urls} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function DownloadMenuItems({
  scope,
  urls,
}: {
  scope: string;
  urls: { csv: string; json: string };
}) {
  return (
    <>
      <DropdownMenuLabel>{scope}</DropdownMenuLabel>
      <DropdownMenuSeparator />
      <DropdownMenuItem asChild>
        <a href={urls.csv} download>
          <FileSpreadsheet aria-hidden="true" />
          Download CSV
        </a>
      </DropdownMenuItem>
      <DropdownMenuItem asChild>
        <a href={urls.json} download>
          <FileJson aria-hidden="true" />
          Download JSON
        </a>
      </DropdownMenuItem>
    </>
  );
}

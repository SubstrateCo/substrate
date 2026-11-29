import { composerFormats } from "./composer-formats";
import { Button } from "@/components/ui/button";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export function ComposerToolbar({
  pending,
  onInsert,
}: {
  pending: boolean;
  onInsert: (prefix: string, suffix: string) => void;
}) {
  return (
    <>
      {composerFormats.map(({ label, key, icon: Icon, prefix, suffix }) => (
        <Tooltip key={label}>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              // Phones keep the composer's row for emoji, files, and Send; Markdown still formats.
              className="max-md:hidden"
              aria-label={label}
              aria-keyshortcuts={`Control+${key.toUpperCase()}`}
              disabled={pending}
              onClick={() => onInsert(prefix, suffix)}
            >
              <Icon />
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            {label}
            <KbdGroup className="max-md:hidden">
              <Kbd>Ctrl</Kbd>
              <Kbd>{key.toUpperCase()}</Kbd>
            </KbdGroup>
          </TooltipContent>
        </Tooltip>
      ))}
    </>
  );
}

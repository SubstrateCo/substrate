import { RecordDescription } from "@/components/records/detail/record-description";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Heading } from "@/components/ui/heading";
import { preferences, usePreference } from "@/lib/device-preferences";
import { ChevronDown } from "lucide-react";

export function TaskDescription({
  description,
  onEdit,
}: {
  description?: string;
  onEdit?: () => void;
}) {
  const expanded = usePreference(preferences.taskDescriptionExpanded);
  // A whole first paragraph keeps markdown links and formatting intact.
  const firstParagraph = description?.split(/\r?\n\s*\r?\n/, 1)[0] ?? "";
  const preview =
    description && description.length > 400 && firstParagraph.length <= 320 ? firstParagraph : null;
  if (!description && !onEdit) return null;
  return (
    <section aria-label="Description" className="grid min-w-0 gap-2">
      <Heading level={3} variant="label">
        Description
      </Heading>
      {description && description.length > 400 ? (
        <Collapsible
          open={expanded}
          onOpenChange={(value) => preferences.taskDescriptionExpanded.write(value)}
          asChild
        >
          <div className="grid min-w-0 gap-2">
            {!expanded &&
              (preview ? (
                <RecordDescription description={preview} copyable={false} />
              ) : (
                <div className="line-clamp-3" inert>
                  <RecordDescription description={description} copyable={false} />
                </div>
              ))}
            <CollapsibleContent>
              <RecordDescription description={description} copyable={false} />
            </CollapsibleContent>
            <div className="-ml-2 grid w-fit justify-self-start">
              <CollapsibleTrigger asChild>
                <Button variant="disclosure" size="xs">
                  {expanded ? "Show less" : "Show full description"}
                  <ChevronDown aria-hidden="true" className={expanded ? "rotate-180" : undefined} />
                </Button>
              </CollapsibleTrigger>
            </div>
          </div>
        </Collapsible>
      ) : (
        <RecordDescription description={description} onAdd={onEdit} copyable={false} />
      )}
    </section>
  );
}

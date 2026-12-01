import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ChevronDown } from "lucide-react";

/** The agent's own running notes for one subscription. The owner reads them; only the agent writes. */
export function SubscriptionNotes({ agentName, notes }: { agentName: string; notes: string }) {
  return (
    <Collapsible>
      <CollapsibleTrigger asChild>
        <Button type="button" variant="disclosure" size="xs" className="-ml-2">
          {agentName}’s notes
          <ChevronDown aria-hidden="true" />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <p className="text-sm wrap-anywhere whitespace-pre-wrap text-muted-foreground">{notes}</p>
      </CollapsibleContent>
    </Collapsible>
  );
}

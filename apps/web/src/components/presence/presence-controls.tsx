import { useQuery } from "@tanstack/react-query";

import { availabilityChange, availabilityChoice, availabilityChoiceSchema } from "./availability";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  presencePreferencesOptions,
  useUpdatePresencePreferences,
} from "@/queries/presence/preferences";

export function PresenceControls({ organizationId }: { organizationId: string }) {
  const preferences = useQuery(presencePreferencesOptions(organizationId));
  const update = useUpdatePresencePreferences(organizationId);
  return (
    <div className="space-y-2 px-1">
      {preferences.data ? (
        <Select
          value={availabilityChoice(preferences.data)}
          disabled={update.isPending}
          onValueChange={(value) =>
            update.mutate(availabilityChange(availabilityChoiceSchema.parse(value)))
          }
        >
          <SelectTrigger aria-label="Availability" variant="ghost" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="automatic">Automatic</SelectItem>
            <SelectItem value="hour">Away for 1 hour</SelectItem>
            <SelectItem value="today">Away for today</SelectItem>
            <SelectItem value="away">Away until cleared</SelectItem>
            <SelectItem value="offline">Appear offline</SelectItem>
          </SelectContent>
        </Select>
      ) : (
        <p role="status" className="px-2 text-sm text-muted-foreground">
          {preferences.isError ? "Availability unavailable" : "Loading availability…"}
        </p>
      )}
      <FormMessage error={update.error} errorDescription="Could not save availability." />
    </div>
  );
}

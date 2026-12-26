import { apiErrorMessage } from "@substrate/contracts/http-result";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { CircleAlert } from "lucide-react";

export function FormMessage({
  error,
  errorDescription,
}: {
  error?: Error | string | null;
  errorDescription?: string;
}) {
  if (!error) return null;
  const content = error instanceof Error ? apiErrorMessage(error, errorDescription) : error;
  return (
    <Alert role="alert">
      <CircleAlert className="text-destructive" />
      <AlertDescription>{content}</AlertDescription>
    </Alert>
  );
}

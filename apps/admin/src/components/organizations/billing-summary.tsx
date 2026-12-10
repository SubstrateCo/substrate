import type { OperatorBilling } from "@substrate/contracts/operator";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDateTime } from "@/lib/format/date";

const states = {
  complimentary: "Complimentary",
  trial: "Trial",
  active: "Active",
  past_due: "Past due",
  locked: "Locked",
  deletion_due: "Due for deletion",
};

export function BillingSummary({ billing }: { billing: OperatorBilling }) {
  const date = (value: string | null) => (value ? formatDateTime(value) : "Not set");
  let complimentaryExpiry = "Not complimentary";
  if (billing.complimentary)
    complimentaryExpiry = billing.complimentaryUntil
      ? date(billing.complimentaryUntil)
      : "No expiry";
  const properties = [
    ["Access", states[billing.state]],
    ["Seats", billing.seats],
    ["Trial ends", date(billing.trialEndsAt)],
    ["Complimentary until", complimentaryExpiry],
    ["Complimentary note", billing.complimentaryNote ?? "Not set"],
    ["Subscription", billing.subscriptionStatus?.replaceAll("_", " ") ?? "None"],
    ["Current period ends", date(billing.currentPeriodEnd)],
    ["Previously paid", billing.everPaid ? "Yes" : "No"],
    ["Locked at", date(billing.lockedAt)],
    ["Due for deletion", date(billing.deletionDueAt)],
  ] as const;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Billing</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="divide-y">
          {properties.map(([label, value]) => (
            <div key={label} className="grid gap-2 py-3 sm:grid-cols-2">
              <dt className="text-sm text-muted-foreground">{label}</dt>
              <dd className="text-sm wrap-anywhere">{value}</dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}

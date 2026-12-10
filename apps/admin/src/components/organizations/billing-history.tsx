import type { OperatorOrganizationDetail } from "@substrate/contracts/operator";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Item, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item";
import { formatDateTime } from "@/lib/format/date";

export function BillingHistory({ history }: { history: OperatorOrganizationDetail["history"] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Complimentary access history</CardTitle>
        <CardDescription>Newest 50 changes.</CardDescription>
      </CardHeader>
      <CardContent>
        {history.length === 0 ? (
          <p className="text-sm text-muted-foreground">No complimentary access changes recorded.</p>
        ) : (
          <ul>
            {history.map((entry) => (
              <li key={entry.id}>
                <Item>
                  <ItemContent>
                    <ItemTitle>
                      {entry.action === "comp"
                        ? "Granted complimentary access"
                        : "Removed complimentary access"}
                    </ItemTitle>
                    <p className="text-sm wrap-anywhere">{entry.reason}</p>
                    <ItemDescription>
                      {entry.operatorEmail} · {formatDateTime(entry.createdAt)}
                    </ItemDescription>
                  </ItemContent>
                </Item>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

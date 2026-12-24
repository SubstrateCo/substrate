export function ImpactSummary({ items }: { items: { label: string; count: number }[] }) {
  return (
    <dl
      aria-label="Affected resources"
      className="grid auto-cols-fr grid-flow-col gap-3 rounded-lg bg-inset p-3"
    >
      {items.map(({ label, count }) => (
        <div key={label}>
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="mt-1 text-sm font-medium tabular-nums">{count}</dd>
        </div>
      ))}
    </dl>
  );
}

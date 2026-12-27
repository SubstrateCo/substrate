import type { ModelUsage } from "./usage-summary";

export function ModelLabel({ model }: { model: ModelUsage }) {
  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-2">
      <span
        className="size-2 shrink-0 rounded-sm bg-(--usage-color)"
        style={{ "--usage-color": model.color }}
      />
      <span className="min-w-0 wrap-anywhere whitespace-normal">{model.model}</span>
    </span>
  );
}

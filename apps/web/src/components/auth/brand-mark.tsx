import { cn } from "cn";

export function BrandMark({ className }: { className?: string }) {
  return (
    <span className={cn("flex items-center gap-2 text-sm font-medium", className)}>
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        className="size-6 shrink-0 rounded-md bg-primary text-primary-foreground shadow-surface"
      >
        <g fill="currentColor">
          {["11111", "10000", "11111", "00001", "11111"].flatMap((row, y) =>
            row
              .split("")
              .map((dot, x) => (
                <circle
                  key={`${x}-${y}`}
                  cx={5 + x * 3.5}
                  cy={5 + y * 3.5}
                  r="1.2"
                  opacity={dot === "1" ? 1 : 0.12}
                />
              )),
          )}
        </g>
      </svg>
      <span className="truncate">Substrate</span>
    </span>
  );
}

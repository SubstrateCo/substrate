import { useRef, useState, type CSSProperties, type ReactNode } from "react";

import { Check, Mail } from "lucide-react";

export function SwipeUpdate({
  children,
  onRead,
}: {
  children: ReactNode;
  onRead: (read: boolean) => void;
}) {
  const start = useRef<{ x: number; y: number; horizontal?: boolean } | null>(null);
  const suppressClick = useRef(false);
  const [offset, setOffset] = useState(0);
  const position: CSSProperties & { "--swipe-offset": string } = {
    "--swipe-offset": `${offset}px`,
  };
  return (
    <div
      className="relative min-w-0 touch-pan-y overflow-hidden rounded-lg"
      onPointerDown={(event) => {
        if (event.pointerType !== "touch" || event.isPrimary === false) return;
        start.current = { x: event.clientX, y: event.clientY };
        suppressClick.current = false;
      }}
      onPointerMove={(event) => {
        const origin = start.current;
        if (!origin) return;
        const x = event.clientX - origin.x;
        const y = event.clientY - origin.y;
        if (origin.horizontal === undefined && Math.max(Math.abs(x), Math.abs(y)) > 12) {
          origin.horizontal = Math.abs(x) > Math.abs(y) * 1.5;
          if (origin.horizontal) event.currentTarget.setPointerCapture(event.pointerId);
        }
        if (origin.horizontal) setOffset(Math.max(-120, Math.min(120, x)));
      }}
      onPointerUp={(event) => {
        const origin = start.current;
        const delta = origin ? event.clientX - origin.x : 0;
        suppressClick.current = origin?.horizontal === true;
        if (origin?.horizontal && Math.abs(delta) >= 80) onRead(delta > 0);
        start.current = null;
        setOffset(0);
      }}
      onPointerCancel={() => {
        start.current = null;
        setOffset(0);
      }}
      onClickCapture={(event) => {
        if (!suppressClick.current) return;
        event.preventDefault();
        event.stopPropagation();
        suppressClick.current = false;
      }}
    >
      {offset !== 0 && (
        <div
          aria-hidden="true"
          className="absolute inset-0 flex items-center justify-between bg-inset px-4 text-xs text-muted-foreground"
        >
          <span className="flex items-center gap-2">
            {offset > 0 && (
              <>
                <Check className="size-4" /> Read
              </>
            )}
          </span>
          <span className="flex items-center gap-2">
            {offset < 0 && (
              <>
                Unread <Mail className="size-4" />
              </>
            )}
          </span>
        </div>
      )}
      <div className="relative translate-x-(--swipe-offset) bg-surface" style={position}>
        {children}
      </div>
    </div>
  );
}

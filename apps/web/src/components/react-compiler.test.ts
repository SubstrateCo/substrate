import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { transform } from "oxc-transform-react";

/**
 * The React Compiler memoises a component only when it can compile all of it. One unsupported
 * statement makes it skip the whole component silently, and then every render recreates its
 * values. These components render once per row or feed a context that every row reads.
 */
const hotPaths = [
  "agent-work/conversation/conversation-agent-work.tsx",
  "agent-work/conversation/agent-work-slot.tsx",
  "agents/agent-avatar.tsx",
  "calendar/workspace/calendar-week.tsx",
  "context/notifications/notification-list.tsx",
  "crm/crm-workspace.tsx",
  "calendar/workspace/calendar-workspace.tsx",
  "dictation/dictation-control.tsx",
  "layout/page-layout/page-body.tsx",
  "media-settings/media-settings.tsx",
  "meetings/idle/idle-call.ts",
  "meetings/meeting-workspace-provider.tsx",
  "meetings/room/meeting-room-view.tsx",
  "meetings/room/meeting-stage.tsx",
  "meetings/session/meeting-session.tsx",
  "meetings/session/meeting-track.tsx",
  "meetings/window/meeting-window.tsx",
  "messaging/composer/composer-drafts.tsx",
  "messaging/composer/composer-view.tsx",
  "messaging/conversations/conversation-pane.tsx",
  "messaging/conversations/sidebar/conversation-sidebar.tsx",
  "messaging/messages/item/message-item.tsx",
  "messaging/messages/list/message-list.tsx",
  "messaging/workspace/messaging-workspace.tsx",
  "messaging/workspace/use-sidebar-organizer.tsx",
  "realtime/realtime-connection.tsx",
  "table/app-table.tsx",
  "tables/grid/table-grid.tsx",
  "tasks/archive/archive-actions.ts",
  "tasks/board/task-board.tsx",
  "tasks/list/task-list.tsx",
  "workspace/mobile-workspace-nav.tsx",
];

async function compile(path: string) {
  const file = fileURLToPath(new URL(path, import.meta.url));
  const result = await transform(file, readFileSync(file, "utf8"), {
    jsx: { runtime: "automatic", development: false, refresh: false },
    reactCompiler: { reportDiagnostics: true },
  });
  return {
    code: result.code,
    bailouts: result.errors.filter((error) => error.severity !== "Warning"),
  };
}

/** The cache check that guards the compiled line containing `text`, if one does. */
function cacheCheck(code: string, text: string) {
  const lines = code.split("\n");
  const index = lines.findIndex((line) => line.includes(text));
  if (index < 0) throw new Error(`${text} is not in the compiled output.`);
  const indent = (line: string) => line.length - line.trimStart().length;
  let level = indent(lines[index]!);
  for (let at = index - 1; at >= 0 && level > 0; at--) {
    const line = lines[at]!;
    if (!line.trim() || indent(line) >= level) continue;
    if (/^\s*if \(\$\[\d+\] !== /.test(line)) return line.trim();
    level = indent(line);
  }
  return undefined;
}

describe("hot-path components compile with the React Compiler", () => {
  for (const path of hotPaths)
    test(path, async () => {
      const { bailouts } = await compile(path);
      expect(bailouts.map((error) => error.message)).toEqual([]);
    });
});

test("the agent-work context value is reused until agent work changes", async () => {
  // A new value on each pane render re-rendered four slots in every message row.
  const { code } = await compile("agent-work/conversation/conversation-agent-work.tsx");
  expect(cacheCheck(code, "= narrowable(forMessages)")).toBeDefined();
});

test("the sidebar organizer is not rebuilt when the caller's removal handler changes", async () => {
  // The workspace passes a new handler on each render; every memoised sidebar row receives the
  // organizer, so caching it on that handler re-rendered all rows.
  const { code } = await compile("messaging/workspace/use-sidebar-organizer.tsx");
  const check = cacheCheck(code, "onRemoved: removed");
  expect(check).toBeDefined();
  expect(check).not.toMatch(/!== onRemoved\b/);
});

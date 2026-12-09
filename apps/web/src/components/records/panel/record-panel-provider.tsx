import { useCallback, useRef, useState, type ReactNode } from "react";

import { RecordPanelContext, type FileDrop, type RecordPanel } from "./record-panel-context";
import { preferences, usePreference } from "@/lib/device-preferences";
import {
  sectionState,
  withSectionState,
  withoutPanelChoices,
  type RecordPanelType,
} from "@/lib/records/panel-sections";

/** Gives a record's sections the person's saved choices for this kind of record. */
export function RecordPanelProvider({
  type,
  children,
}: {
  type: RecordPanelType;
  children: ReactNode;
}) {
  const saved = usePreference(preferences.recordPanelSections);
  const [addBar, setAddBar] = useState<HTMLElement | null>(null);
  const [toolBar, setToolBar] = useState<HTMLElement | null>(null);
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const [discussionBar, setDiscussionBar] = useState<HTMLElement | null>(null);
  const [fileDrop, setFileDrop] = useState<FileDrop | null>(null);
  const registerFileDrop = useCallback((drop: FileDrop) => {
    setFileDrop(() => drop);
    return () => setFileDrop((current: FileDrop | null) => (current === drop ? null : current));
  }, []);
  const panel: RecordPanel = {
    type,
    state: (id) => sectionState(saved, type, id),
    setState: (id, state) =>
      preferences.recordPanelSections.write(withSectionState(saved, type, id, state)),
    reset: () => preferences.recordPanelSections.write(withoutPanelChoices(saved, type)),
    addBar,
    setAddBar,
    toolBar,
    setToolBar,
    menuTrigger,
    discussionBar,
    setDiscussionBar,
    fileDrop,
    registerFileDrop,
  };
  return <RecordPanelContext.Provider value={panel}>{children}</RecordPanelContext.Provider>;
}

import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  type RefObject,
} from "react";

import type { PanelSectionId, RecordPanelType, SectionState } from "@/lib/records/panel-sections";

export type FileDrop = (files: File[]) => void;

export type RecordPanel = {
  type: RecordPanelType;
  state: (id: PanelSectionId) => SectionState;
  setState: (id: PanelSectionId, state: SectionState) => void;
  reset: () => void;
  /** Where empty sections put their add actions. */
  addBar: HTMLElement | null;
  setAddBar: (element: HTMLElement | null) => void;
  /** Where empty sections put tools that are not about adding, such as following the record. */
  toolBar: HTMLElement | null;
  setToolBar: (element: HTMLElement | null) => void;
  menuTrigger: RefObject<HTMLButtonElement | null>;
  discussionBar: HTMLElement | null;
  setDiscussionBar: (element: HTMLElement | null) => void;
  fileDrop: FileDrop | null;
  registerFileDrop: (drop: FileDrop) => () => void;
};

export const RecordPanelContext = createContext<RecordPanel | null>(null);

/** The record panel around a section, or null in views that show every section as it is. */
export function useRecordPanel() {
  return useContext(RecordPanelContext);
}

/** Whether a section shows its body. Outside a record panel every section is open. */
export function useSectionOpen(id: PanelSectionId) {
  const panel = useRecordPanel();
  return !panel || panel.state(id) === "open";
}

/**
 * Lets files dropped anywhere on the panel reach a section that is not shown, such as an empty
 * Attachments section. Pass null while the section shows its own drop zone.
 */
export function usePanelFileDrop(drop: FileDrop | null) {
  const panel = useRecordPanel();
  const latest = useRef(drop);
  useLayoutEffect(() => {
    latest.current = drop;
  });
  const active = drop !== null;
  const register = panel?.registerFileDrop;
  useEffect(() => {
    if (!register || !active) return;
    return register((files) => latest.current?.(files));
  }, [active, register]);
}

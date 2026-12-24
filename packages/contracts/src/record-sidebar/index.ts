export { compareSidebarOrder, placeInSidebarOrder, type SidebarOrdered } from "./order";
export { recordSidebarRequest, recordSidebarMutation } from "./input";

export type { SidebarRecordType as RecordSidebarType } from "../records/registry";

export type RecordSidebar = {
  sections: { id: string; name: string }[];
  items: { id: string; sectionId: string | null; sidebarSortKey: string | null }[];
};

export type RecordSidebarAction =
  | { action: "create"; name: string; entityId?: string }
  | { action: "rename"; sectionId: string; name: string }
  | { action: "delete"; sectionId: string }
  | { action: "reorder"; sectionIds: string[] }
  | {
      action: "place";
      entityId: string;
      sectionId: string | null;
      afterEntityId: string | null;
    };

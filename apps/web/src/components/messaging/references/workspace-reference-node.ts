import { createContext } from "react";

import {
  ReferenceNodeView,
  type WorkspaceReference,
} from "@/components/messaging/references/entity-reference";
import { referenceToken } from "@/components/messaging/references/reference-editor-document";
import { Node } from "@tiptap/core";
import { ReactNodeViewRenderer } from "@tiptap/react";

export const ReferencesContext = createContext(new Map<string, WorkspaceReference>());

export const WorkspaceReferenceNode = Node.create({
  name: "workspaceReference",
  group: "inline",
  inline: true,
  atom: true,
  selectable: false,
  addAttributes: () => ({ kind: { default: "person" }, id: { default: "" } }),
  renderHTML: () => ["span", {}, "Workspace reference"],
  renderText: ({ node }) => referenceToken(node),
  addNodeView: () => ReactNodeViewRenderer(ReferenceNodeView),
});

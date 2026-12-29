import type { WorkspaceView } from "./workspace-ui";

/** The DOM id of the Visual or Source tab, under the editor's own id prefix. */
export const workspaceTabId = (idBase: string, view: WorkspaceView): string =>
  `${idBase}-view-tab-${view}`;

/** The DOM id of the panel both tabs control. */
export const workspacePanelId = (idBase: string): string => `${idBase}-view-panel`;

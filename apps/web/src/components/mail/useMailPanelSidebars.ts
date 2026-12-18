import { SidebarResizeHandle, useResizableSidebar } from "../ui/SidebarResizeHandle";
import {
  NAV_RAIL_COLLAPSED_WIDTH,
  RESIZABLE_SIDEBARS,
  SIDEBAR_MIN_MAIN_WIDTH,
} from "../ui/sidebarWidth";

export { SidebarResizeHandle };

export function useMailPanelSidebars(folderRailCollapsed: boolean) {
  const foldersResize = useResizableSidebar({
    config: RESIZABLE_SIDEBARS.mailFolders,
    enabled: !folderRailCollapsed,
    minViewportWidth: 1024,
    reservedWidth:
      NAV_RAIL_COLLAPSED_WIDTH + RESIZABLE_SIDEBARS.mailList.minWidth + SIDEBAR_MIN_MAIN_WIDTH,
  });
  const listResize = useResizableSidebar({
    config: RESIZABLE_SIDEBARS.mailList,
    enabled: true,
    reservedWidth:
      NAV_RAIL_COLLAPSED_WIDTH +
      (foldersResize.active ? foldersResize.width : 0) +
      SIDEBAR_MIN_MAIN_WIDTH,
  });
  return { foldersResize, listResize };
}

import type { ComputedRef, Ref } from 'vue'
import { createContext } from 'reka-ui'

// Edited to sketch A (phase-3 plan D8, PROVENANCE.md): the width is the DESIGN.md `sidebar` token (232 px, stock
// 16rem) docked and in the drawer (stock 18rem); docked from 1024 px (stock 768); the `sidebar_state` cookie and the
// Ctrl/Cmd+B shortcut are removed (sketch A draws neither).
export const SIDEBAR_WIDTH = 'var(--spacing-sidebar)'
export const SIDEBAR_WIDTH_MOBILE = 'var(--spacing-sidebar)'
export const SIDEBAR_MOBILE_BREAKPOINT = 1024

export const [useSidebar, provideSidebarContext] = createContext<{
  state: ComputedRef<'expanded' | 'collapsed'>
  open: Ref<boolean>
  setOpen: (value: boolean) => void
  isMobile: Ref<boolean>
  openMobile: Ref<boolean>
  setOpenMobile: (value: boolean) => void
  toggleSidebar: () => void
}>('Sidebar')

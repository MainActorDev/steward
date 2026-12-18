import type { ComputedRef, Ref } from 'vue'
import { createContext } from 'reka-ui'

// sketch A: `sidebar: 232px` (design-a.DESIGN.md), the same width in the drawer below 1024 px
export const SIDEBAR_WIDTH = '14.5rem'
export const SIDEBAR_WIDTH_MOBILE = '14.5rem'
export const SIDEBAR_WIDTH_ICON = '3rem'
// sketch A: off-canvas drawer below 1024 px; no keyboard shortcut, no cookie (not drawn)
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

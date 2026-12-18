import type { HTMLAttributes } from 'vue'

// Trimmed to what sketch A's shell uses (PROVENANCE.md): the provider, the sidebar and its context. Groups and items
// are sketch A's own markup inside the sidebar (layouts/AppShell.vue).
export interface SidebarProps {
  side?: 'left' | 'right'
  class?: HTMLAttributes['class']
}

export { default as Sidebar } from './Sidebar.vue'
export { default as SidebarProvider } from './SidebarProvider.vue'

export { useSidebar } from './utils'

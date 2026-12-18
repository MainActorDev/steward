<script setup lang="ts">
import type { SidebarProps } from '.'
import { cn } from '@/lib/utils'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { useSidebar } from './utils'

// Edited to sketch A (D8): docked, the sidebar is sketch A's `.a-side` column of the `.a-shell` grid (stock: a fixed
// container plus a gap element, `md:` breakpoint); below 1024 px it is the Sheet drawer at the same `sidebar` width
// (stock `w-3/4 sm:max-w-sm` = 384 px is not kept). Only the `offcanvas` behaviour is kept.
defineOptions({
  inheritAttrs: false,
})

const props = withDefaults(defineProps<SidebarProps>(), {
  side: 'left',
})

const { isMobile, openMobile, setOpenMobile } = useSidebar()
</script>

<template>
  <Sheet v-if="isMobile" :open="openMobile" @update:open="setOpenMobile">
    <SheetContent
      data-sidebar="sidebar"
      data-slot="sidebar"
      data-mobile="true"
      :side="side"
      :show-close-button="false"
      :class="cn('a-side a-side-drawer', props.class)"
      v-bind="$attrs"
    >
      <SheetTitle class="sr">Main menu</SheetTitle>
      <SheetDescription class="sr">Project switcher, pages and your account</SheetDescription>
      <slot />
    </SheetContent>
  </Sheet>

  <aside
    v-else
    data-slot="sidebar"
    data-sidebar="sidebar"
    :data-side="side"
    :class="cn('a-side', props.class)"
    v-bind="$attrs"
  >
    <slot />
  </aside>
</template>

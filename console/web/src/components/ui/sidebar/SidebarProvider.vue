<script setup lang="ts">
import type { HTMLAttributes, Ref } from 'vue'
import { useMediaQuery, useVModel } from '@vueuse/core'
import { cn } from '@/lib/utils'
import { computed, ref } from 'vue'
import { provideSidebarContext, SIDEBAR_MOBILE_BREAKPOINT, SIDEBAR_WIDTH } from './utils'

// Edited to sketch A (D8): no cookie (stock reads and writes `sidebar_state`), no Ctrl/Cmd+B listener, no
// TooltipProvider (the shell has no tooltips); the wrapper is sketch A's `.a-shell` grid.
const props = withDefaults(defineProps<{
  defaultOpen?: boolean
  open?: boolean
  class?: HTMLAttributes['class']
}>(), {
  defaultOpen: true,
  open: undefined,
})

const emits = defineEmits<{
  'update:open': [open: boolean]
}>()

const isMobile = useMediaQuery(`(max-width: ${SIDEBAR_MOBILE_BREAKPOINT - 1}px)`)
const openMobile = ref(false)

const open = useVModel(props, 'open', emits, {
  defaultValue: props.defaultOpen ?? false,
  passive: (props.open === undefined) as false,
}) as Ref<boolean>

function setOpen(value: boolean) {
  open.value = value
}

function setOpenMobile(value: boolean) {
  openMobile.value = value
}

function toggleSidebar() {
  return isMobile.value ? setOpenMobile(!openMobile.value) : setOpen(!open.value)
}

const state = computed(() => open.value ? 'expanded' : 'collapsed')

provideSidebarContext({
  state,
  open,
  setOpen,
  isMobile,
  openMobile,
  setOpenMobile,
  toggleSidebar,
})
</script>

<template>
  <div
    data-slot="sidebar-wrapper"
    :style="{ '--sidebar-width': SIDEBAR_WIDTH }"
    :class="cn('a-shell', props.class)"
    v-bind="$attrs"
  >
    <slot />
  </div>
</template>

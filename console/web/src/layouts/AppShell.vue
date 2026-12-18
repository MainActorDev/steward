<script setup lang="ts">
/** Sketch A's shell (variant-a.js:24-57, :171) on the edited shadcn-vue Sidebar copy (D8). The provider is here; the
 *  layout that reads the sidebar context is its child. */
import { SidebarProvider } from '@/components/ui/sidebar';
import ShellLayout from './ShellLayout.vue';
</script>

<template>
  <SidebarProvider>
    <ShellLayout />
  </SidebarProvider>
</template>

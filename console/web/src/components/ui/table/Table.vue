<script setup lang="ts">
import type { HTMLAttributes } from 'vue'
import { cn } from '@/lib/utils'
import { vScrollFocus } from '@/lib/scrollFocus'

const props = defineProps<{
  class?: HTMLAttributes['class']
}>()
</script>

<template>
  <div v-scroll-focus data-slot="table-container" class="table-wrap">
    <table data-slot="table" :class="cn('tbl', props.class)">
      <slot />
    </table>
  </div>
</template>

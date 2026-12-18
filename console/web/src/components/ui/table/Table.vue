<script setup lang="ts">
import type { HTMLAttributes } from 'vue'
import { cn } from '@/lib/utils'

const props = defineProps<{
  class?: HTMLAttributes['class']
}>()
</script>

<template>
  <div data-slot="table-container" class="table-wrap">
    <table data-slot="table" :class="cn('tbl', props.class)">
      <slot />
    </table>
  </div>
</template>

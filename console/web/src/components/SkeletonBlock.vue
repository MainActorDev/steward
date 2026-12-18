<script setup lang="ts">
/** A loading block of `lines` bars, 80/55/65/40 % wide (sketch core.js:140: `skelBlock`), for pages that are not one
 *  table (the trace header, Usage, System). */
import { Skeleton } from '@/components/ui/skeleton';

defineProps<{ lines: number }>();
const WIDTHS = ['w-[80%]', 'w-[55%]', 'w-[65%]', 'w-[40%]'];
</script>

<template>
  <div class="skel-block" aria-busy="true" aria-label="Loading" role="status"><Skeleton v-for="i in lines" :key="i" :class="WIDTHS[(i - 1) % 4]" /></div>
</template>

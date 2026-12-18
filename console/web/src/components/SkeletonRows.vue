<script setup lang="ts">
/** Loading rows in the table's real layout (sketch core.js:139): `rows` × `cols`, bar widths 70/45/60/35/50 %; with
 *  `head`, the table's own header stays on screen above them (the Runs list, blocks.js:93; `num` = right-aligned). */
import { computed } from 'vue';
import { Skeleton } from '@/components/ui/skeleton';
import { vScrollFocus } from '@/lib/scrollFocus';

const props = withDefaults(defineProps<{ rows: number; cols?: number; head?: string[]; num?: number[] }>(), { cols: 0, head: () => [], num: () => [] });
const WIDTHS = ['w-[70%]', 'w-[45%]', 'w-[60%]', 'w-[35%]', 'w-[50%]'];
const n = computed(() => props.head.length || props.cols);
</script>

<template>
  <div v-scroll-focus class="table-wrap">
    <table class="tbl" aria-busy="true" aria-label="Loading">
      <thead v-if="head.length"><tr><th v-for="(h, i) in head" :key="h" scope="col" :class="{ num: num.includes(i) }">{{ h }}</th></tr></thead>
      <tbody>
        <tr v-for="r in rows" :key="r" class="skel-row">
          <td v-for="c in n" :key="c"><Skeleton :class="WIDTHS[(c - 1) % 5]" /></td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

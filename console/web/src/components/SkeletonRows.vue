<script setup lang="ts">
/** Loading rows in the table's real layout (sketch core.js:139): `rows` × `cols`, bar widths 70/45/60/35/50 %. */
import { Skeleton } from '@/components/ui/skeleton';

defineProps<{ rows: number; cols: number }>();
const WIDTHS = ['w-[70%]', 'w-[45%]', 'w-[60%]', 'w-[35%]', 'w-[50%]'];
</script>

<template>
  <div class="table-wrap">
    <table class="tbl" aria-busy="true" aria-label="Loading">
      <tbody>
        <tr v-for="r in rows" :key="r" class="skel-row">
          <td v-for="c in cols" :key="c"><Skeleton :class="WIDTHS[(c - 1) % 5]" /></td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

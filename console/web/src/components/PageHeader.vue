<script setup lang="ts">
/** A page's breadcrumb, title, sub line and actions (sketch variant-a.js:57, :96, :137). `line`: an extra sub line
 *  between the title and the sub line (steward serve S5: the run page's "Caller: …", sketch serve.js). */
</script>

<template>
  <nav v-if="$slots.crumbs" class="a-crumbs" aria-label="Breadcrumb"><slot name="crumbs" /></nav>
  <div class="a-head">
    <div class="a-head-t">
      <h1><slot /></h1>
      <div v-if="$slots.line" class="a-sub"><slot name="line" /></div>
      <div v-if="$slots.sub" class="a-sub"><slot name="sub" /></div>
    </div>
    <div v-if="$slots.actions" class="a-head-act"><slot name="actions" /></div>
  </div>
</template>

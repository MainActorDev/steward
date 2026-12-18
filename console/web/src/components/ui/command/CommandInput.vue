<script setup lang="ts">
import type { ListboxFilterProps } from 'reka-ui'

import type { HTMLAttributes } from 'vue'
import { SearchIcon } from '@lucide/vue'
import { reactiveOmit } from '@vueuse/core'
import { cn } from '@/lib/utils'
import { ListboxFilter, useForwardProps } from 'reka-ui'
import { useCommand } from '.'

// Edited to sketch A (PROVENANCE.md): the input sits in sketch A's `.search` label (icon + input,
// `variant-a.js:53`) instead of the stock InputGroup, so input-group and textarea are not copied.
defineOptions({
  inheritAttrs: false,
})

const props = defineProps<ListboxFilterProps & {
  class?: HTMLAttributes['class']
}>()

const delegatedProps = reactiveOmit(props, 'class')

const forwardedProps = useForwardProps(delegatedProps)

const { filterState } = useCommand()
</script>

<template>
  <label data-slot="command-input-wrapper" :class="cn('search', props.class)">
    <SearchIcon class="ic" :size="14" aria-hidden="true" />
    <ListboxFilter
      v-bind="{ ...forwardedProps, ...$attrs }"
      v-model="filterState.search"
      data-slot="command-input"
      auto-focus
    />
  </label>
</template>

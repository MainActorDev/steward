<script lang="ts" setup>
import type { ToasterProps } from 'vue-sonner'
import { reactiveOmit } from '@vueuse/core'
import { cn } from '@/lib/utils'
import { Toaster as Sonner } from 'vue-sonner'

// Edited to sketch A (PROVENANCE.md): one plain toast at the bottom centre in `text-inverse` on `text-primary`
// (sketch A's `.toast`, base.css), unstyled by vue-sonner; the stock per-type icons and the inline colour variables
// (`hsl(var(--popover) / 0.9)` …) are removed: the sketch's toasts are one line of text with no icon.
const props = defineProps<ToasterProps>()
const delegatedProps = reactiveOmit(props, 'class', 'toastOptions', 'position')
</script>

<template>
  <Sonner
    :class="cn('toaster', props.class)"
    :position="props.position ?? 'bottom-center'"
    :toast-options="props.toastOptions ?? { unstyled: true, classes: { toast: 'toast' } }"
    v-bind="delegatedProps"
  />
</template>

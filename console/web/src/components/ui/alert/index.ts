import type { VariantProps } from 'class-variance-authority'
import { cva } from 'class-variance-authority'

export { default as Alert } from './Alert.vue'

// Edited to sketch A (PROVENANCE.md): the variants are sketch A's callouts (`.callout-*`, base.css); the title,
// description and action parts are not copied (the callout body is the sketch's `<strong>` + `<p>`).
export const alertVariants = cva('callout', {
  variants: {
    variant: {
      danger: 'callout-danger',
      warning: 'callout-warning',
      info: 'callout-info',
    },
  },
  defaultVariants: {
    variant: 'info',
  },
})

export type AlertVariants = VariantProps<typeof alertVariants>

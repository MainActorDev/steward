import type { VariantProps } from 'class-variance-authority'
import { cva } from 'class-variance-authority'

export { default as Badge } from './Badge.vue'

// Edited to sketch A (PROVENANCE.md): the variants are sketch A's status pill tones (`.pill-*`, base.css).
export const badgeVariants = cva(
  'pill',
  {
    variants: {
      variant: {
        success: 'pill-success',
        danger: 'pill-danger',
        warning: 'pill-warning',
        info: 'pill-info',
        neutral: 'pill-neutral',
      },
    },
    defaultVariants: {
      variant: 'neutral',
    },
  },
)

export type BadgeVariants = VariantProps<typeof badgeVariants>

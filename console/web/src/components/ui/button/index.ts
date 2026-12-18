import type { VariantProps } from 'class-variance-authority'
import { cva } from 'class-variance-authority'

export { default as Button } from './Button.vue'

// Edited to sketch A (PROVENANCE.md): the variants are sketch A's button classes (`.btn`, base.css), styled in
// src/styles/app.css on the DESIGN.md tokens; the stock Tailwind strings are not kept.
export const buttonVariants = cva(
  'btn',
  {
    variants: {
      variant: {
        default: 'btn-primary',
        secondary: 'btn-secondary',
        ghost: 'btn-ghost',
        destructive: 'btn-danger',
      },
      size: {
        'default': '',
        'sm': 'btn-sm',
        'icon-sm': 'btn-icon-sm',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
)

export type ButtonVariants = VariantProps<typeof buttonVariants>

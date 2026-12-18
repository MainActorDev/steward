import type { ClassValue } from 'clsx'
import { clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'

/** class names joined and de-duplicated (shadcn-vue's `cn`, on clsx + tailwind-merge instead of the `cn` package, P15) */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs))
}

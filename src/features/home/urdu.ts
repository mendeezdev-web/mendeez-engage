import { isUrdu } from '@/features/campaigns/data'
import { cn } from '@/lib/utils'

/**
 * Props for a free-text block or field: Urdu text gets the Urdu font and right-to-left direction;
 * other text follows its own direction. Pass `cls` when the element has its own classes, because the spread replaces className.
 */
export function textProps(text: string, cls?: string) {
  return isUrdu(text) ? { dir: 'rtl' as const, lang: 'ur', className: cn(cls, 'urdu') } : { dir: 'auto' as const, className: cls }
}

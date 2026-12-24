/**
 * The logo (D-214): "Raseed" over "Stock", drawn from outlines (scripts/make-icons.mjs), one drawing for both languages.
 * Decorative: the app's name is always in text beside it or in the link around it. `on` is the surface it sits on.
 */
export function BrandMark({ on = 'light', className = 'h-10' }: { on?: 'light' | 'dark'; className?: string }) {
  return <img src={`/icons/logo-on-${on}.svg`} alt="" aria-hidden width={120} height={77} className={`w-auto shrink-0 ${className}`} />;
}

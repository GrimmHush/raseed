/**
 * The logo (D-214): "Raseed" over "Stock", drawn from outlines (scripts/make-icons.mjs), one drawing for both languages.
 * Decorative: the app's name is always in text beside it or in the link around it. `on` is the surface it sits on;
 * without it, the panel of the theme.
 */
export function BrandMark({ on, className = 'h-10' }: { on?: 'light' | 'dark'; className?: string }) {
  if (on) return <Logo on={on} className={className} />;
  // Both, chosen by the stylesheet and not by the script, so a page printed in dark carries the logo for paper.
  return (
    <>
      <Logo on="light" className={`dark:hidden ${className}`} />
      <Logo on="dark" className={`hidden dark:block ${className}`} />
    </>
  );
}

function Logo({ on, className }: { on: 'light' | 'dark'; className: string }) {
  return <img src={`/icons/logo-on-${on}.svg`} alt="" aria-hidden width={120} height={77} className={`w-auto shrink-0 ${className}`} />;
}

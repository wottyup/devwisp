import { forwardRef } from 'react'
import type { LucideProps } from 'lucide-react'
import './LevelBars.css'

// Adapted from UI Moments Level Bars, MIT © 2026 guanmo-ai.
// Full license: public/third-party/ui-moments-level-bars-LICENSE.txt.
export const LevelBars = forwardRef<SVGSVGElement, LucideProps>(function LevelBars(
  { size = 24, color, className, children, strokeWidth: _strokeWidth, absoluteStrokeWidth: _absoluteStrokeWidth, ...props }, ref,
) {
  const accessible = children != null || Object.keys(props).some(key => key === 'role' || key.startsWith('aria-'))
  return <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 100 100"
    fill="currentColor" stroke="none" color={color} {...props} ref={ref}
    className={['lucide', 'lucide-loader-circle', 'app-level-bars', className].filter(Boolean).join(' ')}
    aria-hidden={accessible ? props['aria-hidden'] : true}>
    {children}
    {[13.5, 29.5, 45.5, 61.5, 77.5].map((x, index) => <rect key={x} className={`app-level-bars__bar app-level-bars__bar--${index}`} x={x} y={20} width={9} height={60} rx={4.5} />)}
  </svg>
})

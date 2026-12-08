import { lazy, Suspense } from 'react'
import { OrbFallback } from './OrbFallback'

// The 3D code (three.js, R3F, drei) is split into its own chunk so the page text appears immediately.
const HeroScene = lazy(() => import('./HeroScene'))

export function HeroSceneLoader() {
  return (
    <Suspense fallback={<OrbFallback />}>
      <HeroScene />
    </Suspense>
  )
}

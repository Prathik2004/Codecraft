import { lazy, Suspense } from 'react'

const LearningScene = lazy(() =>
  import('./LearningScene').then((module) => ({ default: module.LearningScene })),
)

function SceneFallback() {
  return (
    <div className="learning-scene learning-scene-fallback" aria-hidden="true">
      <div className="learning-scene-art">
        <span className="fallback-orbit fallback-orbit-one" />
        <span className="fallback-orbit fallback-orbit-two" />
        <span className="fallback-object fallback-object-one" />
        <span className="fallback-object fallback-object-two" />
        <span className="fallback-object fallback-object-three" />
      </div>
    </div>
  )
}

export function LearningSceneLoader({ variant }: { variant: 'login' | 'progress' }) {
  return (
    <Suspense fallback={<SceneFallback />}>
      <LearningScene variant={variant} />
    </Suspense>
  )
}

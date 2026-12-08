import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { Float, MeshDistortMaterial, RoundedBox, Sparkles } from '@react-three/drei'
import { Component, useEffect, useRef, useState, type ReactNode } from 'react'
import type { Group } from 'three'
import { OrbFallback } from './OrbFallback'

type BlockSpec = {
  position: [number, number, number]
  size: [number, number, number]
  color: string
  rotation: [number, number, number]
  speed: number
}

const blocks: BlockSpec[] = [
  { position: [-2.05, 1.45, 0.4], size: [0.95, 0.62, 0.22], color: '#5bbad2', rotation: [0.3, 0.5, -0.2], speed: 1.3 },
  { position: [2.15, 1.1, -0.3], size: [0.72, 0.72, 0.22], color: '#86efac', rotation: [-0.2, -0.5, 0.3], speed: 1.1 },
  { position: [1.95, -1.5, 0.5], size: [1.05, 0.5, 0.22], color: '#d7b16e', rotation: [0.25, -0.4, 0.15], speed: 1.5 },
  { position: [-2.0, -1.35, -0.2], size: [0.62, 0.62, 0.22], color: '#5bbad2', rotation: [-0.3, 0.45, -0.3], speed: 1.2 },
]

function Rig({ reduced }: { reduced: boolean }) {
  const group = useRef<Group>(null)
  // Shrink the whole scene on narrow screens so the side blocks stay inside the canvas.
  const fit = Math.min(1, useThree((state) => state.viewport.width) / 6.4)
  useFrame((state, delta) => {
    const rig = group.current
    if (!rig) return
    const targetY = reduced ? 0 : state.pointer.x * 0.45
    const targetX = reduced ? 0 : -state.pointer.y * 0.3
    rig.rotation.y += (targetY - rig.rotation.y) * Math.min(delta * 2.5, 1)
    rig.rotation.x += (targetX - rig.rotation.x) * Math.min(delta * 2.5, 1)
  })

  return (
    <group ref={group} scale={fit}>
      <Float speed={reduced ? 0 : 1.4} rotationIntensity={reduced ? 0 : 0.4} floatIntensity={reduced ? 0 : 0.9}>
        <mesh scale={1.55}>
          <icosahedronGeometry args={[1, 24]} />
          <MeshDistortMaterial
            color="#1985a1"
            emissive="#0b4a5c"
            emissiveIntensity={0.55}
            roughness={0.12}
            metalness={0.35}
            distort={reduced ? 0 : 0.38}
            speed={reduced ? 0 : 1.6}
          />
        </mesh>
      </Float>

      <mesh rotation={[1.25, 0.2, 0.4]} scale={2.55}>
        <torusGeometry args={[1, 0.012, 12, 160]} />
        <meshBasicMaterial color="#5bbad2" transparent opacity={0.65} />
      </mesh>
      <mesh rotation={[1.9, -0.4, -0.5]} scale={2.95}>
        <torusGeometry args={[1, 0.008, 12, 160]} />
        <meshBasicMaterial color="#c6e7dc" transparent opacity={0.4} />
      </mesh>

      {blocks.map((block) => (
        <Float
          key={block.position.join()}
          speed={reduced ? 0 : block.speed}
          rotationIntensity={reduced ? 0 : 1.1}
          floatIntensity={reduced ? 0 : 1.6}
        >
          <RoundedBox
            args={block.size}
            radius={0.09}
            smoothness={5}
            position={block.position}
            rotation={block.rotation}
          >
            <meshPhysicalMaterial
              color={block.color}
              roughness={0.2}
              metalness={0.1}
              clearcoat={1}
              clearcoatRoughness={0.12}
              emissive={block.color}
              emissiveIntensity={0.28}
            />
          </RoundedBox>
        </Float>
      ))}

      {!reduced && <Sparkles count={55} scale={[7, 5, 3]} size={2.4} speed={0.35} opacity={0.75} color="#e8eaec" />}
    </group>
  )
}

class SceneBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch(error: unknown) {
    console.warn('The 3D hero could not start; showing the CSS fallback.', error)
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

export default function HeroScene() {
  const host = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(true)
  const [reduced, setReduced] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches)

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = () => setReduced(media.matches)
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [])

  // Stop rendering while the hero is scrolled out of view or the tab is hidden.
  useEffect(() => {
    const element = host.current
    if (!element) return
    let onScreen = true
    const update = () => setVisible(onScreen && document.visibilityState === 'visible')
    const observer = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting
      update()
    })
    observer.observe(element)
    document.addEventListener('visibilitychange', update)
    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', update)
    }
  }, [])

  return (
    <div ref={host} className="lp-scene" aria-hidden="true">
      <SceneBoundary fallback={<OrbFallback />}>
        <Canvas
          dpr={[1, 1.6]}
          camera={{ position: [0, 0, 7.2], fov: 40 }}
          frameloop={reduced ? 'demand' : visible ? 'always' : 'never'}
          gl={{ alpha: true, antialias: true, powerPreference: 'high-performance' }}
        >
          <ambientLight intensity={0.7} />
          <directionalLight position={[3, 4, 5]} intensity={2.4} />
          <pointLight position={[-4, 1.5, 3]} intensity={38} color="#5bbad2" />
          <pointLight position={[4, -2, 2]} intensity={30} color="#86efac" />
          <Rig reduced={reduced} />
        </Canvas>
      </SceneBoundary>
    </div>
  )
}

import * as THREE from 'three'
import { useEffect, useRef } from 'react'

type SceneVariant = 'login' | 'progress'

type FloatingObject = {
  object: THREE.Object3D
  baseY: number
  phase: number
}

export function LearningScene({ variant }: { variant: SceneVariant }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    const host = canvas?.parentElement
    if (!canvas || !host) return

    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: true,
        powerPreference: 'low-power',
      })
    } catch (error) {
      console.warn('WebGL is unavailable; showing the CSS scene fallback.', error)
      host.classList.add('learning-scene-fallback')
      return
    }

    host.classList.remove('learning-scene-fallback')
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5))
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.2

    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 60)
    camera.position.set(0, 0, variant === 'login' ? 8.5 : 9)

    scene.add(new THREE.AmbientLight(0xc5c3c6, 1.35))
    const keyLight = new THREE.DirectionalLight(0xffffff, 3.2)
    keyLight.position.set(3, 5, 7)
    scene.add(keyLight)
    const tealLight = new THREE.PointLight(0x1985a1, 32, 24)
    tealLight.position.set(-5, 1.8, 3)
    scene.add(tealLight)
    const rimLight = new THREE.PointLight(0x5bbad2, 19, 20)
    rimLight.position.set(4, -2, -3)
    scene.add(rimLight)

    const world = new THREE.Group()
    scene.add(world)
    const floatingObjects: FloatingObject[] = []
    const palette = [0x1985a1, 0x426575, 0x596875, 0x337f91, 0x6a7e89]

    if (variant === 'login') {
      const coverMaterials = palette.map((color) => new THREE.MeshStandardMaterial({
        color,
        roughness: 0.38,
        metalness: 0.18,
      }))
      const pageMaterial = new THREE.MeshStandardMaterial({ color: 0xdcdcdd, roughness: 0.82 })
      const spineMaterial = new THREE.MeshStandardMaterial({ color: 0x173b48, roughness: 0.52 })
      const bookPositions = [
        { x: -0.75, y: -0.95, z: 0.15, rotation: -0.18, scale: 1.04 },
        { x: 0.7, y: -0.15, z: -0.45, rotation: 0.2, scale: 0.9 },
        { x: -0.45, y: 0.95, z: -0.8, rotation: -0.26, scale: 0.82 },
        { x: 1.05, y: 1.15, z: 0.35, rotation: 0.28, scale: 0.65 },
      ]

      bookPositions.forEach((position, index) => {
        const book = new THREE.Group()
        const bottomCover = new THREE.Mesh(new THREE.BoxGeometry(1.65, 0.055, 1.12), coverMaterials[index])
        const pages = new THREE.Mesh(new THREE.BoxGeometry(1.53, 0.18, 1.04), pageMaterial)
        const topCover = new THREE.Mesh(new THREE.BoxGeometry(1.65, 0.055, 1.12), coverMaterials[index])
        const spine = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.31, 1.14), spineMaterial)
        const coverMark = new THREE.Mesh(
          new THREE.BoxGeometry(0.46, 0.012, 0.02),
          new THREE.MeshStandardMaterial({ color: 0xd7b16e, roughness: 0.5, metalness: 0.25 }),
        )
        bottomCover.position.y = -0.12
        topCover.position.y = 0.12
        spine.position.x = -0.75
        coverMark.position.set(0.08, 0.154, 0.34)
        book.add(bottomCover, pages, topCover, spine, coverMark)
        book.position.set(position.x, position.y, position.z)
        book.rotation.set(0.14 + index * 0.045, 0.12, position.rotation)
        book.scale.setScalar(position.scale)
        world.add(book)
        floatingObjects.push({ object: book, baseY: position.y, phase: index * 1.4 })
      })
    } else {
      const baseMaterial = new THREE.MeshStandardMaterial({ color: 0x383b3f, roughness: 0.7 })
      palette.forEach((color, index) => {
        const height = [0.85, 1.55, 1.18, 2.15, 1.38][index]
        const group = new THREE.Group()
        group.position.x = (index - 2) * 1.08

        const pedestal = new THREE.Mesh(
          new THREE.CylinderGeometry(0.53, 0.58, 0.12, 40),
          baseMaterial,
        )
        pedestal.position.y = -1.08
        const tower = new THREE.Mesh(
          new THREE.CylinderGeometry(0.34, 0.43, height, 40),
          new THREE.MeshStandardMaterial({
            color,
            roughness: 0.38,
            metalness: 0.24,
          }),
        )
        tower.position.y = -1.02 + height / 2
        const crown = new THREE.Mesh(
          new THREE.TorusGeometry(0.34, 0.035, 10, 48),
          new THREE.MeshStandardMaterial({ color: 0xdcdcdd, roughness: 0.28, metalness: 0.45 }),
        )
        crown.rotation.x = Math.PI / 2
        crown.position.y = -1.02 + height
        group.add(pedestal, tower, crown)
        world.add(group)
        floatingObjects.push({ object: group, baseY: 0, phase: index * 0.72 })
      })
    }

    const orbitMaterial = new THREE.MeshBasicMaterial({
      color: 0x5bbad2,
      transparent: true,
      opacity: 0.32,
    })
    const orbit = new THREE.Mesh(new THREE.TorusGeometry(2.42, 0.018, 8, 100), orbitMaterial)
    orbit.rotation.set(1.18, 0.22, -0.28)
    orbit.scale.set(variant === 'progress' ? 1.55 : 1, 1, 1)
    world.add(orbit)

    const pointerTarget = new THREE.Vector2(0, 0)
    const pointerRotation = new THREE.Vector2(0, 0)
    const startedAt = performance.now()
    const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)')
    let inViewport = true
    let pageVisible = document.visibilityState === 'visible'
    let frameId = 0

    const resize = () => {
      const { width, height } = host.getBoundingClientRect()
      if (width === 0 || height === 0) return
      renderer.setSize(width, height, false)
      camera.aspect = width / height
      camera.updateProjectionMatrix()
      draw()
    }

    const draw = () => {
      if (!inViewport || !pageVisible) return
      if (motionPreference.matches) {
        renderer.render(scene, camera)
        return
      }
      if (!frameId) frameId = window.requestAnimationFrame(render)
    }

    const render = () => {
      frameId = 0
      if (!inViewport || !pageVisible) return

      const elapsed = (performance.now() - startedAt) / 1000
      pointerRotation.x += (pointerTarget.x - pointerRotation.x) * 0.035
      pointerRotation.y += (pointerTarget.y - pointerRotation.y) * 0.035
      world.rotation.y = Math.sin(elapsed * 0.18) * 0.12 + pointerRotation.x
      world.rotation.x = Math.sin(elapsed * 0.14) * 0.035 + pointerRotation.y
      floatingObjects.forEach(({ object, baseY, phase }) => {
        object.position.y = baseY + Math.sin(elapsed * 0.8 + phase) * 0.08
      })
      orbit.rotation.z = -0.28 + elapsed * 0.035
      renderer.render(scene, camera)
      frameId = window.requestAnimationFrame(render)
    }

    const onPointerMove = (event: PointerEvent) => {
      const bounds = host.getBoundingClientRect()
      pointerTarget.x = ((event.clientX - bounds.left) / bounds.width - 0.5) * 0.2
      pointerTarget.y = ((event.clientY - bounds.top) / bounds.height - 0.5) * 0.14
    }
    const onPointerLeave = () => pointerTarget.set(0, 0)
    const onVisibilityChange = () => {
      pageVisible = document.visibilityState === 'visible'
      if (pageVisible) draw()
      else {
        window.cancelAnimationFrame(frameId)
        frameId = 0
      }
    }
    const onMotionChange = () => {
      window.cancelAnimationFrame(frameId)
      frameId = 0
      draw()
    }
    const resizeObserver = new ResizeObserver(resize)
    const intersectionObserver = new IntersectionObserver(([entry]) => {
      inViewport = entry.isIntersecting
      if (inViewport) draw()
      else {
        window.cancelAnimationFrame(frameId)
        frameId = 0
      }
    })

    resizeObserver.observe(host)
    intersectionObserver.observe(host)
    host.addEventListener('pointermove', onPointerMove)
    host.addEventListener('pointerleave', onPointerLeave)
    document.addEventListener('visibilitychange', onVisibilityChange)
    motionPreference.addEventListener('change', onMotionChange)

    return () => {
      window.cancelAnimationFrame(frameId)
      resizeObserver.disconnect()
      intersectionObserver.disconnect()
      host.removeEventListener('pointermove', onPointerMove)
      host.removeEventListener('pointerleave', onPointerLeave)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      motionPreference.removeEventListener('change', onMotionChange)
      scene.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return
        object.geometry.dispose()
        const materials = Array.isArray(object.material) ? object.material : [object.material]
        materials.forEach((material) => material.dispose())
      })
      renderer.dispose()
    }
  }, [variant])

  return (
    <div className="learning-scene" aria-hidden="true">
      <canvas ref={canvasRef} />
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

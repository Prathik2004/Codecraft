import { gsap } from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { ChevronDown } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

gsap.registerPlugin(ScrollTrigger)

/**
 * Scroll-driven story: a kid winds up and throws a book, it tumbles across the stage,
 * lands, opens, and its pages reveal a few words. Every movement is scrubbed by scroll
 * position (the section is pinned) — nothing plays on its own.
 *
 * All positions come from one coordinate system per layout, so the kid's hand, the
 * book's flight path, the pages and the text always line up.
 */

type Layout = {
  w: number
  h: number
  kidX: number
  ground: number
  kidScale: number
  bookX: number
  bookY: number
  pageW: number
  pageH: number
  arc: number
  spark: number
  titleSize: number
  lineSize: number
  pillW: number
  pillSize: number
}

const WIDE: Layout = {
  w: 1000, h: 600, kidX: 165, ground: 548, kidScale: 1.1,
  bookX: 500, bookY: 285, pageW: 230, pageH: 290, arc: 175, spark: 300,
  titleSize: 42, lineSize: 18, pillW: 330, pillSize: 19,
}
const NARROW: Layout = {
  w: 600, h: 800, kidX: 92, ground: 750, kidScale: 1.0,
  bookX: 300, bookY: 305, pageW: 245, pageH: 310, arc: 170, spark: 250,
  titleSize: 46, lineSize: 22, pillW: 310, pillSize: 20,
}

const RELEASE_ANGLE = -100 // arm angle (deg) at the instant the book leaves the hand
const HELD_SCALE = 0.42 // closed book is small in the hand, then grows as it flies toward the viewer
const SHOULDER_F = { x: 30, y: -135 }
const SHOULDER_B = { x: -30, y: -135 }
const ARM_LENGTH = 90

const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const rad = (deg: number) => (deg * Math.PI) / 180

type Pose = {
  arm: number; back: number; hop: number
  fly: number; rot: number; scale: number; bump: number
  land: number; open: number
  w1: number; w2: number; w3: number; spark: number
}

const START: Pose = {
  arm: -30, back: 8, hop: 0, fly: 0, rot: 0, scale: HELD_SCALE, bump: 0,
  land: 0, open: 0, w1: 0, w2: 0, w3: 0, spark: 0,
}
const STAR = 'M0,-11 L3,-3 L11,0 L3,3 L0,11 L-3,3 L-11,0 L-3,-3Z'

function useNarrow() {
  const [narrow, setNarrow] = useState(() => window.matchMedia('(max-width: 700px)').matches)
  useEffect(() => {
    const media = window.matchMedia('(max-width: 700px)')
    const onChange = () => setNarrow(media.matches)
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [])
  return narrow
}

export function ScrollBookStory() {
  const narrow = useNarrow()
  const L = narrow ? NARROW : WIDE
  const section = useRef<HTMLElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const svg = useRef<SVGSVGElement>(null)
  const hint = useRef<HTMLDivElement>(null)
  const bar = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    const root = svg.current
    if (!root) return
    const node = (id: string) => root.querySelector<SVGElement>(`[data-id="${id}"]`)!
    const n = {
      hop: node('hop'), armF: node('armF'), armB: node('armB'),
      book: node('book'), inner: node('inner'), cover: node('cover'), left: node('left'),
      crease: node('crease'), podium: node('podium'),
      w1: node('w1'), w2: node('w2'), w3: node('w3'),
      stars: Array.from(root.querySelectorAll<SVGElement>('[data-star]')),
    }
    const pose: Pose = { ...START }

    const hand = (angle: number) => ({
      x: L.kidX + L.kidScale * (SHOULDER_F.x - ARM_LENGTH * Math.sin(rad(angle))),
      y: L.ground + L.kidScale * (SHOULDER_F.y + ARM_LENGTH * Math.cos(rad(angle))),
    })
    const release = hand(RELEASE_ANGLE)

    const render = () => {
      n.armF.setAttribute('transform', `translate(${SHOULDER_F.x} ${SHOULDER_F.y}) rotate(${pose.arm})`)
      n.armB.setAttribute('transform', `translate(${SHOULDER_B.x} ${SHOULDER_B.y}) rotate(${pose.back})`)
      n.hop.setAttribute('transform', `translate(0 ${-16 * Math.sin(Math.PI * pose.hop)})`)

      // While not thrown, the book rides in the hand; afterwards it follows a parabolic arc.
      let x: number
      let y: number
      if (pose.fly <= 0) {
        const h = hand(pose.arm)
        x = h.x
        y = h.y
      } else {
        x = lerp(release.x, L.bookX, pose.fly)
        y = lerp(release.y, L.bookY, pose.fly) - L.arc * 4 * pose.fly * (1 - pose.fly)
      }
      y -= 22 * Math.sin(Math.PI * pose.bump)

      const o = pose.open
      n.book.setAttribute('transform', `translate(${x} ${y}) rotate(${pose.rot}) scale(${pose.scale})`)
      // Keeps the closed book centred, then slides the spine to the centre as it opens.
      n.inner.setAttribute('transform', `translate(${(-L.pageW / 2) * (1 - o)} 0)`)
      n.cover.setAttribute('transform', `scale(${Math.max(0.0001, 1 - 2 * o)} 1)`)
      n.cover.style.display = o >= 0.5 ? 'none' : ''
      n.left.setAttribute('transform', `scale(${Math.max(0.0001, 2 * o - 1)} 1)`)
      n.left.style.display = o > 0.5 ? '' : 'none'
      n.crease.style.opacity = String(o)
      n.podium.style.opacity = String(pose.land)

      ;([['w1', pose.w1], ['w2', pose.w2], ['w3', pose.w3]] as const).forEach(([id, value]) => {
        const el = n[id]
        el.style.opacity = String(value)
        el.setAttribute('transform', `translate(0 ${(1 - value) * 12})`)
      })

      n.stars.forEach((star, i) => {
        const angle = (i / n.stars.length) * Math.PI * 2 + 0.3
        const radius = 40 + pose.spark * L.spark * (0.75 + 0.25 * ((i % 3) / 2))
        star.setAttribute(
          'transform',
          `translate(${L.bookX + Math.cos(angle) * radius} ${L.bookY + Math.sin(angle) * radius * 0.78}) scale(${0.6 + 0.7 * Math.sin(Math.PI * pose.spark)})`,
        )
        star.style.opacity = String(Math.sin(Math.PI * pose.spark))
      })
    }

    root.classList.add('lp-sb-ready')

    const context = gsap.context(() => {
      const tl = gsap.timeline({
        defaults: { ease: 'none', onUpdate: render },
        scrollTrigger: {
          trigger: section.current,
          start: 'top top',
          end: () => `+=${Math.round(window.innerHeight * (narrow ? 1.7 : 1.5))}`,
          pin: stage.current,
          scrub: 0.4,
          anticipatePin: 1,
          invalidateOnRefresh: true,
          onUpdate: (self) => {
            if (bar.current) bar.current.style.transform = `scaleY(${self.progress})`
          },
        },
      })

      tl.to(hint.current, { opacity: 0, duration: 0.05, onUpdate: undefined }, 0.01)
      // Wind-up, then a fast throw.
      tl.to(pose, { arm: 160, back: -28, duration: 0.14, ease: 'power2.inOut' }, 0.08)
      tl.to(pose, { arm: RELEASE_ANGLE, duration: 0.08, ease: 'power2.in' }, 0.22)
      tl.to(pose, { hop: 1, duration: 0.12, ease: 'none' }, 0.22)
      tl.to(pose, { back: 10, duration: 0.08, ease: 'power2.out' }, 0.26)
      // Follow-through.
      tl.to(pose, { arm: -125, duration: 0.1, ease: 'power2.out' }, 0.3)
      // Flight: arc, tumble, and grow toward the viewer.
      tl.to(pose, { fly: 1, duration: 0.28, ease: 'none' }, 0.3)
      tl.to(pose, { rot: 720, duration: 0.28, ease: 'power1.out' }, 0.3)
      tl.to(pose, { scale: 1, duration: 0.28, ease: 'power1.inOut' }, 0.3)
      // Landing.
      tl.to(pose, { bump: 1, duration: 0.07, ease: 'none' }, 0.58)
      tl.to(pose, { land: 1, duration: 0.07, ease: 'power1.out' }, 0.58)
      // Book opens: cover swings, inside page unfolds.
      tl.to(pose, { open: 1, duration: 0.18, ease: 'power2.inOut' }, 0.65)
      // The kid cheers.
      tl.to(pose, { arm: -175, back: -150, duration: 0.1, ease: 'power2.out' }, 0.68)
      // Sparkle burst, then the words, one after another.
      tl.to(pose, { spark: 1, duration: 0.14, ease: 'power1.out' }, 0.8)
      tl.to(pose, { w1: 1, duration: 0.06, ease: 'power1.out' }, 0.83)
      tl.to(pose, { w2: 1, duration: 0.06, ease: 'power1.out' }, 0.89)
      tl.to(pose, { w3: 1, duration: 0.06, ease: 'power1.out' }, 0.94)
      tl.to({}, { duration: 0 }, 1)
    }, section)

    render()
    const refresh = () => ScrollTrigger.refresh()
    void document.fonts?.ready.then(refresh)
    window.addEventListener('load', refresh)

    return () => {
      window.removeEventListener('load', refresh)
      context.revert()
      root.classList.remove('lp-sb-ready')
    }
  }, [L, narrow])

  const { pageW: W, pageH: H } = L

  const arm = (sleeve: string) => (
    <>
      <line x1="0" y1="0" x2="0" y2="46" stroke={sleeve} strokeWidth="21" strokeLinecap="round" />
      <line x1="0" y1="40" x2="0" y2="80" stroke="#f6c9a6" strokeWidth="15" strokeLinecap="round" />
      <circle cx="0" cy="88" r="10.5" fill="#f6c9a6" />
    </>
  )

  return (
    <section className="lp-sbook" id="story-book" ref={section} aria-labelledby="sbook-title">
      <div className="lp-sstage" ref={stage}>
        <div className="lp-sbook-head">
          <span className="lp-eyebrow">YOUR CLASSES, ORGANISED</span>
          <h2 id="sbook-title">Every good class starts<br /><span className="lp-gradient-text">with good records.</span></h2>
        </div>

        <div className="lp-sbook-wrap">
          <svg
            ref={svg}
            className="lp-sbook-svg"
            viewBox={`0 0 ${L.w} ${L.h}`}
            preserveAspectRatio="xMidYMid meet"
            role="img"
            aria-label="A kid throws a book. It flies across the scene, lands, and opens to reveal: Records, every student in one place; Classes, attendance, quizzes and payments; and Less admin, more teaching."
          >
            <defs>
              <linearGradient id="lpb-shirt" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#86efac" /><stop offset="1" stopColor="#1985a1" /></linearGradient>
              <linearGradient id="lpb-cover" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#1985a1" /><stop offset="1" stopColor="#0f5468" /></linearGradient>
              <linearGradient id="lpb-floor" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#1985a1" stopOpacity="0" /><stop offset=".5" stopColor="#1985a1" stopOpacity=".55" /><stop offset="1" stopColor="#5bbad2" stopOpacity="0" /></linearGradient>
              <linearGradient id="lpb-crease" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#000" stopOpacity="0" /><stop offset=".5" stopColor="#1d2124" stopOpacity=".28" /><stop offset="1" stopColor="#000" stopOpacity="0" /></linearGradient>
              <radialGradient id="lpb-podium" cx=".5" cy=".5" r=".5"><stop offset="0" stopColor="#1985a1" stopOpacity=".7" /><stop offset="1" stopColor="#1985a1" stopOpacity="0" /></radialGradient>
            </defs>

            {/* floor line */}
            <rect x="0" y={L.ground + 4} width={L.w} height="3" fill="url(#lpb-floor)" opacity=".7" />

            {/* kid — drawn in local units: feet at (0,0), facing right */}
            <g transform={`translate(${L.kidX} ${L.ground}) scale(${L.kidScale})`}>
              <ellipse cx="0" cy="3" rx="58" ry="9" fill="#000" opacity=".4" />
              <g data-id="hop" data-dyn>
                <g data-id="armB" data-dyn>{arm('#167a94')}</g>
                <rect x="-25" y="-74" width="21" height="66" rx="10" fill="#33373b" />
                <rect x="4" y="-74" width="21" height="66" rx="10" fill="#33373b" />
                <ellipse cx="-10" cy="-7" rx="19" ry="8.5" fill="#f8fafc" />
                <ellipse cx="18" cy="-7" rx="19" ry="8.5" fill="#f8fafc" />
                <rect x="-35" y="-154" width="70" height="94" rx="25" fill="url(#lpb-shirt)" />
                <text x="0" y="-100" textAnchor="middle" fontSize="21" fontWeight="800" fill="#fff" fontFamily="ui-monospace, Consolas, monospace">{'</>'}</text>
                <circle cx="0" cy="-192" r="40" fill="#f6c9a6" />
                <path d="M-42,-196 C-47,-246 47,-248 42,-196 C31,-217 -27,-219 -42,-196Z" fill="#2a2f33" />
                <circle cx="-14" cy="-190" r="3.4" fill="#2a2f33" />
                <circle cx="15" cy="-190" r="3.4" fill="#2a2f33" />
                <path d="M-12,-176 Q1,-165 14,-176" fill="none" stroke="#2a2f33" strokeWidth="3" strokeLinecap="round" />
                <circle cx="-25" cy="-179" r="6" fill="#86efac" opacity=".45" />
                <circle cx="26" cy="-179" r="6" fill="#86efac" opacity=".45" />
                <g data-id="armF" data-dyn>{arm('#1985a1')}</g>
              </g>
            </g>

            {/* landing pad */}
            <ellipse data-id="podium" data-dyn cx={L.bookX} cy={L.bookY + H / 2 + 22} rx={W * 1.05} ry="22" fill="url(#lpb-podium)" />

            {/* book — spine at local x=0 */}
            <g data-id="book" data-dyn>
              <g data-id="inner">
                {/* page-stack edge gives the closed book some thickness */}
                <rect x="7" y={H / 2 - 4} width={W - 6} height="10" rx="3" fill="#e8dcc2" />
                {/* right page (revealed when the cover swings away) */}
                <g>
                  <rect x="0" y={-H / 2} width={W} height={H} rx="9" fill="#fff8ec" />
                  {[0, 1, 2, 3, 4].map((i) => (
                    <line key={i} x1="22" x2={W - 22} y1={H / 2 - 44 - i * 14} y2={H / 2 - 44 - i * 14} stroke="#1d2124" strokeOpacity=".07" />
                  ))}
                  <g data-id="w2" style={{ opacity: 0 }}>
                    <text x={W / 2} y={-H / 2 + 52} textAnchor="middle" className="lp-sb-num">02</text>
                    <text x={W / 2} y="-18" textAnchor="middle" className="lp-sb-title" fontSize={L.titleSize}>Classes</text>
                    <text x={W / 2} y="26" textAnchor="middle" className="lp-sb-line" fontSize={L.lineSize}>Attendance.</text>
                    <text x={W / 2} y={26 + L.lineSize * 1.5} textAnchor="middle" className="lp-sb-line" fontSize={L.lineSize}>Quizzes.</text>
                    <text x={W / 2} y={26 + L.lineSize * 3} textAnchor="middle" className="lp-sb-line lp-sb-accent" fontSize={L.lineSize}>Payments.</text>
                  </g>
                </g>
                {/* inside-left page (unfolds as the cover opens) */}
                <g data-id="left">
                  <rect x={-W} y={-H / 2} width={W} height={H} rx="9" fill="#12414f" />
                  <rect x={-W + 8} y={-H / 2 + 8} width={W - 8} height={H - 16} rx="5" fill="#fff8ec" />
                  {[0, 1, 2, 3, 4].map((i) => (
                    <line key={i} x1={-W + 28} x2={-22} y1={H / 2 - 44 - i * 14} y2={H / 2 - 44 - i * 14} stroke="#1d2124" strokeOpacity=".07" />
                  ))}
                  <g data-id="w1" style={{ opacity: 0 }}>
                    <text x={-W / 2 + 4} y={-H / 2 + 52} textAnchor="middle" className="lp-sb-num">01</text>
                    <text x={-W / 2 + 4} y="-18" textAnchor="middle" className="lp-sb-title" fontSize={L.titleSize}>Records</text>
                    <text x={-W / 2 + 4} y="26" textAnchor="middle" className="lp-sb-line" fontSize={L.lineSize}>Every student,</text>
                    <text x={-W / 2 + 4} y={26 + L.lineSize * 1.5} textAnchor="middle" className="lp-sb-line lp-sb-accent" fontSize={L.lineSize}>one place.</text>
                  </g>
                </g>
                <rect data-id="crease" x="-12" y={-H / 2} width="24" height={H} fill="url(#lpb-crease)" style={{ opacity: 0 }} />
                {/* closed cover (swings away first) */}
                <g data-id="cover">
                  <rect x="0" y={-H / 2} width={W} height={H} rx="9" fill="url(#lpb-cover)" />
                  <rect x="0" y={-H / 2} width="17" height={H} rx="6" fill="#12414f" />
                  <rect x="17" y={-H / 2} width="3" height={H} fill="#fff" opacity=".12" />
                  <circle cx={W / 2 + 9} cy="-26" r="40" fill="#fff" opacity=".16" />
                  <text x={W / 2 + 9} y="-14" textAnchor="middle" fontSize="38" fontWeight="800" fill="#fff" fontFamily="ui-monospace, Consolas, monospace">{'</>'}</text>
                  <text x={W / 2 + 9} y="58" textAnchor="middle" fontSize="19" fontWeight="800" letterSpacing="4" fill="#fff" className="lp-sb-cover-title">CODECRAFT</text>
                  <rect x={W - 44} y={-H / 2} width="20" height={H * 0.34} fill="#d7b16e" />
                  <path d={`M${W - 44},${-H / 2 + H * 0.34} l10,-10 l10,10Z`} fill="#d7b16e" />
                </g>
                {/* third phrase, set on a glass pill under the open book */}
                <g data-id="w3" style={{ opacity: 0 }}>
                  <rect x={-L.pillW / 2} y={H / 2 + 34} width={L.pillW} height={L.pillSize * 2.6} rx={L.pillSize * 1.3} fill="#ffffff" fillOpacity=".12" stroke="#fff" strokeOpacity=".3" />
                  <text x="0" y={H / 2 + 34 + L.pillSize * 1.65} textAnchor="middle" className="lp-sb-pill" fontSize={L.pillSize}>Less admin. More teaching.</text>
                </g>
              </g>
            </g>

            {/* sparkles */}
            {Array.from({ length: 10 }).map((_, i) => (
              <path key={i} data-star data-dyn d={STAR} fill={i % 3 === 0 ? '#d7b16e' : i % 3 === 1 ? '#86efac' : '#5bbad2'} />
            ))}
          </svg>
        </div>

        <p className="lp-sr">
          A kid throws a book that lands and opens. Page one: Records — every student, one place.
          Page two: Classes — attendance, quizzes, payments. Then: less admin, more teaching.
        </p>

        <div className="lp-sbook-hint" ref={hint}><span>Scroll to play</span><ChevronDown size={18} /></div>
        <div className="lp-sbook-progress" aria-hidden="true"><span ref={bar} /></div>
      </div>
    </section>
  )
}

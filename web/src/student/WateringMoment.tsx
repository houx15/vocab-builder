import { useEffect, useMemo, useRef, useState } from 'react'
import { leafImageUrl, sproutImageUrl, sproutInfo, type SproutKind, type SproutMood } from '../lib/sprout'
import {
  anchorForSprout,
  preloadWateringAssets,
  visibleFlyingLeaves,
  WATERING_DURATION_MS,
} from '../lib/watering'
import './watering.css'

export interface WateringMomentProps {
  kind: SproutKind
  /** 0..5 corresponding to 0, 100, 300, 500, 800, 1000 leaves. */
  stage: number
  /** Mood before watering began. When 'wilting', recovers to 'well' in one clean frame at t = 1.00s. */
  fromMood?: SproutMood
  /** Newly gained words in this finished part; 0 = watering without flying leaves. */
  gained?: number
  /** When false (reload/back/already played), renders the static final frame immediately. */
  play?: boolean
  mode?: 'complete' | 'home'
  /** Optional deterministic timestamp override (0..2250ms) for frame-accurate testing & verification. */
  forceTimeMs?: number
  /** Called at t = 1.00s when a wilted sprout lifts its head to 'well'. */
  onRecovered?: () => void
  onDone?: () => void
}

const LEAF_SPECS = [
  { delay: 1280, x0: 39, dx: -17, dy: -16, rot0: -26, rot1: -10, scale: 0.94 },
  { delay: 1370, x0: 50, dx: 4, dy: -19, rot0: 6, rot1: 18, scale: 1.0 },
  { delay: 1460, x0: 60, dx: 18, dy: -15, rot0: 22, rot1: 36, scale: 0.88 },
] as const

const clamp = (v: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v))
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const smooth = (t: number) => {
  const c = clamp(t)
  return c * c * (3 - 2 * c)
}
const easeOut = (t: number) => 1 - Math.pow(1 - clamp(t), 3)
const easeInOut = (t: number) => {
  const c = clamp(t)
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * Shared 2.25s watering animation component used across all pupil completion cards and the home habitat.
 * - `pointer-events: none` throughout so buttons are never blocked or delayed.
 * - `prefers-reduced-motion: reduce` or `play={false}` renders the exact final frame (t = 2250ms).
 * - Fixed dimensions prevent any layout shift.
 */
export function WateringMoment({
  kind,
  stage,
  fromMood = 'well',
  gained = 0,
  play = true,
  mode = 'complete',
  forceTimeMs,
  onRecovered,
  onDone,
}: WateringMomentProps) {
  const clampedStage = Math.max(0, Math.min(5, Math.floor(stage)))
  const leafCount = visibleFlyingLeaves(gained)
  const wasWilted = fromMood === 'wilting'
  const info = sproutInfo(kind)
  const anchor = useMemo(() => anchorForSprout(kind, clampedStage), [kind, clampedStage])

  const reduced = prefersReducedMotion()
  const shouldAnimate = forceTimeMs === undefined && play && !reduced
  const [elapsed, setElapsed] = useState<number>(() =>
    forceTimeMs !== undefined ? clamp(forceTimeMs, 0, WATERING_DURATION_MS) : shouldAnimate ? 0 : WATERING_DURATION_MS,
  )

  const recoveredCalled = useRef(false)
  const doneCalled = useRef(false)
  const onRecoveredRef = useRef(onRecovered)
  const onDoneRef = useRef(onDone)
  useEffect(() => {
    onRecoveredRef.current = onRecovered
    onDoneRef.current = onDone
  }, [onRecovered, onDone])

  useEffect(() => {
    preloadWateringAssets(kind, clampedStage)
  }, [kind, clampedStage])

  useEffect(() => {
    if (forceTimeMs !== undefined) return
    if (!shouldAnimate) {
      if (wasWilted && !recoveredCalled.current) {
        recoveredCalled.current = true
        onRecoveredRef.current?.()
      }
      if (!doneCalled.current) {
        doneCalled.current = true
        onDoneRef.current?.()
      }
      return
    }

    let raf = 0
    let t = 0
    let lastTs = performance.now()

    const step = (now: number) => {
      const dt = Math.min(50, now - lastTs)
      lastTs = now
      t = Math.min(WATERING_DURATION_MS, t + dt)
      setElapsed(t)

      if (wasWilted && t >= 1000 && !recoveredCalled.current) {
        recoveredCalled.current = true
        onRecoveredRef.current?.()
      }

      if (t < WATERING_DURATION_MS) {
        raf = requestAnimationFrame(step)
      } else if (!doneCalled.current) {
        doneCalled.current = true
        onDoneRef.current?.()
      }
    }

    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [shouldAnimate, forceTimeMs, wasWilted])

  const t = forceTimeMs !== undefined ? clamp(forceTimeMs, 0, WATERING_DURATION_MS) : shouldAnimate ? elapsed : WATERING_DURATION_MS

  // Exact drop & can anchors derived from (soilX, soilY)
  const dropsLeft = anchor.soilX - 0.32 * 30
  const dropsTop = anchor.soilY - 0.9 * 36.5
  const roseX = dropsLeft + 0.81 * 30
  const roseY = dropsTop + 0.1 * 36.5
  const canLeft = roseX - 0.108 * 40
  const canTop = roseY - 0.342 * 32.7
  const sparkleTop = Math.max(0, anchor.crownY - 12)

  // 1. Watering can motion
  const isHome = mode === 'home'
  const restX = 56
  const restY = 104 - anchor.soilY
  let canX = 0
  let canY = 0
  let canRot = 0
  let canOp = 0

  if (t < 360) {
    const u = easeOut(t / 360)
    canX = lerp(isHome ? restX : 54, 0, u)
    canY = lerp(isHome ? restY : -14, 0, u)
    canRot = lerp(0, -4, u)
    canOp = isHome ? 1 : smooth(t / 180)
  } else if (t < 1120) {
    const tiltIn = easeInOut((t - 360) / 180)
    const rock = t > 540 ? Math.sin(((t - 540) / 280) * Math.PI) * 1.8 : 0
    canX = 0
    canY = 0
    canRot = lerp(-4, -28, tiltIn) - rock
    canOp = 1
  } else if (t < 1520) {
    const u = easeInOut((t - 1120) / 400)
    canX = lerp(0, isHome ? restX : 58, u)
    canY = lerp(0, isHome ? restY : -12, u)
    canRot = lerp(-28, 0, easeOut((t - 1120) / 260))
    canOp = isHome ? 1 : 1 - smooth((t - 1260) / 260)
  } else {
    canX = isHome ? restX : 58
    canY = isHome ? restY : -12
    canRot = 0
    canOp = isHome ? 1 : 0
  }

  // 2. Alternating water drops (460ms - 1140ms)
  const pourEnv = smooth((t - 450) / 110) * (1 - smooth((t - 1030) / 120))
  let dropsAOp = 0
  let dropsBOp = 0
  let driftA = 0
  let driftB = 0
  if (pourEnv > 0.005) {
    const cycleA = ((t - 450) % 340) / 340
    const cycleB = ((t - 450 + 170) % 340) / 340
    driftA = lerp(-12, 16, cycleA)
    driftB = lerp(-12, 16, cycleB)
    dropsAOp = clamp(pourEnv * Math.sin(cycleA * Math.PI) * 1.15)
    dropsBOp = clamp(pourEnv * Math.sin(cycleB * Math.PI) * 1.15)
  }

  // 3. Wet soil (s1/s2 only), sky-blue splash pearls, and s3 leaf runoff
  const soilIn = smooth((t - 540) / 200)
  const soilOut = 1 - smooth((t - 1480) / 560)
  const soilOp = anchor.soilPatch ? soilIn * soilOut * 0.9 : 0
  const soilScale = lerp(0.84, 1.0, easeOut((t - 540) / 420))

  const splashEnv = smooth((t - 520) / 110) * (1 - smooth((t - 1040) / 130))
  const splashBounce = Math.sin(((t - 520) / 170) * Math.PI)
  const splashOp = splashEnv * 0.92
  const splashScale = 0.92 + 0.1 * Math.abs(splashBounce)

  const roEnv = anchor.runoff ? smooth((t - 580) / 150) * (1 - smooth((t - 1140) / 220)) : 0
  const roSlide = anchor.runoff ? easeOut((t - 580) / 760) : 0

  // 4. Sprout squash-and-stretch + 1-frame wilting -> well swap at t = 1000ms (zero ghosting)
  const recovered = !wasWilted || t >= 1000
  const baseDroop = wasWilted && !recovered ? 1 : 0
  let sx = 1
  let sy = 1
  let ty = 0

  if (t < 840) {
    sx = 1 + baseDroop * 0.025
    sy = 1 - baseDroop * 0.035
  } else if (t < 1000) {
    const u = smooth((t - 840) / 160)
    sx = lerp(1 + baseDroop * 0.025, 1.075, u)
    sy = lerp(1 - baseDroop * 0.035, 0.89, u)
  } else if (t < 1320) {
    const u = easeOut((t - 1000) / 320)
    sx = lerp(1.075, 0.945, u)
    sy = lerp(0.89, 1.08, u)
    ty = lerp(0, -4.0, Math.sin(u * Math.PI))
  } else if (t < 1640) {
    const u = easeInOut((t - 1320) / 320)
    sx = lerp(0.945, 1, u)
    sy = lerp(1.08, 1, u)
    ty = 0
  }

  // 5. Golden sparkles above crown (1.06s - 1.72s)
  const spEnv = smooth((t - 1060) / 160) * (1 - smooth((t - 1480) / 240))
  const spScale = lerp(0.65, 1.04, easeOut((t - 1060) / 280))
  const spY = lerp(5, -3, easeOut((t - 1060) / 600))

  // 6. New word leaves (0..3 leaves based on gained; 0 gained = watering without leaves!)
  const activeLeaves = LEAF_SPECS.slice(0, leafCount).map((lf) => {
    const lt = (t - lf.delay) / 560
    if (lt <= 0 || lt >= 1) return { op: 0, x: lf.x0, y: 24, sc: 0.4, rot: lf.rot0 }
    const op = smooth(lt / 0.22) * (1 - smooth((lt - 0.56) / 0.44))
    const u = easeOut(lt)
    const startY = Math.max(24, anchor.crownY + 4)
    const x = lf.x0 - 6.25 + lf.dx * u
    const y = Math.max(6, startY + lf.dy * u)
    const sc = lerp(0.38, lf.scale, easeOut(lt / 0.45))
    const rot = lerp(lf.rot0, lf.rot1, u)
    return { op, x, y, sc, rot }
  })

  const isPlaying = t < WATERING_DURATION_MS && (forceTimeMs !== undefined || shouldAnimate)

  return (
    <div
      className={`watering-scene ${isHome ? 'mode-home' : ''}`}
      data-testid="watering-moment"
      data-sprout={kind}
      data-stage={clampedStage}
      data-playing={isPlaying ? 'true' : 'false'}
      data-recovered={recovered ? 'true' : 'false'}
      data-gained-leaves={String(leafCount)}
      aria-label={`${info.name} · ${info.stageNames[clampedStage]}`}
    >
      <div className="watering-sprout-box">
        <div
          className="watering-sprout-wrap"
          style={{ transform: `translateY(${ty.toFixed(2)}px) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})` }}
        >
          <img
            className="watering-sprout-img"
            src={sproutImageUrl(kind, clampedStage, 'well')}
            alt={`${info.name} · ${info.stageNames[clampedStage]}`}
            width={248}
            height={248}
            style={{ opacity: recovered ? 1 : 0 }}
            draggable={false}
          />
          {wasWilted && (
            <img
              className="watering-sprout-img"
              src={sproutImageUrl(kind, clampedStage, 'wilting')}
              alt=""
              aria-hidden="true"
              width={248}
              height={248}
              style={{ opacity: recovered ? 0 : 1 }}
              draggable={false}
            />
          )}
        </div>

        {anchor.soilPatch && (
          <img
            className="watering-wet-soil"
            src={anchor.soilPatch.src}
            alt=""
            aria-hidden="true"
            style={{
              left: `${anchor.soilPatch.x}%`,
              top: `${anchor.soilPatch.y}%`,
              width: `${anchor.soilPatch.w}%`,
              opacity: Number(soilOp.toFixed(3)),
              transform: `translate(-50%, -50%) scale(${soilScale.toFixed(3)})`,
            }}
            draggable={false}
          />
        )}

        <img
          className="watering-splash"
          src="/art/sprouts/water-splash.webp"
          alt=""
          aria-hidden="true"
          style={{
            left: `${anchor.splashX}%`,
            top: `${anchor.splashY}%`,
            opacity: Number(splashOp.toFixed(3)),
            transform: `translate(-50%, -78%) scale(${splashScale.toFixed(3)})`,
          }}
          draggable={false}
        />

        {anchor.runoff && (
          <img
            className="watering-leaf-runoff"
            src="/art/sprouts/leaf-runoff.webp"
            alt=""
            aria-hidden="true"
            style={{
              left: `${anchor.runoff.x}%`,
              top: `${anchor.runoff.y}%`,
              opacity: Number((roEnv * 0.92).toFixed(3)),
              transform: `translate(${(roSlide * 6).toFixed(1)}%, ${(roSlide * 26).toFixed(1)}%)`,
            }}
            draggable={false}
          />
        )}

        <div
          className="watering-drops-wrap"
          aria-hidden="true"
          style={{ left: `${dropsLeft}%`, top: `${dropsTop}%` }}
        >
          <img
            className="watering-drops-layer"
            src="/art/sprouts/water-drops-a.webp"
            alt=""
            style={{
              opacity: Number(dropsAOp.toFixed(3)),
              transform: `translate(${(-driftA * 0.42).toFixed(1)}%, ${driftA.toFixed(1)}%)`,
            }}
            draggable={false}
          />
          <img
            className="watering-drops-layer"
            src="/art/sprouts/water-drops-b.webp"
            alt=""
            style={{
              opacity: Number(dropsBOp.toFixed(3)),
              transform: `translate(${(-driftB * 0.42).toFixed(1)}%, ${driftB.toFixed(1)}%)`,
            }}
            draggable={false}
          />
        </div>

        <img
          className="watering-can-img"
          src="/art/sprouts/watering-can.webp"
          alt=""
          aria-hidden="true"
          style={{
            left: `${canLeft}%`,
            top: `${canTop}%`,
            opacity: Number(canOp.toFixed(3)),
            transform: `translate(${canX.toFixed(1)}%, ${canY.toFixed(1)}%) rotate(${canRot.toFixed(2)}deg)`,
          }}
          draggable={false}
        />

        <img
          className="watering-sparkle-img"
          src="/art/sprouts/water-sparkle.webp"
          alt=""
          aria-hidden="true"
          style={{
            left: '39%',
            top: `${sparkleTop}%`,
            opacity: Number(spEnv.toFixed(3)),
            transform: `translateY(${spY.toFixed(1)}px) scale(${spScale.toFixed(3)})`,
          }}
          draggable={false}
        />

        {activeLeaves.map((lf, i) => (
          <img
            key={i}
            className="watering-word-leaf"
            data-testid={`watering-leaf-${i}`}
            src={leafImageUrl(kind)}
            alt=""
            aria-hidden="true"
            style={{
              left: `${lf.x.toFixed(2)}%`,
              top: `${lf.y.toFixed(2)}%`,
              opacity: Number(lf.op.toFixed(3)),
              transform: `scale(${lf.sc.toFixed(3)}) rotate(${lf.rot.toFixed(1)}deg)`,
            }}
            draggable={false}
          />
        ))}
      </div>
    </div>
  )
}

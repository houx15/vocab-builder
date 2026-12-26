import { motion } from 'motion/react'
import { Link } from 'react-router-dom'
import { Icon } from '../components/Icon'
import {
  effectiveMood,
  isSproutKind,
  leafImageUrl,
  moodSubtitle,
  nextStageInfo,
  sproutImageUrl,
  sproutInfo,
  stageFromLeaves,
  type Garden,
  type SproutKind,
} from '../lib/sprout'

export type HabitatMoment =
  | { type: 'planting' }
  | { type: 'leaf'; gained: number }
  | { type: 'evolve'; fromStage: number; toStage: number }
  | { type: 'recover' }
  | null

/**
 * Solo sprout habitat card:
 * - ONE continuous full-width meadow ground across the entire card
 * - Big hero sprout anchored cleanly on the ground near the lower third
 * - Watering can standing firmly on the meadow ground (never floating)
 * - Supports all 3 sprouts, 6 stages (strictly matching actual leaf count), well/thirsty/wilting moods,
 *   and grounded animations for the 4 living moments (reduced-motion safe).
 */
export function SproutHabitat({
  garden,
  gardenError = false,
  onRetryGarden,
  stickerCount,
  moment = null,
}: {
  garden: Garden | null
  gardenError?: boolean
  onRetryGarden?: () => void
  stickerCount: number
  moment?: HabitatMoment
}) {
  // Codex 7: when garden failed to load and no cache exists, never pretend 0 leaves or seed stage!
  if (gardenError && !garden) {
    return (
      <section className="habitat-card" data-mood="well" aria-label="小芽的草地">
        <div className="relative z-10 flex min-h-[260px] flex-col items-center justify-center gap-3 px-4 py-8 text-center">
          <div className="text-[15px] font-bold text-ink">小芽的草地暂时没连上</div>
          <p className="text-xs text-[var(--ink-soft)]">你的叶片和小芽都好好留在服务器上，不会少。</p>
          {onRetryGarden && (
            <button type="button" onClick={onRetryGarden} className="pupil-note-btn primary">
              再试一次
            </button>
          )}
        </div>
      </section>
    )
  }

  const kind: SproutKind = isSproutKind(garden?.sproutKind) ? garden.sproutKind : 'sprout2'
  const leaves = garden?.leaves ?? 0
  const stage = stageFromLeaves(leaves)
  const mood = effectiveMood(garden)
  const info = sproutInfo(kind)
  const next = nextStageInfo(leaves)
  const copy = moodSubtitle(kind, stage, mood, leaves)
  const dry = mood === 'thirsty' || mood === 'wilting'

  const isPlanting = moment?.type === 'planting'
  const isLeaf = moment?.type === 'leaf'
  const isEvolve = moment?.type === 'evolve'
  const isRecover = moment?.type === 'recover'

  return (
    <section
      className="habitat-card"
      data-mood={mood}
      data-stage={stage}
      data-moment={moment?.type ?? 'idle'}
      aria-label={`${info.name}的草地`}
    >
      {/* Top bar inside habitat: leaves pill + 收集册 link */}
      <div className="habitat-topbar">
        <div className="habitat-leaf-pill" data-testid="habitat-leaves">
          <Icon name="leaf" size={15} className="text-[var(--brand)]" />
          <span className="tabular-nums font-bold text-ink">{leaves} 片</span>
          {isLeaf && moment.gained > 0 && (
            <motion.span
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: [0, 1, 1, 0], y: [6, 0, -2, -6] }}
              transition={{ duration: 1.05 }}
              className="ml-1 rounded-full bg-[var(--brand)] px-1.5 py-0.5 text-[10.5px] font-bold text-[#fffdf8]"
            >
              +{moment.gained}
            </motion.span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {mood === 'thirsty' && (
            <span className="rounded-full bg-[#f5e6bf] px-2.5 py-0.5 text-[11.5px] font-bold text-[#8a6116]">
              有点渴了
            </span>
          )}
          {mood === 'wilting' && (
            <span className="rounded-full bg-[#f6e0d7] px-2.5 py-0.5 text-[11.5px] font-bold text-[#9a462c]">
              几天没见
            </span>
          )}
          {isEvolve && (
            <motion.span
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              className="rounded-full bg-[var(--brand)] px-2.5 py-0.5 text-[11.5px] font-bold text-[#fffdf8]"
            >
              新形态 · {info.stageNames[stage]}
            </motion.span>
          )}
          {isRecover && (
            <motion.span
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="rounded-full bg-[#dff0da] px-2.5 py-0.5 text-[11.5px] font-bold text-[var(--brand)]"
            >
              精神回来啦
            </motion.span>
          )}
          <Link to="/collection" className="habitat-album-link">
            收集册{stickerCount > 0 ? ` · ${stickerCount} 枚` : ''} →
          </Link>
        </div>
      </div>

      {/* Continuous full-card meadow ground running seamlessly to the bottom edge */}
      <svg
        className="habitat-ground-svg"
        viewBox="0 0 640 240"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <path
          d="M0 54 Q180 18 360 44 T640 36 L640 240 L0 240 Z"
          fill={dry ? '#eae0c2' : '#dce9ca'}
        />
        <path
          d="M0 86 Q210 60 420 78 T640 68 L640 240 L0 240 Z"
          fill={dry ? '#e1d5b0' : '#cfe2b7'}
        />
        {/* Subtle grounded meadow daisies that grow richer with stage */}
        {!dry && (
          <>
            <circle cx="92" cy="116" r="4" fill="#fffdf6" />
            <circle cx="92" cy="116" r="1.6" fill="#e9bd4e" />
            <circle cx="542" cy="110" r="3.6" fill="#fffdf6" />
            <circle cx="542" cy="110" r="1.4" fill="#e9bd4e" />
          </>
        )}
        {!dry && stage >= 1 && (
          <>
            <circle cx="152" cy="102" r="4.5" fill="#fffdf6" />
            <circle cx="152" cy="102" r="1.8" fill="#f1c453" />
            <circle cx="484" cy="126" r="4" fill="#fffdf6" />
            <circle cx="484" cy="126" r="1.6" fill="#f1c453" />
          </>
        )}
        {!dry && stage >= 2 && (
          <>
            <circle cx="64" cy="152" r="3.6" fill="#fffdf6" />
            <circle cx="64" cy="152" r="1.4" fill="#f1c453" />
            <circle cx="566" cy="148" r="4" fill="#fffdf6" />
            <circle cx="566" cy="148" r="1.5" fill="#f1c453" />
          </>
        )}
        {!dry && stage >= 4 && (
          <>
            <path d="M96 34 l2.5 5 5.5 2.5 -5.5 2.5 -2.5 5 -2.5-5 -5.5-2.5 5.5-2.5z" fill="#e9c153" opacity="0.85" />
            <path d="M548 30 l2 4 4.5 2 -4.5 2 -2 4 -2-4 -4.5-2 4.5-2z" fill="#e9c153" opacity="0.85" />
          </>
        )}
      </svg>

      {/* Grounded Meadow Stage */}
      <div className="habitat-stage">
        {/* Soft golden glow for stage evolution */}
        {isEvolve && (
          <motion.div
            aria-hidden="true"
            initial={{ opacity: 0, scale: 0.7 }}
            animate={{ opacity: [0, 0.85, 0.25], scale: [0.7, 1.15, 1.05] }}
            transition={{ duration: 1.5 }}
            className="habitat-evolve-glow"
          />
        )}

        {/* Small rain cloud drifting in for recovery after days away */}
        {isRecover && (
          <motion.div
            aria-hidden="true"
            initial={{ x: -72, opacity: 0 }}
            animate={{ x: [-72, 0, 0, 56], opacity: [0, 1, 1, 0] }}
            transition={{ duration: 1.6, times: [0, 0.22, 0.72, 1] }}
            className="habitat-rain-cloud"
          >
            <img src="/art/sprouts/rain-cloud.webp" alt="" width={116} height={82} draggable={false} />
            <div className="habitat-raindrops">
              <span />
              <span />
              <span />
            </div>
          </motion.div>
        )}

        {/* Leaf flying smoothly along an arc into the sprout */}
        {isLeaf && (
          <motion.img
            src={leafImageUrl(kind)}
            alt=""
            aria-hidden="true"
            width={34}
            height={34}
            initial={{ x: 96, y: -64, scale: 0.75, opacity: 0, rotate: -24 }}
            animate={{
              x: [96, 42, 0],
              y: [-64, -76, -12],
              scale: [0.75, 1.05, 0.55],
              opacity: [0, 1, 0],
              rotate: [-24, 6, 22],
            }}
            transition={{ duration: 0.9, ease: 'easeInOut' }}
            className="habitat-flying-leaf"
            draggable={false}
          />
        )}

        {/* Hero solo sprout standing firmly on the meadow */}
        <motion.img
          key={`${kind}-${stage}-${mood}`}
          src={sproutImageUrl(kind, stage, mood)}
          alt={`${info.name} · ${info.stageNames[stage]}`}
          width={260}
          height={260}
          fetchPriority="high"
          initial={
            isPlanting
              ? { y: -18, scaleY: 0.9, opacity: 0.85 }
              : isEvolve
                ? { scaleY: 0.88, scaleX: 1.08 }
                : false
          }
          animate={
            isPlanting
              ? { y: [null, 2, 0], scaleY: [0.9, 0.92, 1], opacity: 1 }
              : isLeaf
                ? { scaleY: [1, 0.93, 1.04, 1], scaleX: [1, 1.05, 0.98, 1] }
                : isEvolve
                  ? { scaleY: [0.88, 1.07, 1], scaleX: [1.08, 0.96, 1] }
                  : isRecover
                    ? { scaleY: [0.94, 1.03, 1] }
                    : { y: 0, scale: 1 }
          }
          transition={{ duration: isEvolve ? 0.85 : 0.65, ease: 'easeOut' }}
          className={`habitat-sprout-img ${stage === 0 ? 'stage-seed' : ''}`}
          draggable={false}
        />

        {/* Grounded watering can standing on the right meadow slope */}
        <motion.img
          src="/art/sprouts/watering-can.webp"
          alt=""
          aria-hidden="true"
          width={64}
          height={54}
          initial={isPlanting ? { x: 48, rotate: 0 } : false}
          animate={
            isPlanting
              ? { x: [48, -14, -14, 0], rotate: [0, 0, -24, 0] }
              : { x: 0, rotate: 0 }
          }
          transition={{ duration: 1.25, times: [0, 0.35, 0.65, 1] }}
          className="habitat-can-img"
          draggable={false}
        />
      </div>

      {/* Caption & progress bar resting directly on the continuous meadow */}
      <div className="habitat-footer">
        <div className="habitat-status-title">{copy.title}</div>
        <div className="habitat-status-sub">{copy.sub}</div>
        <div
          className="habitat-progress-track"
          role="progressbar"
          aria-valuenow={Math.round(next.progress * 100)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="当前成长进度"
        >
          <span style={{ width: `${leaves <= 0 ? 0 : Math.round(next.progress * 100)}%` }} />
        </div>
      </div>
    </section>
  )
}

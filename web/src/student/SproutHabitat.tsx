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
  stickerCount,
  moment = null,
}: {
  garden: Garden | null
  stickerCount: number
  moment?: HabitatMoment
}) {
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

      {/* Grounded Meadow Stage — ONE continuous full-width ground */}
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

        {/* Continuous full-width soft meadow hills */}
        <svg
          className="habitat-ground-svg"
          viewBox="0 0 640 120"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path
            d="M0 36 Q180 8 360 28 T640 22 L640 120 L0 120 Z"
            fill={dry ? '#e8dfc0' : '#dae7c7'}
          />
          <path
            d="M0 58 Q210 38 420 52 T640 44 L640 120 L0 120 Z"
            fill={dry ? '#dfd3ae' : '#cce0b4'}
          />
          {/* Subtle grounded daisies/clover that grow richer with stage */}
          {!dry && stage >= 1 && (
            <>
              <circle cx="88" cy="78" r="4" fill="#fffdf6" />
              <circle cx="88" cy="78" r="1.6" fill="#e9bd4e" />
              <circle cx="536" cy="72" r="3.5" fill="#fffdf6" />
              <circle cx="536" cy="72" r="1.4" fill="#e9bd4e" />
            </>
          )}
          {!dry && stage >= 2 && (
            <>
              <circle cx="144" cy="68" r="4.5" fill="#fffdf6" />
              <circle cx="144" cy="68" r="1.8" fill="#f1c453" />
              <circle cx="486" cy="84" r="4" fill="#fffdf6" />
              <circle cx="486" cy="84" r="1.6" fill="#f1c453" />
            </>
          )}
          {!dry && stage >= 4 && (
            <>
              <path d="M96 34 l2.5 5 5.5 2.5 -5.5 2.5 -2.5 5 -2.5-5 -5.5-2.5 5.5-2.5z" fill="#e9c153" opacity="0.85" />
              <path d="M548 30 l2 4 4.5 2 -4.5 2 -2 4 -2-4 -4.5-2 4.5-2z" fill="#e9c153" opacity="0.85" />
            </>
          )}
        </svg>

        {/* Hero solo sprout standing firmly on the meadow */}
        <motion.img
          key={`${kind}-${stage}-${mood}`}
          src={sproutImageUrl(kind, stage, mood)}
          alt={`${info.name} · ${info.stageNames[stage]}`}
          width={220}
          height={220}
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
          className="habitat-sprout-img"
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

      {/* Caption & progress bar */}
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
          <span style={{ width: `${Math.max(4, Math.round(next.progress * 100))}%` }} />
        </div>
      </div>
    </section>
  )
}

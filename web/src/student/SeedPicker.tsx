import { motion } from 'motion/react'
import { useState } from 'react'
import { Brand } from '../components/Brand'
import { Icon } from '../components/Icon'
import { sfx, unlockAudio } from '../lib/audio'
import {
  effectiveMood,
  isSproutKind,
  markJustPlanted,
  SPROUTS,
  sproutImageUrl,
  sproutInfo,
  stageFromLeaves,
  type Garden,
  type SproutKind,
} from '../lib/sprout'
import { useSession } from '../lib/session'

export function SeedPickerScreen({
  initial,
  switching = false,
  onDone,
}: {
  initial: SproutKind | null
  switching?: boolean
  onDone: (kind: SproutKind) => void
}) {
  const student = useSession((s) => s.student)
  const chooseSprout = useSession((s) => s.chooseSprout)
  const [selected, setSelected] = useState<SproutKind>(initial ?? 'sprout2')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    unlockAudio()
    try {
      await chooseSprout(selected, switching)
      if (!switching) markJustPlanted(student?.id)
      sfx('win')
      onDone(selected)
    } catch (e) {
      setError(e instanceof Error ? e.message : '没种下，再试一次。')
      setBusy(false)
    }
  }

  return (
    <main className="seed-screen">
      <section className="seed-card" aria-labelledby="seed-title">
        <div className="mb-1 flex justify-center">
          <Brand />
        </div>
        <h1 id="seed-title" className="font-display text-[26px] font-bold tracking-tight text-ink sm:text-[30px]">
          {switching ? '换一颗小芽陪你学' : '挑一颗种子，种进你的草地'}
        </h1>
        {switching && (
          <p className="mt-1 text-sm text-[var(--ink-soft)]">
            已经攒下的叶片和成长阶段都会原样保留。
          </p>
        )}

        {/* Unified continuous meadow with all 3 seeds standing on the same ground */}
        <fieldset className="seed-meadow mt-5">
          <legend className="sr-only">选择一颗小芽</legend>
          <div className="seed-meadow-sky" aria-hidden="true" />
          <div className="seed-meadow-ground" aria-hidden="true">
            <svg viewBox="0 0 900 120" preserveAspectRatio="none" className="h-full w-full">
              <path d="M0 32 Q225 4 450 24 T900 20 L900 120 L0 120 Z" fill="#dbe6cb" />
              <path d="M0 54 Q260 32 540 48 T900 40 L900 120 L0 120 Z" fill="#cdddb8" />
            </svg>
          </div>
          <div className="seed-grid">
            {SPROUTS.map((s) => {
              const active = selected === s.id
              return (
                <label
                  key={s.id}
                  data-sprout-option={s.id}
                  className={`seed-option ${active ? 'active' : ''}`}
                >
                  <input
                    type="radio"
                    name="sproutKind"
                    value={s.id}
                    checked={active}
                    onChange={() => {
                      sfx('tap')
                      setSelected(s.id)
                    }}
                    className="sr-only"
                  />
                  <span className="seed-art-wrap">
                    <motion.img
                      src={sproutImageUrl(s.id, 0, 'well')}
                      alt={s.name}
                      width={168}
                      height={168}
                      animate={active ? { y: -4, scale: 1.04 } : { y: 0, scale: 1 }}
                      transition={{ duration: 0.2 }}
                      className="seed-art"
                      draggable={false}
                    />
                  </span>
                  <span className="seed-label">
                    <strong className="text-[15.5px] font-bold text-ink">{s.name}</strong>
                    <span className="text-xs text-[var(--ink-soft)]">{s.blurb}</span>
                  </span>
                  <span className="seed-check" aria-hidden="true">
                    {active && <Icon name="check" size={14} />}
                  </span>
                </label>
              )
            })}
          </div>
        </fieldset>

        {error && (
          <p role="alert" className="mt-3 text-sm font-medium text-[var(--terra-ink)]">
            {error}
          </p>
        )}

        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            disabled={busy}
            onClick={() => void submit()}
            className="seed-cta"
          >
            {busy
              ? '正在种下…'
              : switching
                ? `换成${sproutInfo(selected).name}`
                : `种下${sproutInfo(selected).name}`}
            <Icon name="arrow-right" size={18} />
          </button>
        </div>
      </section>
    </main>
  )
}

export function WelcomeBackScreen({
  displayName,
  garden,
  onEnter,
}: {
  displayName: string
  garden: Garden
  onEnter: () => void
}) {
  const kind: SproutKind = isSproutKind(garden.sproutKind) ? garden.sproutKind : 'sprout2'
  const stage = stageFromLeaves(garden.leaves)
  const mood = effectiveMood(garden)
  const info = sproutInfo(kind)

  return (
    <main className="seed-screen">
      <section className="welcome-sprout-card" aria-labelledby="welcome-heading">
        <div className="welcome-meadow" data-mood={mood}>
          <div className="welcome-meadow-ground" aria-hidden="true">
            <svg viewBox="0 0 600 90" preserveAspectRatio="none" className="h-full w-full">
              <path
                d="M0 24 Q150 4 300 18 T600 16 L600 90 L0 90 Z"
                fill={mood === 'well' ? '#d7e4c5' : '#e5dcb9'}
              />
            </svg>
          </div>
          <img
            src={sproutImageUrl(kind, stage, mood)}
            alt={info.name}
            width={184}
            height={184}
            className="relative z-10 h-[168px] w-[168px] object-contain"
            draggable={false}
          />
        </div>

        <h1 id="welcome-heading" className="mt-4 font-display text-[26px] font-bold text-ink">
          {displayName}，回来啦
        </h1>
        <p className="mt-1 text-sm text-[var(--ink-soft)]">
          {mood === 'wilting'
            ? `${info.name}垂头等你，学完一课就重新抬头。`
            : mood === 'thirsty'
              ? `${info.name}有点渴了，今天一起浇浇水。`
              : `${info.name}已经攒下 ${garden.leaves} 片叶子啦。`}
        </p>

        <button
          type="button"
          className="seed-cta mt-5"
          onClick={() => {
            unlockAudio()
            sfx('win')
            onEnter()
          }}
        >
          进入花园
          <Icon name="arrow-right" size={18} />
        </button>
      </section>
    </main>
  )
}

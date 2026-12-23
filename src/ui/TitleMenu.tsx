import { type CSSProperties, Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useGame } from '../store/gameStore'
import { useStage } from '../store/stageStore'
import { TITLE } from '../content/gameContent'
import { useMenuNav } from './useMenuNav'
import {
  IcicleFringe,
  SettingsPanel,
  WinterBurstSurface,
  WinterPanelMotes,
  WinterSnowfall,
} from './Settings'
import { Credits } from './Credits'
import { audio } from '../systems/audio/audio'
import { GUST_CUE } from '../app/CabinStage'

type Sheet = null | 'settings' | 'credits' | 'confirmReset'

/** Characters that sprout glistening icicles along their lower serifs, with natural length variety. */
const ICICLE_SPEC: Record<string, { len: 'sm' | 'md' | 'lg'; offset?: string }> = {
  '0:0': { len: 'md', offset: '48%' }, // T
  '0:4': { len: 'sm', offset: '54%' }, // C
  '0:6': { len: 'sm', offset: '50%' }, // e
  '0:9': { len: 'md', offset: '52%' }, // a
  '1:0': { len: 'lg', offset: '50%' }, // &
  '1:2': { len: 'md', offset: '48%' }, // T
  '1:6': { len: 'lg', offset: '42%' }, // P
  '1:8': { len: 'sm', offset: '52%' }, // a
  '1:10': { len: 'md', offset: '56%' }, // h
}

function useSystemReducedMotion() {
  const [prefersReduced, setPrefersReduced] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false,
  )

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = () => setPrefersReduced(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  return prefersReduced
}

function MenuSnowfall({ reduced }: { reduced: boolean }) {
  return <WinterSnowfall reduced={reduced} density="full" />
}

function WinterizedTitle({ text }: { text: string }) {
  const lines = useMemo(() => text.split(/ (?=&)/), [text])
  let globalIndex = 0

  return (
    <h1 className="snow-title">
      <span className="snow-title__accessible">{text}</span>
      {lines.map((line, lineIdx) => {
        const chars = Array.from(line)
        return (
          <span key={line} className="snow-title__line" data-line={lineIdx} aria-hidden="true">
            {chars.map((ch, idx) => {
              const charIdx = globalIndex++
              if (ch === ' ') {
                return (
                  <span key={`sp-${idx}`} className="snow-title__space">
                    {'\u00A0'}
                  </span>
                )
              }
              const icicle = ICICLE_SPEC[`${lineIdx}:${idx}`]
              return (
                <span
                  key={`${ch}-${idx}`}
                  className="snow-title__char"
                  data-amp={ch === '&' ? 'true' : undefined}
                  style={{ '--char-i': charIdx } as CSSProperties}
                >
                  <span className="snow-title__glyph" data-glyph={ch}>
                    {ch}
                  </span>
                  {icicle ? (
                    <span
                      className={`snow-title__icicle snow-title__icicle--${icicle.len}`}
                      style={icicle.offset ? ({ '--icicle-x': icicle.offset } as CSSProperties) : undefined}
                    />
                  ) : null}
                </span>
              )
            })}
          </span>
        )
      })}
      <span className="snow-title__sparkles" aria-hidden="true">
        {Array.from({ length: 7 }, (_, i) => (
          <span key={i} className="snow-title__sparkle" style={{ '--spark-i': i } as CSSProperties} />
        ))}
      </span>
      <span className="snow-title__filigree" aria-hidden="true">
        <span className="snow-title__filigree-wing snow-title__filigree-wing--left" />
        <span className="snow-title__filigree-gem">❖</span>
        <span className="snow-title__filigree-wing snow-title__filigree-wing--right" />
      </span>
    </h1>
  )
}

function ChristmasPaneGarland() {
  const bulbs = ['gold', 'red', 'cream', 'green', 'gold', 'red', 'cream'] as const
  return (
    <div className="pane__christmas" aria-hidden="true">
      <svg
        className="pane__snowcap"
        viewBox="0 0 280 28"
        preserveAspectRatio="none"
        fill="none"
      >
        <defs>
          <linearGradient id="paneSnowGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="68%" stopColor="#eef3f8" />
            <stop offset="100%" stopColor="#c4cfd9" />
          </linearGradient>
        </defs>
        <path
          d="M8 12 C18 3, 38 1, 58 6 C78 10, 96 2, 122 4 C146 6, 166 1, 192 5 C216 9, 240 2, 266 7 C274 9, 276 14, 270 15 C254 14, 242 18, 224 15 C204 12, 190 19, 168 15 C146 11, 130 18, 108 15 C84 12, 68 19, 46 15 C28 12, 18 17, 10 15 C6 14, 5 13, 8 12 Z"
          fill="url(#paneSnowGrad)"
        />
        <path
          d="M28 15 L30.2 24 L32.2 15 Z M62 15 L64.4 25.5 L66.6 15 Z M108 15 L109.8 22.5 L111.6 15 Z M152 14.5 L154 23 L156 14.5 Z M192 15 L193.8 22 L195.6 15 Z M224 15 L226.4 26 L228.4 15 Z"
          fill="rgba(255, 255, 255, 0.9)"
        />
      </svg>
      <svg className="pane__wire" viewBox="0 0 240 14" preserveAspectRatio="none" fill="none">
        <path
          d="M8 2 Q 44 10, 80 4 Q 120 11, 160 4 Q 198 10, 228 3"
          stroke="rgba(196, 207, 217, 0.56)"
          strokeWidth="1.25"
          strokeLinecap="round"
        />
      </svg>
      <div className="pane__lights">
        {bulbs.map((tone, i) => (
          <span
            key={i}
            className={`pane__bulb pane__bulb--${tone}`}
            style={{ '--bulb-i': i } as CSSProperties}
          />
        ))}
      </div>
      <svg className="pane__holly" viewBox="0 0 64 38" fill="none">
        <path
          d="M31 20 C25 13, 16 11, 7 15 C11 17, 11 21, 9 24 C15 23, 18 26, 21 29 C24 24, 27 23, 31 20 Z"
          fill="#1b2028"
          stroke="#c4cfd9"
          strokeWidth="0.95"
        />
        <path
          d="M33 20 C39 12, 49 10, 57 15 C53 17, 53 21, 55 24 C49 23, 46 26, 43 29 C40 24, 37 23, 33 20 Z"
          fill="#12161d"
          stroke="#9aa7b4"
          strokeWidth="0.95"
        />
        <path d="M12 17.5 C19 17.5, 24 18.5, 29 20" stroke="#e4ecf4" strokeWidth="0.65" opacity="0.65" />
        <path d="M52 17.5 C45 17.5, 40 18.5, 35 20" stroke="#e4ecf4" strokeWidth="0.65" opacity="0.65" />
        <circle cx="32" cy="17.5" r="3.8" fill="#ffffff" />
        <circle cx="28.6" cy="21.6" r="3.2" fill="#dce4ec" />
        <circle cx="35.4" cy="21.6" r="3.2" fill="#f0f5fa" />
        <circle cx="30.9" cy="16.3" r="1.05" fill="#ffffff" opacity="0.95" />
        <circle cx="34.5" cy="20.6" r="0.85" fill="#ffffff" opacity="0.85" />
      </svg>
    </div>
  )
}

export function TitleMenu() {
  const hasSave = useGame((s) => s.hasExistingSave)
  const newGame = useGame((s) => s.newGame)
  const continueGame = useGame((s) => s.continueGame)
  const replayEnding = useGame((s) => s.replayEnding)
  const openParkingLotMemory = useGame((s) => s.openParkingLotMemory)
  const openAfterRainMemory = useGame((s) => s.openAfterRainMemory)
  const openSignalDecayMemory = useGame((s) => s.openSignalDecayMemory)
  const resetProgress = useGame((s) => s.resetProgress)
  const endingComplete = useGame((s) => s.save.endingComplete)
  const reduceMotion = useGame((s) => s.settings.reduceMotion)
  const systemReducedMotion = useSystemReducedMotion()
  const reduced = reduceMotion || systemReducedMotion
  const stage = useStage((s) => s.stage)
  const cabin = useStage((s) => s.status !== 'failed')
  const [sheet, setSheet] = useState<Sheet>(null)
  const [leaving, setLeaving] = useState(false)

  const items = useMemo(() => {
    const list: {
      label: string
      sublabel?: string
      title?: string
      small?: boolean
      keepsake?: boolean
      disabled?: boolean
      run: () => void
    }[] = [
      {
        label: 'New Game',
        run: () => {
          void audio.init()
          if (!stage) {
            newGame()
            return
          }
          // A gust takes the menu with it and leaves her out in the storm.
          setLeaving(true)
          void audio.playOptional(GUST_CUE, 'sfx')
          void stage.gust().then(newGame)
        },
      },
      {
        label: 'Continue',
        disabled: !hasSave,
        run: () => {
          if (!hasSave) return
          void audio.init()
          continueGame()
        },
      },
    ]
    if (endingComplete) {
      list.push({
        label: 'Replay Ending',
        run: () => {
          void audio.init()
          replayEnding()
        },
      })
    }
    list.push(
      {
        label: 'The Quiet Hours',
        sublabel: 'After the Storm',
        keepsake: true,
        title: 'Play The Quiet Hours, the pre-dawn level',
        run: () => {
          void audio.init()
          openAfterRainMemory()
        },
      },
      {
        label: 'Signal Decay',
        sublabel: 'Digital Decay & Physics',
        keepsake: true,
        title: 'Play Signal Decay, the physics level',
        run: () => {
          void audio.init()
          openSignalDecayMemory()
        },
      },
      {
        label: 'Memories',
        sublabel: 'The Parking Lot',
        keepsake: true,
        title: 'Revisit the Parking Lot memory',
        run: () => {
          void audio.init()
          openParkingLotMemory()
        },
      },
      { label: 'Settings', small: true, run: () => setSheet('settings') },
      { label: 'Credits', small: true, run: () => setSheet('credits') },
    )
    if (hasSave) {
      list.push({ label: 'Reset', small: true, run: () => setSheet('confirmReset') })
    }
    return list
  }, [hasSave, endingComplete, stage, newGame, continueGame, replayEnding, openParkingLotMemory, openAfterRainMemory, openSignalDecayMemory])

  const pane = useRef<HTMLElement>(null)
  const ember = useRef<HTMLSpanElement>(null)

  const [active, setActive] = useMenuNav(
    sheet || leaving ? 0 : items.length,
    (i) => {
      const item = items[i]
      if (item && !item.disabled) {
        const activeBtn = pane.current?.querySelector<HTMLElement>('[data-active="true"]')
        window.dispatchEvent(new CustomEvent('cheetah:snow-burst', { detail: { el: activeBtn } }))
        item.run()
      }
    },
    // Credits closes itself.
    sheet && sheet !== 'credits' ? () => setSheet(null) : undefined,
  )

  // One patch of snowlight slides between the choices.
  useLayoutEffect(() => {
    const follow = () => {
      const item = pane.current?.querySelector<HTMLElement>('[data-active="true"]')
      if (!item || !ember.current) return
      const { style } = ember.current
      style.transform = `translate(${item.offsetLeft}px, ${item.offsetTop}px)`
      style.width = `${item.offsetWidth}px`
      style.height = `${item.offsetHeight}px`
    }
    follow()
    if (!pane.current) return
    const resized = new ResizeObserver(follow)
    resized.observe(pane.current)
    return () => resized.disconnect()
  }, [active, items, sheet])

  // The small choices sit side by side, so left and right move between them.
  useEffect(() => {
    if (sheet) return
    const onKey = (e: KeyboardEvent) => {
      const next = active + (e.code === 'ArrowRight' ? 1 : e.code === 'ArrowLeft' ? -1 : NaN)
      if (!items[active]?.small || !items[next]?.small) return
      e.preventDefault()
      audio.cue('ui')
      setActive(next)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [sheet, active, items, setActive])

  if (sheet === 'settings') {
    return (
      <WinterBurstSurface className="layer layer--menu layer--cabin">
        <WinterSnowfall reduced={reduced} density="subtle" />
        <div className="panel modal">
          <IcicleFringe variant="panel" />
          <WinterPanelMotes />
          <div className="panel__core modal__core">
            <div className="modal__header">
              <h2 className="modal__title">Settings</h2>
              <button type="button" className="menu-note" onClick={() => setSheet(null)}>
                Back — Esc
              </button>
            </div>
            <SettingsPanel />
          </div>
        </div>
      </WinterBurstSurface>
    )
  }

  if (sheet === 'credits') {
    return (
      <WinterBurstSurface style={{ display: 'contents' }}>
        <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 11 }}>
          <WinterSnowfall reduced={reduced} density="subtle" />
        </div>
        <Credits onBack={() => setSheet(null)} />
      </WinterBurstSurface>
    )
  }

  if (sheet === 'confirmReset') {
    return (
      <WinterBurstSurface className="layer layer--menu layer--cabin">
        <WinterSnowfall reduced={reduced} density="subtle" />
        <div className="panel modal" style={{ width: 'min(26rem, 90vw)' }}>
          <IcicleFringe variant="panel" />
          <WinterPanelMotes />
          <div className="panel__core modal__core">
            <h2 className="modal__title">Start over?</h2>
            <p className="prose" style={{ marginTop: '0.6rem' }}>
              This erases the journal, the memories she has found, and how far she has walked.
              It cannot be undone.
            </p>
            <div className="menu">
              <button
                type="button"
                className="menu-item"
                onClick={() => {
                  audio.cue('uiBack')
                  resetProgress()
                  setSheet(null)
                }}
              >
                <span>Yes, erase everything</span>
                <span className="menu-item__icon">↺</span>
              </button>
              <button type="button" className="menu-item" onClick={() => setSheet(null)}>
                <span>Keep my progress</span>
                <span className="menu-item__icon">←</span>
              </button>
            </div>
          </div>
        </div>
      </WinterBurstSurface>
    )
  }

  const choice = (item: (typeof items)[number], i: number) => (
    <button
      key={item.label}
      type="button"
      className={
        item.small
          ? 'pane__item pane__item--small'
          : item.keepsake
            ? 'pane__item pane__item--keepsake'
            : 'pane__item'
      }
      data-active={i === active}
      disabled={item.disabled}
      title={item.title}
      onMouseEnter={() => {
        if (!item.disabled) setActive(i)
      }}
      onFocus={() => setActive(i)}
      onClick={item.run}
    >
      {item.sublabel ? (
        <span className="pane__stack">
          <span className="pane__label">{item.label}</span>
          <span className="pane__sublabel">{item.sublabel}</span>
        </span>
      ) : (
        <span className="pane__label">{item.label}</span>
      )}
      {item.small ? null : (
        <span
          className={item.keepsake ? 'pane__arrow pane__arrow--keepsake' : 'pane__arrow'}
          aria-hidden="true"
        >
          {item.keepsake ? '✦' : '→'}
        </span>
      )}
    </button>
  )

  return (
    <WinterBurstSurface className="title-screen title-screen--cabin" data-leaving={leaving}>
      {/* Without the cabin, the two of them stand beside the menu instead. */}
      {cabin ? null : <div className="title-screen__memory" aria-hidden="true" />}
      <MenuSnowfall reduced={reduced} />
      <div className="title-screen__frost-vignette" aria-hidden="true" />
      <div className="title-screen__block">
        <p className="title-birthday">
          <span className="title-ornament" aria-hidden="true">
            <span className="title-ornament__line title-ornament__line--left" />
            <span className="title-ornament__star">✦</span>
          </span>
          <span className="title-birthday__text">Merry Christmas Mari. My little light.</span>
          <span className="title-ornament" aria-hidden="true">
            <span className="title-ornament__star">✦</span>
            <span className="title-ornament__line title-ornament__line--right" />
          </span>
        </p>

        <WinterizedTitle text={TITLE.main} />

        <p className="subtitle title-subtitle-ornate">
          <span className="title-subtitle__star" aria-hidden="true">✦</span>
          <span>{TITLE.subtitle}</span>
          <span className="title-subtitle__star" aria-hidden="true">✦</span>
        </p>

        <nav ref={pane} className="pane pane--christmas" aria-label="Main menu">
          <ChristmasPaneGarland />
          <WinterPanelMotes count={5} />
          <span ref={ember} className="pane__ember" aria-hidden="true" />
          {items.map((item, i) => {
            if (item.small) return null
            return (
              <Fragment key={item.label}>
                {item.keepsake && !items[i - 1]?.keepsake ? (
                  <div className="pane__divider" aria-hidden="true" />
                ) : null}
                {choice(item, i)}
              </Fragment>
            )
          })}
          <div className="pane__row">{items.map((item, i) => (item.small ? choice(item, i) : null))}</div>
        </nav>

        <p className="menu-note">
          {endingComplete
            ? 'You have been here before. It is still true.'
            : hasSave
              ? 'Continue picks up where she stopped.'
              : 'Best with sound on, and the lights down low.'}
        </p>
      </div>
    </WinterBurstSurface>
  )
}

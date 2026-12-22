import { useState, useMemo } from 'react'
import { useGame } from '../store/gameStore'
import { MEMORIES } from '../content/memories'
import { CONSTELLATIONS } from '../content/constellations'
import { GIRL } from '../content/characters'
import { Emblem } from './Emblem'
import {
  IcicleFringe,
  WinterBurstSurface,
  WinterPanelMotes,
  WinterSnowfall,
} from './Settings'
import { audio } from '../systems/audio/audio'

type TabId = 'journey' | 'memories' | 'stars' | 'last'

const JOURNEY_CHAPTERS = [
  {
    id: 'cabin',
    index: 0,
    numeral: '1',
    name: 'The Cabin',
    hereText: 'Out of the storm, by the fire.',
    doneText: 'Behind her now.',
  },
  {
    id: 'town',
    index: 1,
    numeral: '2',
    name: 'Alder Park',
    hereText: 'She is here.',
    doneText: 'Behind her now.',
  },
  {
    id: 'stormRoad',
    index: 2,
    numeral: '3',
    name: 'The Storm Road',
    hereText: 'Walking alone in the rain — Elmsworth.',
    doneText: 'The rainy overlook, in the rain.',
  },
] as const

/**
 * The journal. Deliberately a keepsake rather than a menu: obsidian frost stock,
 * a page-turn on tab change, pressed-flower plates where a photograph would go.
 *
 * It never reveals the parking lot before she gets there — the final page stays
 * locked until the ending is complete.
 */
export function Journal() {
  const toggleJournal = useGame((s) => s.toggleJournal)
  const openParkingLotMemory = useGame((s) => s.openParkingLotMemory)
  const save = useGame((s) => s.save)
  const [tab, setTab] = useState<TabId>('memories')
  const [failedPhotos, setFailedPhotos] = useState<Set<string>>(() => new Set())

  const tabs: { id: TabId; label: string }[] = [
    { id: 'journey', label: 'The journey' },
    { id: 'memories', label: 'Memories' },
    { id: 'stars', label: 'Constellations' },
    { id: 'last', label: save.endingComplete ? 'The beginning' : '· · ·' },
  ]

  const isStormRoad = save.chapter === 'stormRoad'
  const isParkingLot = save.chapter === 'parkingLot' || save.chapter === 'ending'
  const storyStage = useMemo(() => {
    if (save.chapter === 'cabin') return 0
    if (save.chapter === 'town' || save.chapter === 'cottage') return 1
    if (save.chapter === 'stormRoad') return save.endingComplete ? 3 : 2
    if (isParkingLot) return save.endingComplete ? 3 : -1
    return 2
  }, [isParkingLot, save.chapter, save.endingComplete])

  return (
    <WinterBurstSurface className="layer layer--menu" data-chapter={save.chapter}>
      <WinterSnowfall density="subtle" />
      <div className="panel journal">
        <IcicleFringe variant="panel" />
        <WinterPanelMotes />
        <div className="panel__core journal__core">
          <div className="journal__tabs" role="tablist" aria-label="Journal sections">
            <Emblem
              className="journal__emblem"
              stroke="var(--mood-accent, #f0f5fa)"
            />
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                className="journal__tab"
                data-on={tab === t.id}
                onClick={() => {
                  audio.cue('journal')
                  setTab(t.id)
                }}
              >
                {t.label}
              </button>
            ))}
            <div className="journal__spacer" />
            <button
              type="button"
              className="journal__tab journal__close"
              onClick={toggleJournal}
            >
              Close — J
            </button>
          </div>

          <div className="journal__page" key={tab}>
            {tab === 'journey' && (
              <>
                <h3 className="journal__heading">Where she has walked</h3>
                <div className="journal__meta">{GIRL.displayName}'s journal</div>
                {JOURNEY_CHAPTERS.map((c) => {
                  const done = storyStage > c.index
                  const here = storyStage === c.index
                  return (
                    <div className={`entry ${done || here ? '' : 'entry--locked'}`} key={c.id}>
                      <div className="entry__plate">
                        <span style={{ opacity: done ? 1 : here ? 0.9 : 0.35, fontSize: done || here ? '1.35rem' : '1.05rem' }}>
                          {done ? '❄' : here ? '✦' : c.numeral}
                        </span>
                      </div>
                      <div>
                        <h4 className="entry__title">{c.name}</h4>
                        <p className="entry__text">
                          {done ? c.doneText : here ? c.hereText : 'Not yet.'}
                        </p>
                      </div>
                    </div>
                  )
                })}

                <div className="journal__keepsake-section">
                  <div className="journal__section-label">Kept memory</div>
                  <button
                    type="button"
                    className="journal__keepsake"
                    data-current={isParkingLot}
                    onClick={() => {
                      if (isParkingLot) {
                        audio.cue('uiBack')
                        toggleJournal()
                        return
                      }
                      audio.cue('uiConfirm')
                      audio.stopAll(0.6)
                      openParkingLotMemory()
                    }}
                  >
                    <div className="entry__plate journal__keepsake-plate" aria-hidden="true">
                      <span>✦</span>
                    </div>
                    <div className="journal__keepsake-body">
                      <div className="journal__keepsake-title">Memory — The Parking Lot</div>
                      <p className="entry__text">
                        {isParkingLot
                          ? 'Here now — the one memory we kept.'
                          : 'An ordinary lot, a quiet car, and where everything began.'}
                      </p>
                    </div>
                    <span className="journal__keepsake-action" aria-hidden="true">
                      {isParkingLot ? 'Return' : 'Visit →'}
                    </span>
                  </button>
                </div>
              </>
            )}

            {tab === 'memories' && (
              <>
                <h3 className="journal__heading">What she kept</h3>
                <div className="journal__meta">
                  {save.memories.length} of {MEMORIES.length} found
                </div>
                {MEMORIES.map((m) => {
                  const found = save.memories.includes(m.id)
                  return (
                    <div className={`entry ${found ? '' : 'entry--locked'}`} key={m.id}>
                      <div className="entry__plate">
                        {found && m.photo && !failedPhotos.has(m.id) ? (
                          <img
                            className={m.id === 'photograph' ? 'entry__photo--portrait' : undefined}
                            src={m.photo}
                            alt={m.photoAlt ?? ''}
                            onError={() => {
                              // A missing photograph is fine — fall back to the motif.
                              setFailedPhotos((current) => new Set(current).add(m.id))
                            }}
                          />
                        ) : (
                          <span style={{ fontSize: '1.5rem', opacity: found ? 0.75 : 0.3 }}>
                            {found ? SHAPE_GLYPH[m.shape] : '·'}
                          </span>
                        )}
                      </div>
                      <div>
                        <h4 className="entry__title">{found ? m.title : 'Not found yet'}</h4>
                        <p className="entry__text">
                          {found ? m.message : 'Somewhere along the way.'}
                        </p>
                      </div>
                    </div>
                  )
                })}
              </>
            )}

            {tab === 'stars' && (
              <>
                <h3 className="journal__heading">What she drew in the sky</h3>
                <div className="journal__meta">
                  {save.constellations.length} of {CONSTELLATIONS.length} drawn
                </div>
                {CONSTELLATIONS.map((c) => {
                  const done = save.constellations.includes(c.id)
                  return (
                    <div className={`entry ${done ? '' : 'entry--locked'}`} key={c.id}>
                      <div className="entry__plate">
                        <span style={{ fontSize: '1.4rem', opacity: done ? 0.8 : 0.3 }}>
                          {done ? '✦' : '·'}
                        </span>
                      </div>
                      <div>
                        <h4 className="entry__title">{done ? c.name : 'Still just stars'}</h4>
                        <p className="entry__text">{done ? c.message : 'Not yet joined.'}</p>
                      </div>
                    </div>
                  )
                })}
              </>
            )}

            {tab === 'last' && (
              <>
                {save.endingComplete ? (
                  isStormRoad ? (
                    <>
                      <h3 className="journal__heading">The Rainy Overlook</h3>
                      <div className="journal__meta">Elmsworth, in the rain</div>
                      <p className="entry__text" style={{ fontSize: '1.05rem' }}>
                        Even after the road split in the rain, he liked her exactly as she is.
                      </p>
                      <p className="entry__text" style={{ marginTop: '1.2rem' }}>
                        The Peach turned around here. The Cheetah had left a light on.
                      </p>
                    </>
                  ) : (
                    <>
                      <h3 className="journal__heading">The beginning</h3>
                      <div className="journal__meta">The last page</div>
                      <p className="entry__text" style={{ fontSize: '1.05rem' }}>
                        An ordinary parking lot. A car. And a conversation nobody wanted to end.
                      </p>
                      <p className="entry__text" style={{ marginTop: '1.2rem' }}>
                        The beginning was waiting for them all along.
                      </p>
                    </>
                  )
                ) : (
                  <>
                    <h3 className="journal__heading">· · ·</h3>
                    <div className="journal__meta">Sealed</div>
                    <p className="entry__text">
                      The last page of the journal is folded over and tucked into itself. It is
                      not time yet.
                    </p>
                  </>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </WinterBurstSurface>
  )
}

const SHAPE_GLYPH: Record<string, string> = {
  flower: '❀',
  photo: '❑',
  ticket: '✂',
  musicbox: '♪',
  charm: '❤',
  shell: '◗',
}

import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { createSynergyEngine } from '../shared/core/synergy.mjs'
import { createMatchupModel } from '../shared/core/matchup.mjs'
import { createMetaModel } from '../shared/core/meta-strength.mjs'
import { createDraftAdvisor } from '../shared/core/ai-draft.mjs'
import { createCounterEngine } from '../shared/core/counters.mjs'
import { createChemistryEngine } from '../shared/core/chemistry.mjs'
import { createLocalReviewEngine } from '../shared/core/local-review.mjs'
import { normalizeCoachDecision } from '../shared/coach-protocol.mjs'
import { applyTacticalAdjustments, createBuiltinCoach, findMissingOppLanes } from '../coaches/builtin/coach.js'

const dataDir = path.resolve(process.cwd(), 'src/data')
const loadJson = (name: string) => JSON.parse(readFileSync(path.join(dataDir, name), 'utf8'))

const heroes = loadJson('heroes.json')
const synergy = loadJson('hero-synergy.json')
const macro = loadJson('hero-macro.json')
const kplStats = loadJson('kpl-stats.json')
const counters = loadJson('hero-counters.json')
const heroMap = new Map<number, any>(heroes.map((h: any) => [h.id, h]))

const synergyEngine = createSynergyEngine({ heroes, synergy, macro })
const matchupModel = createMatchupModel({ heroes, synergy, macro })
const metaModel = createMetaModel({ heroes, stats: kplStats })
const counterEngine = createCounterEngine({ counters, heroMap })
const chemistryEngine = createChemistryEngine({ heroMap, synergy, macro })
const draftAdvisor = createDraftAdvisor({ heroes, heroMap, kplStats, synergyEngine, synergy, macro })
const builtinCoach = createBuiltinCoach({ heroes, heroMap, kplStats, draftAdvisor, counterEngine })
const localReviewEngine = createLocalReviewEngine({
  heroMap, kplStats, synergyEngine, matchupModel, metaModel, counterEngine, chemistryEngine,
})

describe('v3.0 builtin coach & local review engine', () => {
  it('detects missing opponent lanes accurately for Phase-2 ban pinch', () => {
    // 廉颇(105, 对抗路/游走), 赵云(107, 打野), 小乔(106, 中路) -> 缺发育路(4)与游走(5)
    const missing = findMissingOppLanes([105, 107, 106], heroMap)
    expect(missing).toContain(4)
    expect(missing).toContain(5)
    expect(missing.length).toBe(2)
  })

  it('boosts heroes in opponent missing lanes during Phase-2 bans', () => {
    // 孙尚香(111) 主路发育路(4)，廉颇(105) 主路对抗路(1)
    const adjusted = applyTacticalAdjustments({
      candidates: [
        { id: 105, name: '廉颇', score: 20, adjusted: 20, reasons: [] },
        { id: 111, name: '孙尚香', score: 20, adjusted: 20, reasons: [] },
      ],
      type: 'ban',
      myPicks: [108, 109, 110],
      oppPicks: [120, 107, 106], // 白起(对抗), 赵云(打野), 小乔(中路) -> 缺发育路(4)
      heroMap,
      kplStats,
    })
    expect(adjusted[0].id).toBe(111)
    expect(adjusted[0].tacticalReason).toContain('二段卡池')
  })

  it('actively picks hard counters against opponent mobility cores', () => {
    // 对手已选 镜(531) + 公孙离(199)：东皇太一(187) 强压制命中 2 人，应反超同分普通游走 廉颇(105)
    const adjusted = applyTacticalAdjustments({
      candidates: [
        { id: 105, name: '廉颇', score: 20, adjusted: 20, reasons: [] },
        { id: 187, name: '东皇太一', score: 20, adjusted: 20, reasons: [] },
      ],
      type: 'pick',
      myPicks: [],
      oppPicks: [531, 199],
      heroMap,
      kplStats,
      counterEngine,
    })
    expect(adjusted[0].id).toBe(187)
    expect(adjusted[0].tacticalReason).toContain('机制反制')
  })

  it('protectively bans hard counters to our already-picked cores', () => {
    // 我方已选 张飞(171) + 嫦娥(515)：伽罗(508) 破盾天克，Ban 优先级应大幅提升
    const adjusted = applyTacticalAdjustments({
      candidates: [
        { id: 111, name: '孙尚香', score: 20, adjusted: 20, reasons: [] },
        { id: 508, name: '伽罗', score: 20, adjusted: 20, reasons: [] },
      ],
      type: 'ban',
      myPicks: [171, 515],
      oppPicks: [],
      heroMap,
      kplStats,
      counterEngine,
    })
    expect(adjusted[0].id).toBe(508)
    expect(adjusted[0].tacticalReason).toContain('保护核心')
  })

  it('produces valid coach protocol decisions for both ban and pick without network', () => {
    const available = heroes.map((h: any) => h.id)
    const banDecision = builtinCoach.decide({
      settings: { mode: 'global', format: 5, ruleset: 'kpl2026', opponent: 'ai', humanSide: 'blue' },
      currentGame: { number: 1, isPeak: false, actions: [] },
      previousGames: [],
      available,
      side: 'red',
      type: 'ban',
      seed: 'v3-test',
      seriesIndex: 0,
    })
    const normalized = normalizeCoachDecision(banDecision, new Set(available), heroMap)
    expect(normalized).not.toBeNull()
    expect(available).toContain(normalized.heroId)
    expect(normalized.reason.length).toBeGreaterThan(4)
    expect(normalized.shortlist.length).toBeGreaterThan(0)
  })

  it('generates complete deterministic local review without LLM', () => {
    const actions = [
      { side: 'blue', type: 'ban', heroId: 105 },
      { side: 'red', type: 'ban', heroId: 106 },
      { side: 'blue', type: 'pick', heroId: 120 },
      { side: 'blue', type: 'pick', heroId: 107 },
      { side: 'blue', type: 'pick', heroId: 110 },
      { side: 'blue', type: 'pick', heroId: 111 },
      { side: 'blue', type: 'pick', heroId: 118 },
      { side: 'red', type: 'pick', heroId: 123 },
      { side: 'red', type: 'pick', heroId: 116 },
      { side: 'red', type: 'pick', heroId: 109 },
      { side: 'red', type: 'pick', heroId: 112 },
      { side: 'red', type: 'pick', heroId: 114 },
    ]
    const result = localReviewEngine.review({
      settings: { mode: 'global', format: 5, ruleset: 'kpl2026', opponent: 'ai', humanSide: 'blue' },
      blueName: '我方',
      redName: 'KPL 基准教练',
      currentGame: { number: 1, isPeak: false, actions },
      previousGames: [],
    })
    expect(result.review.verdict.blueWinRate + result.review.verdict.redWinRate).toBe(100)
    expect(result.review.blue.strengths.length).toBeGreaterThan(0)
    expect(result.review.red.gameplan.length).toBeGreaterThan(0)
    expect(result.review.keyFactors.length).toBeGreaterThan(0)
    expect(result.synergyBasis.radar.axes.length).toBe(8)
    expect(result.synergyBasis.lanes.length).toBe(5)
    expect(result.model).toBe('KPL 纯算法引擎')
  })
})

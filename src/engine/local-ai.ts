/**
 * 浏览器端纯算法总入口（零后端、零 API Key、毫秒级本地运行）
 *
 * 统一装配 heroes / synergy / macro / kpl-stats 数据与 shared/core 算法内核，
 * 向前端暴露：
 * - listCoaches / getCoach：教练注册表（当前内置 0 号 KPL 基准教练）
 * - runLocalCoachTurn：同步执行一轮纯算法 BP 决策
 * - runLocalReview：同步生成完整七维纯算法复盘报告
 */

import heroesData from '../data/heroes.json'
import synergyData from '../data/hero-synergy.json'
import macroData from '../data/hero-macro.json'
import kplStatsData from '../data/kpl-stats.json'
import metaTiersData from '../data/meta-tiers.json'
import countersData from '../data/hero-counters.json'
import { createSynergyEngine } from '../../shared/core/synergy.mjs'
import { createMatchupModel } from '../../shared/core/matchup.mjs'
import { createDraftAdvisor } from '../../shared/core/ai-draft.mjs'
import { createMetaModel } from '../../shared/core/meta-strength.mjs'
import { createCounterEngine } from '../../shared/core/counters.mjs'
import { createChemistryEngine } from '../../shared/core/chemistry.mjs'
import { createLocalReviewEngine } from '../../shared/core/local-review.mjs'
import { normalizeCoachDecision } from '../../shared/coach-protocol.mjs'
import { createCoachRegistry } from '../../coaches/registry.mjs'
import type { AiDraftResult, DraftReview, Hero, SeriesSnapshot, StatsBasis, SynergyBasis } from '../types'

const heroes = heroesData as Hero[]
const heroMap = new Map(heroes.map((h) => [h.id, h]))

const synergyEngine = createSynergyEngine({
  heroes,
  synergy: synergyData,
  macro: macroData,
})

const counterEngine = createCounterEngine({
  counters: countersData,
  heroMap,
})

const matchupModel = createMatchupModel({
  heroes,
  synergy: synergyData,
  macro: macroData,
  counterEngine,
})

const metaModel = createMetaModel({
  heroes,
  stats: kplStatsData,
  tiers: metaTiersData,
})

const draftAdvisor = createDraftAdvisor({
  heroes,
  heroMap,
  kplStats: kplStatsData,
  synergyEngine,
  synergy: synergyData,
  macro: macroData,
})

const chemistryEngine = createChemistryEngine({
  heroMap,
  synergy: synergyData,
  macro: macroData,
})

const coachRegistry = createCoachRegistry({
  heroes,
  heroMap,
  kplStats: kplStatsData,
  metaTiers: metaTiersData,
  counters: countersData,
  synergyEngine,
  synergy: synergyData,
  macro: macroData,
  draftAdvisor,
  counterEngine,
  metaModel,
})

const localReviewEngine = createLocalReviewEngine({
  heroMap,
  kplStats: kplStatsData,
  synergyEngine,
  matchupModel,
  metaModel,
  counterEngine,
  chemistryEngine,
})

export function listCoaches() {
  return coachRegistry.list()
}

export function getCoach(coachId = 'builtin') {
  return coachRegistry.get(coachId)
}

export function runLocalCoachTurn(
  draftState: Record<string, unknown> & { available: number[] },
  coachId = 'builtin',
): AiDraftResult | null {
  const coach = coachRegistry.get(coachId)
  // 私有合法集合：先快照再传入副本，防止教练篡改 available 污染校验
  const legalList = (draftState.available || []).map(Number)
  const legalSet = new Set(legalList)
  const side = draftState.side as 'blue' | 'red' | undefined
  const rawGame = draftState.currentGame as { number?: number; isPeak?: boolean; actions?: Array<Record<string, unknown>> } | undefined
  const isPeak = Boolean(rawGame?.isPeak)
  // BO7 巅峰对决盲选隔离：无论哪个教练都只能看到己方已选动作
  const visibleActions = (rawGame?.actions || [])
    .filter((a) => !isPeak || !side || a?.side === side)
    .map((a) => ({ ...a }))
  const rawPrev = (draftState.previousGames as Array<{ number?: number; isPeak?: boolean; actions?: Array<Record<string, unknown>> }> | undefined) || []
  const safeState = {
    ...draftState,
    settings: draftState.settings ? { ...(draftState.settings as Record<string, unknown>) } : undefined,
    currentGame: rawGame ? { ...rawGame, actions: visibleActions } : undefined,
    previousGames: rawPrev.map((g) => ({
      ...g,
      actions: (g?.actions || []).map((a) => ({ ...a })),
    })),
    available: [...legalList],
  }
  const raw = coach.decide(safeState)
  return normalizeCoachDecision(raw, legalSet, heroMap) as AiDraftResult | null
}

export function runLocalReview(snapshot: SeriesSnapshot): {
  review: DraftReview
  statsBasis: StatsBasis
  synergyBasis: SynergyBasis
  model: string
} {
  return localReviewEngine.review(snapshot) as {
    review: DraftReview
    statsBasis: StatsBasis
    synergyBasis: SynergyBasis
    model: string
  }
}

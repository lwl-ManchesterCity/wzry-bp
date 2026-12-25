/**
 * AI 教练竞技场天梯跑分脚本（Arena Round-Robin Runner）
 *
 * 用法：
 *   npm run arena                  # 默认 BO5 全局 BP 双循环（仅 1 位教练时跑蓝红自博弈基准）
 *   npm run arena -- --format=7    # BO7 全局 BP（含第 7 局巅峰对决）
 *   npm run arena -- --rounds=2    # 每组对阵额外增加轮次
 *
 * 所有参赛教练均从 coaches/registry.mjs 自动加载，由 v4.2 封板裁判引擎统一裁决每局胜负。
 */

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createSynergyEngine } from '../shared/core/synergy.mjs'
import { createMatchupModel } from '../shared/core/matchup.mjs'
import { createMetaModel } from '../shared/core/meta-strength.mjs'
import { createCounterEngine } from '../shared/core/counters.mjs'
import { createChemistryEngine } from '../shared/core/chemistry.mjs'
import { createDraftAdvisor } from '../shared/core/ai-draft.mjs'
import { createLocalReviewEngine } from '../shared/core/local-review.mjs'
import { normalizeCoachDecision } from '../shared/coach-protocol.mjs'
import { createCoachRegistry } from '../coaches/registry.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const load = (name) => JSON.parse(readFileSync(path.join(root, 'src/data', name), 'utf8'))

// 裁判私有只读数据（绝不与参赛教练共享对象引用，防止恶意教练篡改 heroMap/pickGroup 污染后续校验）
const judgeHeroes = load('heroes.json')
const judgeSynergy = load('hero-synergy.json')
const judgeMacro = load('hero-macro.json')
const judgeKplStats = load('kpl-stats.json')
const judgeMetaTiers = load('meta-tiers.json')
const judgeCounters = load('hero-counters.json')
const judgeHeroMap = new Map(judgeHeroes.map((h) => [h.id, Object.freeze({ ...h, laneIds: Object.freeze([...(h.laneIds || [])]) })]))
const allHeroIds = Object.freeze(judgeHeroes.map((h) => h.id))

const judgeSynergyEngine = createSynergyEngine({ heroes: judgeHeroes, synergy: judgeSynergy, macro: judgeMacro })
const judgeCounterEngine = createCounterEngine({ counters: judgeCounters, heroMap: judgeHeroMap })
const judgeMatchupModel = createMatchupModel({ heroes: judgeHeroes, synergy: judgeSynergy, macro: judgeMacro, counterEngine: judgeCounterEngine })
const judgeMetaModel = createMetaModel({ heroes: judgeHeroes, stats: judgeKplStats, tiers: judgeMetaTiers })
const judgeChemistryEngine = createChemistryEngine({ heroMap: judgeHeroMap, synergy: judgeSynergy, macro: judgeMacro })

// 教练专用独立数据副本（与裁判引擎 100% 物理隔离）
const coachHeroes = load('heroes.json')
const coachSynergy = load('hero-synergy.json')
const coachMacro = load('hero-macro.json')
const coachKplStats = load('kpl-stats.json')
const coachMetaTiers = load('meta-tiers.json')
const coachCounters = load('hero-counters.json')
const coachHeroMap = new Map(coachHeroes.map((h) => [h.id, h]))
const coachSynergyEngine = createSynergyEngine({ heroes: coachHeroes, synergy: coachSynergy, macro: coachMacro })
const coachCounterEngine = createCounterEngine({ counters: coachCounters, heroMap: coachHeroMap })
const coachMetaModel = createMetaModel({ heroes: coachHeroes, stats: coachKplStats, tiers: coachMetaTiers })
const coachDraftAdvisor = createDraftAdvisor({
  heroes: coachHeroes,
  heroMap: coachHeroMap,
  kplStats: coachKplStats,
  synergyEngine: coachSynergyEngine,
  synergy: coachSynergy,
  macro: coachMacro,
})

const registry = createCoachRegistry({
  heroes: coachHeroes,
  heroMap: coachHeroMap,
  kplStats: coachKplStats,
  metaTiers: coachMetaTiers,
  counters: coachCounters,
  synergyEngine: coachSynergyEngine,
  synergy: coachSynergy,
  macro: coachMacro,
  draftAdvisor: coachDraftAdvisor,
  counterEngine: coachCounterEngine,
  metaModel: coachMetaModel,
})

const judge = createLocalReviewEngine({
  heroMap: judgeHeroMap,
  kplStats: judgeKplStats,
  synergyEngine: judgeSynergyEngine,
  matchupModel: judgeMatchupModel,
  metaModel: judgeMetaModel,
  counterEngine: judgeCounterEngine,
  chemistryEngine: judgeChemistryEngine,
})

const KPL_STEPS = [
  ['blue', 'ban'], ['red', 'ban'], ['blue', 'ban'], ['red', 'ban'],
  ['blue', 'pick'], ['red', 'pick'], ['red', 'pick'], ['blue', 'pick'], ['blue', 'pick'], ['red', 'pick'],
  ['red', 'ban'], ['blue', 'ban'], ['red', 'ban'], ['blue', 'ban'], ['red', 'ban'], ['blue', 'ban'],
  ['red', 'pick'], ['blue', 'pick'], ['blue', 'pick'], ['red', 'pick'],
]

const PEAK_STEPS = [
  ...Array.from({ length: 5 }, () => ['blue', 'pick']),
  ...Array.from({ length: 5 }, () => ['red', 'pick']),
]

function parseArg(name, fallback) {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`))
  return hit ? Number(hit.split('=')[1]) || fallback : fallback
}

const format = [1, 3, 5, 7].includes(parseArg('format', 5)) ? parseArg('format', 5) : 5
const rounds = Math.max(1, parseArg('rounds', 1))

function playSeries(blueCoach, redCoach, seriesTag) {
  const settings = { mode: 'global', format, ruleset: 'kpl2026', opponent: 'ai-vs-ai', humanSide: 'blue' }
  const previousGames = []
  const usedBlueGroups = new Set()
  const usedRedGroups = new Set()
  const groupOf = (id) => judgeHeroMap.get(Number(id))?.pickGroup || `hero-${id}`
  let blueGames = 0
  let redGames = 0
  let draws = 0
  let blueRateSum = 0
  let redRateSum = 0
  let blueClosureSum = 0
  let redClosureSum = 0

  for (let g = 1; g <= format; g += 1) {
    const isPeak = format === 7 && g === 7
    const steps = isPeak ? PEAK_STEPS : KPL_STEPS
    const actions = []
    const gameUsedIds = new Set()
    const gamePickedGroups = new Set()

    for (let s = 0; s < steps.length; s += 1) {
      const [side, type] = steps[s]
      const coach = side === 'blue' ? blueCoach : redCoach
      const lockedGroups = !isPeak && type === 'pick' ? (side === 'blue' ? usedBlueGroups : usedRedGroups) : new Set()
      const myPeakGroups = isPeak
        ? new Set(actions.filter((a) => a.side === side).map((a) => groupOf(a.heroId)))
        : null
      const available = allHeroIds.filter((id) => {
        const grp = groupOf(id)
        if (isPeak) return !myPeakGroups.has(grp)
        if (gameUsedIds.has(id)) return false
        if (type === 'pick' && (gamePickedGroups.has(grp) || lockedGroups.has(grp))) return false
        return true
      })

      // 巅峰对决盲选：看不到对手已选英雄；同时传入深拷贝与私有合法集隔离，防止教练污染状态
      const legalSet = new Set(available)
      const visibleActions = (isPeak ? actions.filter((a) => a.side === side) : actions).map((a) => ({ ...a }))
      const safePrevGames = previousGames.map((pg) => ({
        ...pg,
        actions: (pg.actions || []).map((a) => ({ ...a })),
      }))
      const raw = coach.decide({
        settings: { ...settings },
        currentGame: { number: g, isPeak, actions: visibleActions },
        previousGames: safePrevGames,
        available: [...available],
        side,
        type,
        seed: `${seriesTag}-${side}-g${g}`,
        seriesIndex: side === 'blue' ? 0 : 2,
      })
      const dec = normalizeCoachDecision(raw, legalSet, judgeHeroMap)
      const heroId = dec?.heroId ?? available[0]
      actions.push({ side, type, heroId })
      if (!isPeak) {
        gameUsedIds.add(heroId)
        if (type === 'pick') {
          gamePickedGroups.add(groupOf(heroId))
          ;(side === 'blue' ? usedBlueGroups : usedRedGroups).add(groupOf(heroId))
        }
      }
    }

    // 赛后独立合法性回放校验（完全基于裁判私有 judgeHeroMap，确保任何违规阵容无法进入评分）
    const checkBlue = new Set()
    const checkRed = new Set()
    const checkGameGroups = new Set()
    for (const act of actions) {
      if (act.type !== 'pick') continue
      const grp = groupOf(act.heroId)
      if (isPeak) {
        const own = act.side === 'blue' ? checkBlue : checkRed
        if (own.has(grp)) throw new Error(`巅峰对决违规：${act.side} 队内重复选择同组英雄 ${act.heroId}`)
        own.add(grp)
      } else {
        if (checkGameGroups.has(grp)) throw new Error(`普通局违规：同局重复选择同组英雄 ${act.heroId}`)
        checkGameGroups.add(grp)
      }
    }

    const currentGame = { number: g, isPeak, actions }
    const res = judge.review({
      blueName: blueCoach.name,
      redName: redCoach.name,
      currentGame,
      previousGames,
      settings,
    })
    const { blueWinRate, redWinRate } = res.review.verdict
    blueRateSum += blueWinRate
    redRateSum += redWinRate
    blueClosureSum += res.synergyBasis.closure.blue.passed
    redClosureSum += res.synergyBasis.closure.red.passed
    if (blueWinRate > redWinRate) blueGames += 1
    else if (redWinRate > blueWinRate) redGames += 1
    else draws += 1
    previousGames.push(currentGame)
  }

  return {
    blueGames,
    redGames,
    draws,
    blueAvgRate: Number((blueRateSum / format).toFixed(1)),
    redAvgRate: Number((redRateSum / format).toFixed(1)),
    blueAvgClosure: Number((blueClosureSum / format).toFixed(1)),
    redAvgClosure: Number((redClosureSum / format).toFixed(1)),
  }
}

const list = registry.list()
const coaches = list.map((item) => registry.get(item.id))

console.log(`\n🏆 wzry-bp AI 教练竞技场 · BO${format} 全局 BP 天梯评测`)
console.log(`参赛教练 (${coaches.length})：${coaches.map((c) => `${c.name}(${c.id})`).join('、')}\n`)

const stats = new Map(
  coaches.map((c) => [c.id, {
    id: c.id, name: c.name, seriesWin: 0, seriesLoss: 0, gameWin: 0, gameLoss: 0, draws: 0, rateSum: 0, closureSum: 0, games: 0,
  }]),
)

const pairings = []
if (coaches.length === 1) {
  pairings.push([coaches[0], coaches[0], 'self-benchmark'])
} else {
  for (let r = 0; r < rounds; r += 1) {
    for (let i = 0; i < coaches.length; i += 1) {
      for (let j = 0; j < coaches.length; j += 1) {
        if (i === j) continue
        pairings.push([coaches[i], coaches[j], `r${r + 1}-${coaches[i].id}-vs-${coaches[j].id}`])
      }
    }
  }
}

for (const [blue, red, tag] of pairings) {
  const res = playSeries(blue, red, tag)
  console.log(
    `[BO${format}] 蓝·${blue.name} ${res.blueGames}:${res.redGames} 红·${red.name}`
    + ` | 均胜率 ${res.blueAvgRate}%:${res.redAvgRate}% | 均闭环 ${res.blueAvgClosure}:${res.redAvgClosure}`,
  )
  if (blue.id === red.id) continue
  const bs = stats.get(blue.id)
  const rs = stats.get(red.id)
  bs.gameWin += res.blueGames
  bs.gameLoss += res.redGames
  bs.draws += res.draws
  bs.rateSum += res.blueAvgRate * format
  bs.closureSum += res.blueAvgClosure * format
  bs.games += format
  rs.gameWin += res.redGames
  rs.gameLoss += res.blueGames
  rs.draws += res.draws
  rs.rateSum += res.redAvgRate * format
  rs.closureSum += res.redAvgClosure * format
  rs.games += format
  if (res.blueGames > res.redGames) { bs.seriesWin += 1; rs.seriesLoss += 1 }
  else if (res.redGames > res.blueGames) { rs.seriesWin += 1; bs.seriesLoss += 1 }
}

if (coaches.length > 1) {
  const ranked = [...stats.values()].sort((a, b) => (b.gameWin - a.gameWin) || (b.rateSum - a.rateSum))
  console.log('\n📊 天梯排行榜：')
  ranked.forEach((row, idx) => {
    const winPct = row.games ? ((row.gameWin / row.games) * 100).toFixed(1) : '0.0'
    const avgRate = row.games ? (row.rateSum / row.games).toFixed(1) : '0.0'
    const avgClosure = row.games ? (row.closureSum / row.games).toFixed(1) : '0.0'
    console.log(
      `#${idx + 1} ${row.name} (${row.id}) | 小局 ${row.gameWin}胜${row.gameLoss}负 (${winPct}%) | 系列赛 ${row.seriesWin}胜${row.seriesLoss}负 | 场均评估胜率 ${avgRate}% | 场均闭环 ${avgClosure}/7`,
    )
  })
} else {
  console.log('\n💡 当前仅注册 1 位基准教练（builtin），已完成蓝红自博弈基准校验。')
  console.log('   将其他模型按 coaches/COACH_SPEC.md 编写的 coach.js 注册到 coaches/registry.mjs 后，再次运行 npm run arena 即可自动跑出天梯榜！')
}

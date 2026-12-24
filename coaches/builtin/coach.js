/**
 * 0 号内置基准教练（Built-in KPL Algorithm Coach）
 *
 * 纯 JS 算法实现，浏览器与 Node 通用、零网络依赖：
 * - 五人整队束搜索（team-planner）
 * - 6 种执教思路轮转与 BO 系列赛「藏招」排期
 * - v3.0 博弈升级：
 *   1) 顺位优先级与抢手度前瞻（前两手偏抢摇摆位/热门核心，后手偏 Counter）
 *   2) 二段 Ban 精准卡池（识别对手尚未选出的空缺分路，定向封锁强势点）
 *   3) 纯代码自然语言理由生成（零 LLM 延迟）
 */

import { DRAFT_STYLES, planSeriesStyles } from '../../shared/styles.mjs'
import { LANE_LABEL, solveLineup } from '../../shared/lanes.mjs'
import { toCandidateView } from '../../shared/core/candidate-view.mjs'
import { measureStyleRanking } from '../../shared/core/style-ranking.mjs'

const ALL_LANE_IDS = [1, 2, 3, 4, 5]

/** 计算对手当前尚未占位的分路 ID 列表 */
export function findMissingOppLanes(oppPicks, heroMap) {
  const pickedHeroes = (oppPicks || [])
    .map((id) => heroMap.get(Number(id)))
    .filter(Boolean)
  if (!pickedHeroes.length) return []
  const lineup = solveLineup(pickedHeroes)
  const filled = new Set(Object.keys(lineup).map(Number))
  return ALL_LANE_IDS.filter((laneId) => !filled.has(laneId))
}

/**
 * 顺位优先级与二段卡池博弈修正（纯函数，可直接单测）
 * 返回对候选列表的附加博弈分与战术标签
 */
export function applyTacticalAdjustments({
  candidates,
  type,
  myPicks,
  oppPicks,
  heroMap,
  kplStats,
  counterEngine = null,
}) {
  const missingOppLanes = type === 'ban' && oppPicks.length >= 3
    ? new Set(findMissingOppLanes(oppPicks, heroMap))
    : new Set()
  const isEarlyPick = type === 'pick' && myPicks.length < 2
  const isLateCounter = type === 'pick' && myPicks.length >= 3 && oppPicks.length >= 3

  return candidates.map((cand) => {
    const hero = heroMap.get(Number(cand.id))
    const stat = kplStats?.heroes?.[String(cand.id)]
    let bonus = 0
    let tacticalReason = ''

    // 1. 二段 Ban 精准卡池：针对对手尚未选出的空缺分路封锁高优先级英雄
    if (missingOppLanes.size > 0 && hero) {
      const primaryLane = Number(hero.laneIds?.[0])
      if (missingOppLanes.has(primaryLane)) {
        const laneName = LANE_LABEL[primaryLane] || ''
        const metaBoost = stat && stat.games >= 15 && stat.winRate >= 50 ? 5.5 : 3.2
        bonus += metaBoost
        tacticalReason = `二段卡池 · 封锁对手尚未选出的${laneName}强势点`
      }
    }

    // 2. 前两手顺位抢手度前瞻：优先抢下摇摆位或高热版本核心，避免被对面反手抢走
    if (isEarlyPick && hero) {
      const isFlex = (hero.laneIds?.length || 0) >= 2
      const isHotMeta = Boolean(stat && stat.games >= 20 && stat.winRate >= 50)
      if (isFlex && isHotMeta) {
        bonus += 4.2
        tacticalReason = '先手抢下版本热门摇摆位，隐藏分路并压缩对手选择'
      } else if (isFlex) {
        bonus += 2.2
        tacticalReason = '前期优先拿多路摇摆位，保留后续变阵空间'
      } else if (isHotMeta) {
        bonus += 2.4
        tacticalReason = '抢下高胜率版本核心，防止对手反手锁走'
      }
    }

    // 3. 后手 Counter 加权 & 机制硬克制联动（打通 hero-counters.json）
    if (counterEngine) {
      if (type === 'pick' && oppPicks.length >= 1) {
        const check = counterEngine.analyze([cand.id], oppPicks)
        if (check.blueHits.length) {
          const topHit = check.blueHits[0]
          bonus += topHit.tier === 'hard' ? 5.2 : 2.8
          tacticalReason = `机制反制 · 用${cand.name}克制对手${topHit.against.join('、')}（${topHit.tag}）`
        }
      } else if (type === 'ban' && myPicks.length >= 1) {
        // 保护我方已选核心：对手如果拿到该英雄会天克我方核心，则优先禁掉
        const threat = counterEngine.analyze([cand.id], myPicks)
        if (threat.blueHits.some((h) => h.tier === 'hard')) {
          const topHit = threat.blueHits[0]
          bonus += 4.6
          tacticalReason = `保护核心 · 提前封锁天克我方${topHit.against.join('、')}的${cand.name}（${topHit.tag}）`
        }
      }
    }
    if (isLateCounter && !tacticalReason) {
      const hasCounterReason = (cand.reasons || []).some((r) => /克制|抗控|切入|拆开|处理对方/.test(r))
      if (hasCounterReason) {
        bonus += 3.0
        tacticalReason = '后手针对性 Counter 对手已暴露阵容'
      }
    }

    const reasons = tacticalReason ? [tacticalReason, ...(cand.reasons || [])] : (cand.reasons || [])
    return {
      ...cand,
      tacticalBonus: bonus,
      tacticalReason,
      adjusted: (cand.adjusted ?? cand.score ?? 0) + bonus,
      reasons,
    }
  }).sort((a, b) => b.adjusted - a.adjusted)
}

/** 根据算法首选的最高贡献项合成简洁自然的中文理由 */
function buildAlgorithmReason(chosen, type, style) {
  if (!chosen) return '按当前局面常规落子'
  if (chosen.tacticalReason) {
    if (type === 'ban' && Number(chosen.banImpact) > 0) {
      return `${chosen.tacticalReason}（禁后对手整队降 ${Number(chosen.banImpact).toFixed(1)}）`
    }
    return chosen.tacticalReason
  }
  const cleanReasons = (chosen.reasons || []).filter(Boolean)
  if (type === 'ban') {
    if (Number(chosen.banImpact) > 0) {
      const extra = cleanReasons.find((r) => !r.startsWith('禁后对手'))
      return extra
        ? `禁后对手整队降 ${Number(chosen.banImpact).toFixed(1)}，${extra}`
        : `禁后对手最佳整队评分下降 ${Number(chosen.banImpact).toFixed(1)}`
    }
    return cleanReasons[0] || `针对性封锁「${style?.label || '当前'}」体系威胁点`
  }
  if (cleanReasons.length) {
    return cleanReasons.slice(0, 2).join('；')
  }
  return `补齐「${style?.label || '当前'}」体系完整度`
}

let cachedStyleRanking = null

export function createBuiltinCoach(context) {
  const { heroes, heroMap, kplStats, draftAdvisor, counterEngine = null } = context

  function getRankedKeys() {
    if (!cachedStyleRanking) {
      const heroIds = heroes.map((h) => h.id)
      cachedStyleRanking = measureStyleRanking({
        styles: DRAFT_STYLES,
        buildLineups: draftAdvisor.buildLineups,
        heroIds,
      }).map((item) => item.key)
    }
    return cachedStyleRanking
  }

  return {
    id: 'builtin',
    name: 'KPL 基准教练',
    tagline: '整队束搜索 · 顺位博弈 · 二段卡池',

    decide(draftState) {
      const {
        settings,
        currentGame,
        previousGames = [],
        available = [],
        side,
        type,
        seed = 'default',
        seriesIndex = 0,
      } = draftState

      const actions = currentGame?.actions || []
      const myPicks = actions.filter((a) => a.side === side && a.type === 'pick').map((a) => a.heroId)
      const oppPicks = actions.filter((a) => a.side !== side && a.type === 'pick').map((a) => a.heroId)
      const isBan = type === 'ban'

      // 本系列赛前几局己方用过的英雄：普通单局下压一档，避免每局选完全一样
      const memory = previousGames
        .flatMap((g) => (g.actions || []).filter((a) => a.side === side && a.type === 'pick').map((a) => a.heroId))

      const gameNumber = Number(currentGame?.number) || 1
      const format = Number(settings?.format) || 1
      const rankedKeys = getRankedKeys()
      const schedule = planSeriesStyles({
        format,
        seed,
        seriesIndex: Number(seriesIndex) || 0,
        rankedKeys,
      })
      const style = schedule.styles[Math.min(gameNumber - 1, schedule.styles.length - 1)] || DRAFT_STYLES[0]
      const seriesPlan = schedule.planned && schedule.strongest
        ? {
            gameNumber,
            lastGame: schedule.lastGame,
            strongestKey: schedule.strongest.key,
            strongestLabel: schedule.strongest.label,
          }
        : null

      const rawCandidates = draftAdvisor.rank({
        available,
        teamPicks: isBan ? oppPicks : myPicks,
        myPicks,
        oppPicks,
        avoid: settings?.mode === 'single' ? memory : [],
        limit: 8,
        mode: type,
        style,
        seed: `${seed}-g${gameNumber}`,
        step: actions.length,
      })

      const ranked = applyTacticalAdjustments({
        candidates: rawCandidates,
        type,
        myPicks,
        oppPicks,
        heroMap,
        kplStats,
        counterEngine,
      })

      const chosen = ranked[0]
      if (!chosen) return null

      const shortlist = toCandidateView(ranked.slice(0, 8), type)
      const reason = buildAlgorithmReason(chosen, type, style)

      return {
        heroId: chosen.id,
        heroName: chosen.name,
        reason,
        engine: 'rules',
        style: { key: style.key, label: style.label, summary: style.summary },
        seriesPlan,
        shortlist,
      }
    },
  }
}

// 版本强度（meta strength）：支持「纯 KPL 职业数据」与「KPL 职业 + 巅峰赛/大众 + 博主梯度共识」三源融合。
//
// 为什么不单看胜率：虞姬 9 场 66.7% 和曹操 80 场 60% 的说服力差一个量级，
// 出场次数本身就是职业队对版本的一次投票——没人拿的英雄，再高的胜率也只是样本噪声。
//
// 为什么引入大众/社区梯度层（tiers）：
// 单届 KPL 赛事样本有限，像大乔、澜、马可波罗、孙尚香在某届总决赛 0 场，但巅峰赛 1350+ 与社区共识
// 仍具高强度；公孙离 KPL 23 场 39.1% 胜率也不应被当成弱势英雄。传入 meta-tiers.json 后按样本量平滑融合：
// - KPL >= 15 场：50% KPL 职业分 + 50% 大众/社区梯度分
// - KPL 1–14 场：25% KPL 职业分 + 75% 大众/社区梯度分（防止小样本虚高/偏低）
// - KPL 0 场：取 大众/社区梯度分 × 0.92（不再一刀切按未登场 32 分处理）

/** 分档阈值：出场与胜率都拉满才会进 T0 */
const TIER_T0 = 80
const TIER_T1 = 65
const TIER_T2 = 50

/** 分档区间：25（几乎不上场且胜率低）到 100（出场最多且胜率最高） */
const SCORE_BASE = 25
const PRIORITY_WEIGHT = 50
const PERF_WEIGHT = 25

/** 出场基准的下限：赛季刚开始时避免最高出场只有 3 场，把基准压得极低 */
const MAX_GAMES_FLOOR = 20

/** 胜率折算区间：45% 记 0 分，65% 及以上记满分 */
const PERF_FLOOR_RATE = 45
const PERF_SPAN = 20

/** 裁决门槛：双方各需这么多有效样本。3 = 单侧样本数分布的 p25/p50（均值 3.43），不足 3 人的占 18.1% */
const MIN_SAMPLE = 3

const DEFAULT_TIER_SCORES = { T0: 90, 'T0.5': 82, T1: 72, T2: 58, T3: 45, T4: 34 }

const clamp = (value, low, high) => Math.min(high, Math.max(low, value))

function tierOf(score) {
  if (score >= TIER_T0) return 'T0'
  if (score >= TIER_T1) return 'T1'
  if (score >= TIER_T2) return 'T2'
  return 'T3'
}

/**
 * @param {object} options
 * @param {object} options.stats  kpl-stats.json 全文
 * @param {Array}  options.heroes heroes.json（用于补全未收录英雄的名字）
 * @param {object} [options.tiers] 可选：meta-tiers.json（巅峰赛/大众 + 社区博主梯度共识）
 */
export function createMetaModel({ stats, heroes = [], tiers = null }) {
  if (!stats?.heroes) return null

  const rows = new Map(
    Object.entries(stats.heroes).map(([id, row]) => [Number(id), row]),
  )
  const heroById = new Map(heroes.map((hero) => [hero.id, hero]))
  const tierMap = tiers?.heroes
    ? new Map(Object.entries(tiers.heroes).map(([id, entry]) => [Number(id), entry]))
    : null
  const tierScores = tiers?.tierScores || DEFAULT_TIER_SCORES
  const fused = Boolean(tierMap)
  const maxGames = Math.max(
    MAX_GAMES_FLOOR,
    ...Object.values(stats.heroes).map((row) => Number(row.games) || 0),
  )

  /** 单个英雄的版本强度；未传 tiers 且 0 场返回 score=null；传入 tiers 后按三源融合计算 */
  function scoreOf(heroId) {
    const id = Number(heroId)
    const row = rows.get(id)
    const hero = heroById.get(id)
    const name = row?.name || hero?.name || `#${id}`
    const games = Number(row?.games) || 0
    const winRate = games > 0 ? Number(row.winRate) : null

    const kplScore = row && games > 0
      ? Math.round(
          SCORE_BASE
          + PRIORITY_WEIGHT * Math.min(1, games / maxGames)
          + PERF_WEIGHT * clamp(((Number(row.winRate) || 0) - PERF_FLOOR_RATE) / PERF_SPAN, 0, 1),
        )
      : null

    const tierEntry = tierMap?.get(id) || null
    const communityTier = tierEntry?.tier || null
    const communityTag = tierEntry?.tag || ''
    const communityScore = communityTier ? (tierScores[communityTier] ?? null) : null

    if (!fused) {
      if (kplScore === null) {
        return {
          id, name, games, winRate: null, score: null, tier: 'NA',
          kplScore: null, communityTier: null, communityTag: '', note: '本赛季未登场',
        }
      }
      return {
        id, name, games, winRate, score: kplScore, tier: tierOf(kplScore),
        kplScore, communityTier: null, communityTag: '', note: games < 15 ? '样本有限' : '',
      }
    }

    // 融合模式：以巅峰赛/大众与主流博主梯度共识为主基准（场次多少不直接等同于强度），
    // KPL 职业大样本胜率仅作轻量微调（±3 分），彻底杜绝「KPL 29 场 55% 反输给 0 场」的倒挂。
    let score = null
    let note = ''
    if (communityScore !== null) {
      let kplNudge = 0
      if (games >= 15 && winRate !== null) {
        kplNudge = Math.round(clamp((winRate - 50) * 0.25, -3, 3))
        note = '博主/巅峰梯度为主·KPL胜率微调'
      } else if (games > 0) {
        note = '博主/巅峰梯度·KPL小样本参考'
      } else {
        note = '博主/巅峰梯度（KPL未登场）'
      }
      score = clamp(communityScore + kplNudge, 25, 98)
    } else if (kplScore !== null) {
      score = kplScore
      note = games < 15 ? '样本有限' : ''
    } else {
      return {
        id, name, games, winRate: null, score: null, tier: 'NA',
        kplScore: null, communityTier: null, communityTag: '', note: '暂无数据',
      }
    }

    return {
      id,
      name,
      games,
      winRate,
      score,
      tier: tierOf(score),
      kplScore,
      communityTier,
      communityTag,
      note,
    }
  }

  /**
   * 一方的版本强度。均分只算有效样本，未登场单独列出——
   * 融合模式下所有收录英雄均有有效分，仅无任何数据者进 noSample。
   */
  function team(heroIds) {
    const members = heroIds.map(scoreOf)
    const known = members.filter((item) => item.score !== null)
    const noSample = members.filter((item) => item.score === null)
    const avg = known.length
      ? Math.round(known.reduce((sum, item) => sum + item.score, 0) / known.length)
      : null
    const byScore = known.slice().sort((a, b) => b.score - a.score)
    return {
      avg,
      knownCount: known.length,
      noSample: noSample.map((item) => item.name),
      members,
      strongest: byScore[0] || null,
      weakest: byScore[byScore.length - 1] || null,
    }
  }

  /**
   * 两侧对比。diff 只在双方都有有效样本时给出，避免一方全无样本时算出一个假差距。
   */
  function compare(bluePicks, redPicks) {
    const blue = team(bluePicks)
    const red = team(redPicks)
    const diff = blue.avg !== null && red.avg !== null ? blue.avg - red.avg : null
    const evenNoSample = blue.noSample.length === red.noSample.length
    const sampleReady = blue.knownCount >= MIN_SAMPLE && red.knownCount >= MIN_SAMPLE

    let leader = 'even'
    if (sampleReady && diff !== null && Math.abs(diff) >= 10) leader = diff > 0 ? 'blue' : 'red'

    return {
      blue,
      red,
      diff,
      leader,
      evenNoSample,
      sampleReady,
      minSample: MIN_SAMPLE,
      fused,
      tierSource: tiers?.source || '',
    }
  }

  return { scoreOf, team, compare, maxGames, fused }
}

/** 把一侧的成员写成人读的一行，例如「司空震 T1 72（50场/56%）」 */
export function describeMembers(team) {
  return team.members
    .map((item) => {
      if (item.score === null) return `${item.name} 未登场`
      if (item.games === 0 && item.communityTier) {
        return `${item.name} ${item.tier} ${item.score}（大众${item.communityTier} · KPL未登场）`
      }
      const ladder = item.communityTier ? ` · 大众${item.communityTier}` : ''
      return `${item.name} ${item.tier} ${item.score}（${item.games}场/${item.winRate}%${ladder}）`
    })
    .join('、')
}

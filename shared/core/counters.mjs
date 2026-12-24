/**
 * 机制硬克制评估引擎（Counter Engine）
 *
 * 识别双方阵容之间的 KPL 高共识机制硬克制（压制/破盾/解控/格挡飞行物/真伤破坦/缴械等），
 * 既输出可读的「关键克制关系」卡片，也为裁判综合胜率提供可溯源的克制分差。
 */

const TIER_WEIGHT = { hard: 5.5, soft: 3.0 }
const MAX_SIDE_SCORE = 16

export function createCounterEngine({ counters, heroMap }) {
  const rules = Array.isArray(counters?.rules) ? counters.rules : []
  const byIndex = new Map()
  for (const rule of rules) {
    const id = Number(rule.by)
    if (!byIndex.has(id)) byIndex.set(id, [])
    byIndex.get(id).push({
      by: id,
      againstSet: new Set((rule.against || []).map(Number)),
      tier: rule.tier === 'hard' ? 'hard' : 'soft',
      tag: rule.tag || '机制克制',
      reason: rule.reason || '',
    })
  }

  const nameOf = (id) => heroMap.get(Number(id))?.name || `英雄${id}`

  function collectHits(attackers, defenders) {
    const defSet = new Set(defenders.map(Number))
    const hits = []
    for (const atkId of attackers.map(Number)) {
      const list = byIndex.get(atkId)
      if (!list) continue
      for (const rule of list) {
        const matched = [...defSet].filter((d) => rule.againstSet.has(d))
        if (!matched.length) continue
        // 同一克制者命中多名对手时合并为一条清晰记录，并对额外目标按 0.45 递增（避免刷爆分数）
        const base = TIER_WEIGHT[rule.tier] || 3
        const weight = Number((base + (matched.length - 1) * base * 0.45).toFixed(1))
        hits.push({
          byId: atkId,
          by: nameOf(atkId),
          againstIds: matched,
          against: matched.map(nameOf),
          tier: rule.tier,
          tag: rule.tag,
          reason: rule.reason,
          weight,
        })
      }
    }
    hits.sort((a, b) => b.weight - a.weight)
    const rawScore = hits.reduce((sum, item) => sum + item.weight, 0)
    return {
      hits,
      score: Number(Math.min(MAX_SIDE_SCORE, rawScore).toFixed(1)),
    }
  }

  function analyze(bluePicks, redPicks) {
    const blue = collectHits(bluePicks, redPicks)
    const red = collectHits(redPicks, bluePicks)
    const diff = Number((blue.score - red.score).toFixed(1))
    return {
      blueHits: blue.hits,
      redHits: red.hits,
      blueScore: blue.score,
      redScore: red.score,
      diff,
    }
  }

  return { analyze }
}

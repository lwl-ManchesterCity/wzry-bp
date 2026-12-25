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
    const rawHits = []
    for (const atkId of [...attackers.map(Number)].sort((a, b) => a - b)) {
      const list = byIndex.get(atkId)
      if (!list) continue
      for (const rule of list) {
        const matched = [...defSet].filter((d) => rule.againstSet.has(d)).sort((a, b) => a - b)
        if (!matched.length) continue
        const base = TIER_WEIGHT[rule.tier] || 3
        const rawWeight = Number((base + (matched.length - 1) * base * 0.45).toFixed(1))
        rawHits.push({
          byId: atkId,
          by: nameOf(atkId),
          againstIds: matched,
          against: matched.map(nameOf),
          tier: rule.tier,
          tag: rule.tag,
          reason: rule.reason,
          rawWeight,
        })
      }
    }
    rawHits.sort((a, b) => b.rawWeight - a.rawWeight || a.byId - b.byId || a.tag.localeCompare(b.tag))

    // 同目标多点克制边际递减：例如东皇+张良同时压制相同 4 名高机动目标时，
    // 第二个压制者对已被覆盖的目标按 0.45 折算，避免重复拿满双倍分数
    const coveredTargets = new Map()
    const hits = rawHits.map((h) => {
      const base = TIER_WEIGHT[h.tier] || 3
      let eff = 0
      h.againstIds.forEach((tid, idx) => {
        const prev = coveredTargets.get(tid) || 0
        const slotWeight = idx === 0 ? base : base * 0.45
        const overlapDiscount = prev === 0 ? 1 : Math.pow(0.45, prev)
        eff += slotWeight * overlapDiscount
        coveredTargets.set(tid, prev + 1)
      })
      return {
        byId: h.byId,
        by: h.by,
        againstIds: h.againstIds,
        against: h.against,
        tier: h.tier,
        tag: h.tag,
        reason: h.reason,
        weight: Number(eff.toFixed(1)),
      }
    })
    hits.sort((a, b) => b.weight - a.weight || a.byId - b.byId || a.tag.localeCompare(b.tag))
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

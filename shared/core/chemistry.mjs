/**
 * 阵容化学反应引擎（Chemistry Engine）
 *
 * 从全量 133 名英雄的基础与宏观特征自动推导三类 KPL 核心化学反应（零手工维护）：
 * 1. 经济分配与抢钱冲突（Economy Allocation）：
 *    识别队内高吃钱核心数量与资源互补度（双核 + 蓝领/工具人 = 顺畅；>=3 个后期吃钱大核 = 发育冲突）。
 * 2. 手长差与风筝压制（Reach / Kite Disparity）：
 *    对比双方平均射程与远程消耗/突进强开能力，既有极端短手被风筝告警，也提供连续的手长拉扯梯度。
 * 3. 跨队风格相克（Cross-Team Style Interaction）：
 *    连续量化 4 组经典对抗关系（冲阵切入 vs 脆皮无保、坦度续航 vs 打坦破防、消耗推进 vs 清线反制、
 *    前期节奏 vs 后期发育窗口），确保不同风格对手能产生真实的差异化克制。
 */

const clamp = (v, min, max) => Math.max(min, Math.min(max, v))
/** KPL 赛场具备合法中路摇摆能力的游走英雄（大乔 191 / 孙膑 118 / 少司缘 577） */
const FLEX_MID_ROAM_IDS = new Set([191, 118, 577])

function traitsOf(synergy, id) {
  const raw = synergy?.traits?.[String(id)]
  if (!Array.isArray(raw) || raw.length !== 10) return null
  return {
    front: raw[0], engage: raw[1], peel: raw[2], poke: raw[3], burst: raw[4],
    sustain: raw[5], mobility: raw[6], control: raw[7], phase: raw[8], damage: raw[9],
  }
}

function macroOf(macro, id) {
  const raw = macro?.traits?.[String(id)]
  if (!Array.isArray(raw) || raw.length !== 7) return null
  return {
    dps: raw[0], aoe: raw[1], waveclear: raw[2], siege: raw[3],
    flank: raw[4], lanePressure: raw[5], controlResist: raw[6],
  }
}

/** 自动推导单个英雄的吃钱系数（1 = 工具人/蓝领, 2 = 半核, 3 = 高吃钱大核） */
export function inferGoldNeed(hero, t, m) {
  if (!hero || !t || !m) return 2
  const primaryLane = Number(hero.laneIds?.[0])
  if (primaryLane === 5) return 1
  if (primaryLane === 4 && (m.dps >= 2 || t.phase === 'late')) return 3
  if (t.phase === 'late' && (m.dps >= 2 || t.burst >= 2 || t.poke >= 3)) return 3
  if (m.dps >= 3 && t.front <= 1) return 3
  if (primaryLane === 2 && m.dps >= 2 && t.burst >= 2 && t.front <= 1) return 3
  if (m.dps >= 2 && t.burst >= 3) return 3
  if (t.damage === 'true' && m.dps >= 2) return 3
  if (t.front >= 3 && m.dps <= 1) return 1
  if (primaryLane === 3 && t.control >= 3 && m.dps <= 1 && t.phase !== 'late') return 1
  return 2
}

/** 自动推导单个英雄的手长档位（1 = 近战, 2 = 中程, 3 = 长手） */
export function inferReach(hero, t, m) {
  if (!hero || !t || !m) return 2
  if (hero.classId === 5) return 3
  if (t.poke >= 3 || (hero.classId === 2 && m.siege >= 2)) return 3
  if (hero.classId === 2 || t.poke >= 2) return 2
  return 1
}

function profileSide(picks, heroMap, synergy, macro, assignedLanes = null) {
  const members = picks.map((id) => {
    const hero = heroMap.get(Number(id))
    const t = traitsOf(synergy, id)
    const m = macroOf(macro, id)
    const goldNeed = inferGoldNeed(hero, t, m)
    const reach = inferReach(hero, t, m)
    return { id: Number(id), name: hero?.name || `英雄${id}`, hero, t, m, goldNeed, reach }
  })

  const n = Math.max(1, members.length)
  const highGold = members.filter((x) => x.goldNeed === 3)
  const lateHighGold = highGold.filter((x) => x.t?.phase === 'late')
  const lowGold = members.filter((x) => x.goldNeed === 1)
  const longRange = members.filter((x) => x.reach === 3)
  const melee = members.filter((x) => x.reach === 1)
  const avgReach = members.reduce((s, x) => s + x.reach, 0) / n

  const frontSum = members.reduce((s, x) => s + (x.t?.front ?? 0), 0)
  const engageSum = members.reduce((s, x) => s + (x.t?.engage ?? 0), 0)
  const hardEngage = members.filter((x) => (x.t?.engage ?? 0) >= 3).length
  const peelSum = members.reduce((s, x) => s + (x.t?.peel ?? 0), 0)
  const pokeSum = members.reduce((s, x) => s + (x.t?.poke ?? 0), 0)
  const burstSum = members.reduce((s, x) => s + (x.t?.burst ?? 0), 0)
  const sustainSum = members.reduce((s, x) => s + (x.t?.sustain ?? 0), 0)
  const mobAvg = members.reduce((s, x) => s + (x.t?.mobility ?? 0), 0) / n
  const dpsSum = members.reduce((s, x) => s + (x.m?.dps ?? 0), 0)
  const waveclearSum = members.reduce((s, x) => s + (x.m?.waveclear ?? 0), 0)
  const siegeSum = members.reduce((s, x) => s + (x.m?.siege ?? 0), 0)
  const flankSum = members.reduce((s, x) => s + (x.m?.flank ?? 0), 0)
  const lanePressureSum = members.reduce((s, x) => s + (x.m?.lanePressure ?? 0), 0)
  const trueMixedCount = members.filter((x) => x.t?.damage === 'true' || x.t?.damage === 'mixed').length
  const earlyCount = members.filter((x) => x.t?.phase === 'early').length
  const lateCount = members.filter((x) => x.t?.phase === 'late').length
  const fragileCount = members.filter((x) => (x.t?.front ?? 0) === 0 && (x.t?.mobility ?? 0) <= 1).length

  // 经济分配评估（增加轻微连续梯度，避免大量对局完全归零）
  let economyScore = 0
  let economyStatus = 'balanced'
  let economyNote = ''
  if (highGold.length >= 4 || lateHighGold.length >= 3) {
    economyScore = -5.0 - Math.max(0, highGold.length - 4) * 1.2
    economyStatus = 'conflict'
    economyNote = `队内高吃钱核心过多（${highGold.map((x) => x.name).join('、')}），野区与兵线资源冲突，前中期发育易断档`
  } else if (highGold.length === 3 && lowGold.length === 0) {
    economyScore = -2.5
    economyStatus = 'tight'
    economyNote = `三核同场且缺少低经济工具人/蓝领（${highGold.map((x) => x.name).join('、')}），中期资源分配偏紧`
  } else if (highGold.length >= 1 && highGold.length <= 2 && lowGold.length >= 2) {
    economyScore = 2.0 + (highGold.length === 2 && lowGold.length === 2 ? 0.5 : 0)
    economyStatus = 'smooth'
    economyNote = `经济结构合理（${lowGold.map((x) => x.name).join('、')}让经济，核心发育顺畅）`
  } else if (highGold.length === 0) {
    economyScore = -1.5
    economyStatus = 'tight'
    economyNote = '队内缺少明确高吃钱大核，中后期团队上限与拆塔终结力偏弱'
  } else {
    // 均衡档内保留细微资源匹配分（避免全 0 碰撞）
    economyScore = Number(((lowGold.length - Math.max(0, highGold.length - 2)) * 0.4).toFixed(1))
  }

  // 非体系双游走重叠检测（防止东皇+张飞、东皇+牛魔等双纯辅靠高坦度/保人白嫖高分）
  // 合法大乔/孙膑/少司缘中路摇摆：若已知实际分路，必须由摇摆辅实际落位中路（lane 3）才触发豁免
  const primaryRoams = members.filter((x) => Number(x.hero?.laneIds?.[0]) === 5)
  const hasPrimaryMid = members.some((x) => Number(x.hero?.laneIds?.[0]) === 3)
  const midHeroId = assignedLanes ? Number(assignedLanes[3]) : null
  const isLegalFlexMid = midHeroId
    ? FLEX_MID_ROAM_IDS.has(midHeroId)
    : (!hasPrimaryMid && primaryRoams.some((x) => FLEX_MID_ROAM_IDS.has(x.id)))
  let roamPenalty = 0
  let roamWarning = ''
  if (primaryRoams.length >= 2) {
    const roamNames = primaryRoams.map((x) => x.name).join('、')
    if (primaryRoams.length === 2 && isLegalFlexMid) {
      roamPenalty = -1.2
      roamWarning = `双辅摇摆体系（${roamNames}）较吃运营配合，前中期边野伤害厚度略紧`
    } else if (primaryRoams.length >= 3) {
      roamPenalty = -4.8 - (primaryRoams.length - 2) * 3.0
      roamWarning = `${primaryRoams.length}游走严重重叠（${roamNames}），边中线权与团队输出严重匮乏`
    } else {
      roamPenalty = -4.8
      roamWarning = `非体系双游走重叠（${roamNames}），边/中路对线清线与中后期输出厚度不足`
    }
    economyScore = Number((economyScore + roamPenalty).toFixed(1))
    if (roamPenalty <= -3) {
      economyStatus = primaryRoams.length >= 3 ? 'conflict' : 'tight'
      // 3 游走或重罚双游走不再拼接「经济结构合理」，避免文案自相矛盾
      economyNote = roamWarning
    }
  }

  return {
    members,
    highGoldCount: highGold.length,
    lowGoldCount: lowGold.length,
    primaryRoamCount: primaryRoams.length,
    roamPenalty,
    roamWarning,
    longRangeCount: longRange.length,
    meleeCount: melee.length,
    avgReach,
    frontSum,
    engageSum,
    hardEngage,
    peelSum,
    pokeSum,
    burstSum,
    sustainSum,
    mobAvg,
    dpsSum,
    waveclearSum,
    siegeSum,
    flankSum,
    lanePressureSum,
    trueMixedCount,
    earlyCount,
    lateCount,
    fragileCount,
    economyScore,
    economyStatus,
    economyNote,
  }
}

/** 计算单侧对另一侧的 4 维跨队风格克制压制力（反对称设计：score(A,B) - score(B,A)） */
function directionalStylePressure(atk, def) {
  // 1. 强开冲阵 vs 脆弱后排（对方脆皮多且保人/前排不足时，我方突进冲阵收益大）
  const divePower = atk.engageSum * 0.35 + atk.flankSum * 0.4 + atk.burstSum * 0.25
  const backlineExposure = Math.max(0, def.fragileCount * 1.9 + 2.0 - def.peelSum * 0.55 - def.frontSum * 0.14)
  const diveScore = (divePower * backlineExposure) / 14

  // 2. 厚重前排续航 vs 缺乏打坦/真伤输出（对方缺持续输出与真伤时，我方坦度续航滚雪球）
  const tankPower = atk.frontSum * 0.55 + atk.sustainSum * 0.5
  const shredLack = Math.max(0, 7.5 - def.dpsSum * 0.65 - def.trueMixedCount * 1.9)
  const tankScore = (tankPower * shredLack) / 16

  // 3. 远程消耗推塔 vs 缺乏清线与强开反打（对方清线慢或开不起来时，磨塔体系难以反制）
  const siegePower = atk.pokeSum * 0.45 + atk.siegeSum * 0.55
  const siegeVuln = Math.max(0, 10.5 - def.waveclearSum * 0.55 - def.engageSum * 0.35 - def.sustainSum * 0.3)
  const siegeScore = (siegePower * siegeVuln) / 16

  // 4. 前期节奏提速 vs 后期多核发育期脆弱（对方后期多核且前期线权/清线弱时易被滚雪球）
  const tempoPower = atk.earlyCount * 1.6 + atk.lanePressureSum * 0.32
  const scaleVuln = Math.max(0, def.lateCount * 1.7 + 1.5 - def.earlyCount * 0.9 - def.waveclearSum * 0.22)
  const tempoScore = (tempoPower * scaleVuln) / 14

  return { diveScore, tankScore, siegeScore, tempoScore }
}

export function createChemistryEngine({ heroMap, synergy, macro }) {
  function analyze(bluePicks, redPicks, opts = {}) {
    const blue = profileSide(bluePicks, heroMap, synergy, macro, opts?.blueLanes || null)
    const red = profileSide(redPicks, heroMap, synergy, macro, opts?.redLanes || null)

    // 1. 手长差与风筝压制（强告警 + 连续射程拉扯梯度）
    let kiteEdge = 0
    let kiteNote = ''
    let kiteWinner = null

    const checkHardKite = (kiter, prey) => {
      if (kiter.longRangeCount >= 2 && kiter.pokeSum >= 5 && prey.meleeCount >= 4) {
        const divePower = prey.hardEngage * 2 + (prey.flankSum >= 7 ? 2 : 0)
        if (divePower <= 3) return 4.5
        if (divePower <= 5) return 2.5
      }
      return 0
    }

    const blueHardKite = checkHardKite(blue, red)
    const redHardKite = checkHardKite(red, blue)

    if (blueHardKite > redHardKite) {
      kiteEdge = blueHardKite
      kiteWinner = 'blue'
      kiteNote = `手长差明显（${blue.longRangeCount} 长手 vs ${red.meleeCount} 近战），正面拉扯与消耗容易把对手短手阵容风筝致残`
    } else if (redHardKite > blueHardKite) {
      kiteEdge = -redHardKite
      kiteWinner = 'red'
      kiteNote = `手长差明显（${red.longRangeCount} 长手 vs ${blue.meleeCount} 近战），短手阵容正面摸不到人容易被持续风筝消耗`
    } else {
      // 连续射程拉扯微差：先算综合射程消耗差，按正负严格对称选取被压制方突进抵消，确保蓝红互换 100% 反对称
      const reachGap = blue.avgReach - red.avgReach
      const pokeGap = (blue.pokeSum - red.pokeSum) / 10
      const rawBase = reachGap * 2.1 + pokeGap * 1.4
      const blueDive = blue.hardEngage * 0.35 + blue.flankSum * 0.08
      const redDive = red.hardEngage * 0.35 + red.flankSum * 0.08
      const shorterDive = rawBase > 0 ? redDive : rawBase < 0 ? blueDive : (blueDive + redDive) / 2
      const rawKite = rawBase * clamp(1.15 - shorterDive * 0.25, 0.35, 1.15)
      kiteEdge = Number(clamp(rawKite, -2.4, 2.4).toFixed(2))
      if (Math.abs(kiteEdge) >= 1.7) {
        kiteWinner = kiteEdge > 0 ? 'blue' : 'red'
        kiteNote = kiteEdge > 0
          ? `远程射程与消耗占优（均手长 ${blue.avgReach.toFixed(1)} vs ${red.avgReach.toFixed(1)}），正面拉扯期更容易先手磨血`
          : `远程射程与消耗占优（均手长 ${red.avgReach.toFixed(1)} vs ${blue.avgReach.toFixed(1)}），正面拉扯期更容易先手磨血`
      }
    }

    // 2. 跨队风格相克（4 维反对称交叉压制）
    const bOnR = directionalStylePressure(blue, red)
    const rOnB = directionalStylePressure(red, blue)
    const diveDiff = Number((bOnR.diveScore - rOnB.diveScore).toFixed(2))
    const tankDiff = Number((bOnR.tankScore - rOnB.tankScore).toFixed(2))
    const siegeDiff = Number((bOnR.siegeScore - rOnB.siegeScore).toFixed(2))
    const tempoDiff = Number((bOnR.tempoScore - rOnB.tempoScore).toFixed(2))
    const styleDiff = Number(clamp(diveDiff + tankDiff + siegeDiff + tempoDiff, -6.5, 6.5).toFixed(2))

    // 所有风格相克描述统一站在占优方（winner）视角，确保卡片标题「XX风格相克占优」与正文视角一致
    const styleNotes = []
    const candidates = [
      {
        diff: diveDiff,
        text: '强开冲阵切入能力压制对手偏脆后排，团战先手开团收益显著',
      },
      {
        diff: tankDiff,
        text: '前排坦度与回复形成结构优势，对手持续输出/破坦手段偏缺，拉长团战有利',
      },
      {
        diff: siegeDiff,
        text: '远程消耗与推进压制力强，对手清线与反开手段不足以化解兵线磨塔',
      },
      {
        diff: tempoDiff,
        text: '前期节奏与线权强势，可趁对手后期核心尚未成型前抢占野区与中立资源',
      },
    ].sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff))

    for (const item of candidates) {
      if (Math.abs(item.diff) >= 1.3 && styleNotes.length < 2) {
        styleNotes.push({
          winner: item.diff > 0 ? 'blue' : 'red',
          edge: Number(Math.abs(item.diff).toFixed(1)),
          detail: item.text,
        })
      }
    }

    const economyDiff = Number((blue.economyScore - red.economyScore).toFixed(1))
    const totalDiff = Number((economyDiff + kiteEdge + styleDiff).toFixed(2))

    return {
      blue,
      red,
      economyDiff,
      kiteEdge,
      kiteWinner,
      kiteNote,
      styleDiff,
      styleBreakdown: { diveDiff, tankDiff, siegeDiff, tempoDiff },
      styleNotes,
      totalDiff,
    }
  }

  return { analyze }
}

/**
 * 阵容化学反应引擎（Chemistry Engine）
 *
 * 从全量 133 名英雄的基础与宏观特征自动推导两类 KPL 核心化学反应（零手工维护）：
 * 1. 经济分配与抢钱冲突（Economy Allocation）：
 *    识别队内高吃钱核心数量与资源互补度（双核 + 蓝领/工具人 = 顺畅；>=3 个后期吃钱大核 = 发育冲突）。
 * 2. 手长差与风筝压制（Reach / Kite Disparity）：
 *    对比双方远程消耗/射手与纯近战比例，识别「全短手摸不到人被长手拉扯风筝」的结构劣势。
 */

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
  // 纯游走辅助默认低经济需求
  if (primaryLane === 5) return 1
  // 发育路大核 / 后期法核 / 野核 / 高爆发持续输出大核 极度吃经济
  if (primaryLane === 4 && (m.dps >= 2 || t.phase === 'late')) return 3
  if (t.phase === 'late' && (m.dps >= 2 || t.burst >= 2 || t.poke >= 3)) return 3
  if (m.dps >= 3 && t.front <= 1) return 3
  if (primaryLane === 2 && m.dps >= 2 && t.burst >= 2 && t.front <= 1) return 3
  if (m.dps >= 2 && t.burst >= 3) return 3
  // 蓝领坦野/纯坦边/工具人中单低经济即可发挥作用
  if (t.front >= 3 && m.dps <= 1) return 1
  if (primaryLane === 3 && t.control >= 3 && m.dps <= 1 && t.phase !== 'late') return 1
  return 2
}

/** 自动推导单个英雄的手长档位（1 = 近战, 2 = 中程, 3 = 长手） */
export function inferReach(hero, t, m) {
  if (!hero || !t || !m) return 2
  // 射手(5) 或高远程消耗/推进法师(2) 为长手
  if (hero.classId === 5) return 3
  if (t.poke >= 3 || (hero.classId === 2 && m.siege >= 2)) return 3
  if (hero.classId === 2 || t.poke >= 2) return 2
  return 1
}

function profileSide(picks, heroMap, synergy, macro) {
  const members = picks.map((id) => {
    const hero = heroMap.get(Number(id))
    const t = traitsOf(synergy, id)
    const m = macroOf(macro, id)
    const goldNeed = inferGoldNeed(hero, t, m)
    const reach = inferReach(hero, t, m)
    return { id: Number(id), name: hero?.name || `英雄${id}`, t, m, goldNeed, reach }
  })

  const highGold = members.filter((x) => x.goldNeed === 3)
  const lateHighGold = highGold.filter((x) => x.t?.phase === 'late')
  const lowGold = members.filter((x) => x.goldNeed === 1)
  const longRange = members.filter((x) => x.reach === 3)
  const melee = members.filter((x) => x.reach === 1)
  const hardEngage = members.filter((x) => (x.t?.engage ?? 0) >= 3).length
  const flankSum = members.reduce((s, x) => s + (x.m?.flank ?? 0), 0)
  const pokeSum = members.reduce((s, x) => s + (x.t?.poke ?? 0), 0)
  const mobAvg = members.length
    ? members.reduce((s, x) => s + (x.t?.mobility ?? 0), 0) / members.length
    : 0

  // 经济分配评估
  let economyScore = 0
  let economyStatus = 'balanced'
  let economyNote = ''
  if (highGold.length >= 4 || lateHighGold.length >= 3) {
    economyScore = -5.0
    economyStatus = 'conflict'
    economyNote = `队内高吃钱核心过多（${highGold.map((x) => x.name).join('、')}），野区与兵线资源冲突，前中期发育易断档`
  } else if (highGold.length === 3 && lowGold.length === 0) {
    economyScore = -2.5
    economyStatus = 'tight'
    economyNote = `三核同场且缺少低经济工具人/蓝领（${highGold.map((x) => x.name).join('、')}），中期资源分配偏紧`
  } else if (highGold.length >= 1 && highGold.length <= 2 && lowGold.length >= 2) {
    economyScore = 2.0
    economyStatus = 'smooth'
    economyNote = `经济结构合理（${lowGold.map((x) => x.name).join('、')}让经济，核心发育顺畅）`
  }

  return {
    members,
    highGoldCount: highGold.length,
    lowGoldCount: lowGold.length,
    longRangeCount: longRange.length,
    meleeCount: melee.length,
    hardEngage,
    flankSum,
    pokeSum,
    mobAvg,
    economyScore,
    economyStatus,
    economyNote,
  }
}

export function createChemistryEngine({ heroMap, synergy, macro }) {
  function analyze(bluePicks, redPicks) {
    const blue = profileSide(bluePicks, heroMap, synergy, macro)
    const red = profileSide(redPicks, heroMap, synergy, macro)

    // 手长差与风筝压制：一方 >=2 长手且远程消耗/拉扯足够，另一方 >=4 近战且强开/绕后不足
    let kiteEdge = 0 // 正数=蓝方风筝红方，负数=红方风筝蓝方
    let kiteNote = ''
    let kiteWinner = null

    const checkKite = (kiter, prey) => {
      if (kiter.longRangeCount >= 2 && kiter.pokeSum >= 5 && prey.meleeCount >= 4) {
        const divePower = prey.hardEngage * 2 + (prey.flankSum >= 7 ? 2 : 0)
        if (divePower <= 3) return 4.5
        if (divePower <= 5) return 2.5
      }
      return 0
    }

    const blueKites = checkKite(blue, red)
    const redKites = checkKite(red, blue)
    if (blueKites > redKites) {
      kiteEdge = blueKites
      kiteWinner = 'blue'
      kiteNote = `手长差明显（${blue.longRangeCount} 长手 vs ${red.meleeCount} 近战），正面拉扯与消耗容易把对手短手阵容风筝致残`
    } else if (redKites > blueKites) {
      kiteEdge = -redKites
      kiteWinner = 'red'
      kiteNote = `手长差明显（${red.longRangeCount} 长手 vs ${blue.meleeCount} 近战），短手阵容正面摸不到人容易被持续风筝消耗`
    }

    const economyDiff = Number((blue.economyScore - red.economyScore).toFixed(1))
    const totalDiff = Number((economyDiff + kiteEdge).toFixed(1))

    return {
      blue,
      red,
      economyDiff,
      kiteEdge,
      kiteWinner,
      kiteNote,
      totalDiff,
    }
  }

  return { analyze }
}

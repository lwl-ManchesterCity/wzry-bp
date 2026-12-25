/**
 * Gemini 战术主教练（KPL 2026 全局 BP 博弈引擎 · v7.0 对齐版）
 *
 * 【核心 BP 执教哲学】
 * 1. 版本梯度为锚 + 结构闭环优先：单卡强度以 context.metaTiers 为核心基准（KPL 数据仅做大样本
 *    胜率轻量微调，避免旧赛场场次偏差低估新版本 T0/T0.5）；严格保证五路无撞路（精确二分图回溯
 *    分配并尊重同组英雄 pickGroup 互斥），规避非体系双游走重叠，守住前排承伤（front >= 6）、
 *    稳定开团（engage >= 3）、脆皮保排（peel >= 2）、混伤结构、控制链与清线推塔底线。
 * 2. 经济与手长化学反应：按吃钱权重区分大核 / 半核 / 工具人蓝领，杜绝四核抢经济与零核缺伤害；
 *    避免全短手近战被风筝，并根据对手手长与突进特征动态补齐反手保排或强开切入。
 * 3. 前瞻推演而非短视贪心：选人阶段对候选进行 5 人完备阵容前瞻推演（Completion Rollout），
 *    推演过程严格遵守 pickGroup 互斥与双游走约束，提前规避前期贪单卡导致后两手阵容断层的死局；
 *    先手偏爱摇摆与低克制风险，后手果断亮出高爆发/机制克制绝活。
 * 4. 分段手术刀禁人：一阶段红方重点封锁版本 T0 先手王牌、蓝方保留博弈交换空间；
 *    二阶段精确计算对手所有合法空缺分路，实施“卡池断层打击 + 拆强协同 + 护我方已选核心”三重封锁，
 *    自动过滤对手已选 pickGroup 同组其他形态与全局已用英雄，绝不浪费 Ban 位，并避免误伤己方空位。
 * 5. 全局 BP 资源调度与巅峰对决：BO3/BO5/BO7 前期合理分配稀缺 T0/T0.5 王牌（保证当场战力的同时
 *    为决胜局留牌）；BO7 巅峰对决（盲选无 Ban）启用确定性束搜索（Beam Search），在满足五路完备、
 *    pickGroup 互斥与无非体系双游走前提下，直接构建多强协同、高容错抗控的终极冠军体系。
 */

const LANES = [1, 2, 3, 4, 5]
const LANE_NAMES = {
  1: '对抗路',
  2: '打野',
  3: '中路',
  4: '发育路',
  5: '游走',
}

/** 允许在已有正经中单前提下构成体系双游走的中辅摇摆位：大乔 191 / 孙膑 118 / 少司缘 577 */
const MID_FLEX_SUPPORT_IDS = new Set([191, 118, 577])

const TIER_RANK = {
  T0: 5,
  'T0.5': 4,
  T1: 3,
  T2: 2,
  T3: 1,
  T4: 0,
}

const DEFAULT_TIER_SCORES = {
  T0: 90,
  'T0.5': 82,
  T1: 72,
  T2: 58,
  T3: 45,
  T4: 34,
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v
}

function round1(v) {
  return Math.round(v * 10) / 10
}

/** 确定性 FNV-1a 哈希，输出 [0, 1)，杜绝 Math.random */
function detHash01(str) {
  let h = 2166136261 >>> 0
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  return (h >>> 0) / 4294967296
}

function getById(obj, id) {
  if (!obj) return undefined
  const s = String(id)
  if (Object.prototype.hasOwnProperty.call(obj, s)) return obj[s]
  return obj[id]
}

/** 初始化阶段一次性构建只读索引与英雄战术画像 */
function buildIndex(context) {
  const heroes = Array.isArray(context?.heroes) ? context.heroes : []
  const heroMap = new Map()
  if (context?.heroMap instanceof Map) {
    for (const [k, v] of context.heroMap.entries()) {
      heroMap.set(Number(k), v)
    }
  }
  for (const h of heroes) {
    if (h && typeof h.id === 'number') {
      heroMap.set(h.id, h)
    }
  }

  const synergyTraits = context?.synergy?.traits || {}
  const combos = Array.isArray(context?.synergy?.combos) ? context.synergy.combos : []
  const macroTraits = context?.macro?.traits || {}
  const kplHeroes = context?.kplStats?.heroes || {}
  const tierScores = { ...DEFAULT_TIER_SCORES, ...(context?.metaTiers?.tierScores || {}) }
  const metaHeroes = context?.metaTiers?.heroes || {}
  const counterRules = Array.isArray(context?.counters?.rules) ? context.counters.rules : []

  const profiles = new Map()
  const laneHeroLists = new Map(LANES.map((l) => [l, []]))

  for (const h of heroMap.values()) {
    const id = h.id
    const laneIds = Array.isArray(h.laneIds) && h.laneIds.length > 0 ? h.laneIds.slice() : [1]
    const primaryLane = laneIds[0]
    const classId = Number(h.classId) || 1

    const st = getById(synergyTraits, id) || [1, 1, 1, 1, 1, 1, 1, 1, 'mid', 'phys']
    const front = Number(st[0]) || 0
    const engage = Number(st[1]) || 0
    const peel = Number(st[2]) || 0
    const poke = Number(st[3]) || 0
    const burst = Number(st[4]) || 0
    const sustain = Number(st[5]) || 0
    const mobility = Number(st[6]) || 0
    const control = Number(st[7]) || 0
    const phase = st[8] === 'early' || st[8] === 'late' ? st[8] : 'mid'
    const damage =
      st[9] === 'magic' || st[9] === 'true' || st[9] === 'mixed' ? st[9] : 'phys'

    const mt = getById(macroTraits, id) || [1, 1, 1, 1, 1, 1, 1]
    const dps = Number(mt[0]) || 0
    const aoe = Number(mt[1]) || 0
    const waveclear = Number(mt[2]) || 0
    const siege = Number(mt[3]) || 0
    const flank = Number(mt[4]) || 0
    const lanePressure = Number(mt[5]) || 0
    const controlResist = Number(mt[6]) || 0

    const metaInfo = getById(metaHeroes, id)
    const tier = metaInfo?.tier || 'T2'
    const tierRank = TIER_RANK[tier] ?? 2
    const tierScore = Number(tierScores[tier] ?? DEFAULT_TIER_SCORES[tier] ?? 58)

    const kplInfo = getById(kplHeroes, id)
    const kplGames = Number(kplInfo?.games) || 0
    let kplWinRate = null
    if (kplGames > 0 && kplInfo?.winRate != null && !Number.isNaN(Number(kplInfo.winRate))) {
      const rawWr = Number(kplInfo.winRate)
      kplWinRate = rawWr > 1 ? rawWr / 100 : rawWr
    }

    // v7.0 强度基准：以 context.metaTiers 为核心，去掉 KPL 登场场次热度重加权；
    // 仅对大样本（games >= 8）KPL 胜率做轻量经验贝叶斯微调（严格限制在 ±2.5 分内）
    let kplBonus = 0
    if (kplGames >= 8 && kplWinRate !== null) {
      const smoothedWr = (kplGames * kplWinRate + 15 * 0.5) / (kplGames + 15)
      kplBonus = clamp((smoothedWr - 0.5) * 16, -2.5, 2.5)
    }

    const traitBudget =
      (front + engage + peel + poke + burst + sustain + mobility + control) * 0.08 +
      (dps + aoe + waveclear + siege + flank + lanePressure + controlResist) * 0.08
    const basePower = tierScore + kplBonus + traitBudget

    const pickGroup =
      typeof h.pickGroup === 'string' && h.pickGroup.trim() ? h.pickGroup.trim() : null

    // 经济定位分类：utility（蓝领/工具人） / semi（半核） / carry（高吃钱大核）
    let econRole = 'semi'
    if (
      classId === 6 ||
      primaryLane === 5 ||
      classId === 3 ||
      (primaryLane === 3 && control + peel + engage >= 5 && dps <= 1 && burst <= 2) ||
      (front >= 2 && dps <= 1 && burst <= 1 && flank <= 1)
    ) {
      econRole = 'utility'
    } else if (
      classId === 5 ||
      primaryLane === 4 ||
      classId === 4 ||
      (primaryLane === 2 && classId !== 3 && (burst >= 2 || dps >= 2 || flank >= 2)) ||
      (classId === 2 && front === 0 && (dps >= 2 || burst >= 3 || poke >= 3)) ||
      (classId === 1 && front <= 1 && (dps >= 2 || flank >= 2))
    ) {
      econRole = 'carry'
    }
    const econWeight = econRole === 'carry' ? 2 : econRole === 'semi' ? 1 : 0

    // 手长与脆皮识别
    const isRanged = classId === 5 || classId === 2 || poke >= 2 || siege >= 2
    const isShortMelee = !isRanged && mobility <= 1 && engage <= 1 && flank <= 1
    const isSquishyCarry =
      front === 0 &&
      (classId === 5 ||
        (classId === 2 && mobility <= 1 && sustain <= 1) ||
        (dps >= 2 && mobility <= 1 && sustain <= 1))

    const profile = {
      id,
      name: h.name || `英雄${id}`,
      classId,
      laneIds,
      laneSet: new Set(laneIds),
      primaryLane,
      flexCount: laneIds.length,
      pickGroup,
      front,
      engage,
      peel,
      poke,
      burst,
      sustain,
      mobility,
      control,
      phase,
      damage,
      dps,
      aoe,
      waveclear,
      siege,
      flank,
      lanePressure,
      controlResist,
      tier,
      tierRank,
      tierScore,
      kplGames,
      kplWinRate,
      basePower,
      econRole,
      econWeight,
      isRanged,
      isShortMelee,
      isSquishyCarry,
      combos: [],
      countersGiven: [],
      counteredBy: [],
    }

    profiles.set(id, profile)
    for (const lane of laneIds) {
      if (laneHeroLists.has(lane)) {
        laneHeroLists.get(lane).push(id)
      }
    }
  }

  // 建立协同索引
  for (const combo of combos) {
    if (!combo || !Array.isArray(combo.ids) || combo.ids.length < 2) continue
    const uniqIds = Array.from(new Set(combo.ids))
    const entry = {
      ids: uniqIds,
      idSet: new Set(uniqIds),
      name: combo.name || '强力联动',
      tier: combo.tier === 'strong' ? 'strong' : 'conditional',
      mechanism: combo.mechanism || '',
    }
    for (const hid of uniqIds) {
      const p = profiles.get(hid)
      if (p) p.combos.push(entry)
    }
  }

  // 建立克制索引（兼容 { by: heroId | heroId[], against: heroId[] } 与 { counters, targets } 两种结构）
  for (const rule of counterRules) {
    if (!rule) continue
    const rawCounters = Array.isArray(rule.counters)
      ? rule.counters
      : rule.by != null
        ? Array.isArray(rule.by)
          ? rule.by
          : [rule.by]
        : []
    const rawTargets = Array.isArray(rule.targets)
      ? rule.targets
      : rule.against != null
        ? Array.isArray(rule.against)
          ? rule.against
          : [rule.against]
        : []

    const counters = rawCounters.map(Number).filter((n) => !Number.isNaN(n))
    const targets = rawTargets.map(Number).filter((n) => !Number.isNaN(n))
    if (counters.length === 0 || targets.length === 0) continue

    const entry = {
      id: rule.id || '',
      tag: rule.tag || rule.reason || '机制克制',
      tier: rule.tier === 'hard' ? 'hard' : 'soft',
      counters,
      targets,
      counterSet: new Set(counters),
      targetSet: new Set(targets),
      reason: rule.reason || rule.tag || '机制克制',
    }
    for (const cid of counters) {
      const p = profiles.get(cid)
      if (p) p.countersGiven.push(entry)
    }
    for (const tid of targets) {
      const p = profiles.get(tid)
      if (p) p.counteredBy.push(entry)
    }
  }

  // 按单卡强度排序各分路英雄池
  for (const lane of LANES) {
    laneHeroLists.get(lane).sort((a, b) => {
      const pa = profiles.get(a)
      const pb = profiles.get(b)
      return (pb?.basePower || 0) - (pa?.basePower || 0)
    })
  }

  return { profiles, laneHeroLists, combos, counterRules }
}

/**
 * 精确回溯计算 k <= 5 名英雄的最优五路分配
 * 优先零撞路，其次尽量走主路；同时记录所有最优解下各分路“仍为空缺”的概率权重
 */
function solveLaneAssignment(heroIds, profiles) {
  const n = heroIds.length
  if (n === 0) {
    const openWeights = new Map(LANES.map((l) => [l, 1]))
    return {
      collisions: 0,
      flexUsed: 0,
      assignment: new Map(),
      heroToLane: new Map(),
      openLanes: LANES.slice(),
      openWeights,
    }
  }

  // 排序：分路选择越少的英雄越先分配，极速剪枝
  const ordered = heroIds
    .map((id) => ({ id, p: profiles.get(id) }))
    .sort((a, b) => (a.p?.flexCount || 1) - (b.p?.flexCount || 1))

  const usedLanes = new Set()
  const curAssign = new Map() // lane -> heroId
  let bestCollisions = Infinity
  let bestFlex = Infinity
  let bestAssign = null
  const optimalOpenCounts = new Map(LANES.map((l) => [l, 0]))
  let optimalSolutionCount = 0

  function dfs(idx, collisions, flexUsed) {
    if (collisions > bestCollisions) return
    if (idx === n) {
      if (collisions < bestCollisions) {
        bestCollisions = collisions
        bestFlex = flexUsed
        bestAssign = new Map(curAssign)
        optimalSolutionCount = 1
        for (const l of LANES) {
          optimalOpenCounts.set(l, usedLanes.has(l) ? 0 : 1)
        }
      } else if (collisions === bestCollisions) {
        if (flexUsed < bestFlex) {
          bestFlex = flexUsed
          bestAssign = new Map(curAssign)
        }
        // 记录所有最小撞路解中的空缺分路（兼顾摇摆位可能性）
        if (flexUsed <= bestFlex + 1) {
          optimalSolutionCount += 1
          for (const l of LANES) {
            if (!usedLanes.has(l)) {
              optimalOpenCounts.set(l, optimalOpenCounts.get(l) + 1)
            }
          }
        }
      }
      return
    }

    const { id, p } = ordered[idx]
    const laneIds = p ? p.laneIds : [1]
    let triedValid = false

    for (let i = 0; i < laneIds.length; i++) {
      const lane = laneIds[i]
      if (!usedLanes.has(lane)) {
        triedValid = true
        usedLanes.add(lane)
        curAssign.set(lane, id)
        dfs(idx + 1, collisions, flexUsed + (i === 0 ? 0 : 1))
        curAssign.delete(lane)
        usedLanes.delete(lane)
      }
    }

    // 若所有合法分路均已被占，尝试撞路补位（分配到任一空路以便继续评估）
    if (!triedValid) {
      let placed = false
      for (const lane of LANES) {
        if (!usedLanes.has(lane)) {
          placed = true
          usedLanes.add(lane)
          curAssign.set(lane, id)
          dfs(idx + 1, collisions + 1, flexUsed)
          curAssign.delete(lane)
          usedLanes.delete(lane)
          break
        }
      }
      if (!placed) {
        dfs(idx + 1, collisions + 1, flexUsed)
      }
    }
  }

  dfs(0, 0, 0)

  const assignment = bestAssign || new Map()
  const heroToLane = new Map()
  for (const [lane, hid] of assignment.entries()) {
    heroToLane.set(hid, lane)
  }
  const openLanes = LANES.filter((l) => !assignment.has(l))
  const openWeights = new Map()
  const denom = Math.max(1, optimalSolutionCount)
  for (const l of LANES) {
    openWeights.set(l, optimalOpenCounts.get(l) / denom)
  }

  return {
    collisions: bestCollisions === Infinity ? 0 : bestCollisions,
    flexUsed: bestFlex === Infinity ? 0 : bestFlex,
    assignment,
    heroToLane,
    openLanes,
    openWeights,
  }
}

/** 解析当前对局与系列赛全局状态（严格只读） */
function analyzeDraftState(draftState, index) {
  const settings = draftState?.settings || {}
  const mode = settings.mode || 'global'
  const format = Number(settings.format) || 5
  const currentGame = draftState?.currentGame || {}
  const gameNumber = Number(currentGame.number) || 1
  const isPeak = Boolean(currentGame.isPeak)
  const actions = Array.isArray(currentGame.actions) ? currentGame.actions : []
  const previousGames = Array.isArray(draftState?.previousGames) ? draftState.previousGames : []
  const available = Array.isArray(draftState?.available) ? draftState.available.slice() : []
  const availableSet = new Set(available)
  const mySide = draftState?.side === 'red' ? 'red' : 'blue'
  const enemySide = mySide === 'blue' ? 'red' : 'blue'
  const actionType = draftState?.type === 'ban' ? 'ban' : 'pick'
  const seed = String(draftState?.seed ?? 'default')
  const seriesIndex = Number(draftState?.seriesIndex) || 0

  const myPicks = []
  const enemyPicks = []
  const myBans = []
  const enemyBans = []
  const currentGameUsed = new Set()

  for (const act of actions) {
    if (!act || typeof act.heroId !== 'number') continue
    currentGameUsed.add(act.heroId)
    if (act.type === 'pick') {
      if (act.side === mySide) myPicks.push(act.heroId)
      else if (!isPeak) enemyPicks.push(act.heroId)
    } else if (act.type === 'ban') {
      if (act.side === mySide) myBans.push(act.heroId)
      else enemyBans.push(act.heroId)
    }
  }

  // 解析全局 BP 历史已用英雄（兼容同边固定与换边场景）
  const myUsedSet = new Set()
  const enemyUsedSet = new Set()
  let enemyUsedConfidence = 0

  if (mode === 'global' && !isPeak && previousGames.length > 0) {
    let verifiedGames = 0
    for (const g of previousGames) {
      const gActions = Array.isArray(g?.actions) ? g.actions : []
      const bluePicks = []
      const redPicks = []
      for (const a of gActions) {
        if (a?.type === 'pick' && typeof a.heroId === 'number') {
          if (a.side === 'blue') bluePicks.push(a.heroId)
          else if (a.side === 'red') redPicks.push(a.heroId)
        }
      }

      // 在选人阶段用 available 反推本小局哪一方是己方；禁人阶段默认沿用同阵营约定
      let myPrev = mySide === 'blue' ? bluePicks : redPicks
      let enemyPrev = mySide === 'blue' ? redPicks : bluePicks

      if (actionType === 'pick') {
        const blueInAvail = bluePicks.filter(
          (id) => !currentGameUsed.has(id) && availableSet.has(id)
        ).length
        const redInAvail = redPicks.filter(
          (id) => !currentGameUsed.has(id) && availableSet.has(id)
        ).length

        if (blueInAvail === 0 && redInAvail > 0) {
          myPrev = bluePicks
          enemyPrev = redPicks
          verifiedGames++
        } else if (redInAvail === 0 && blueInAvail > 0) {
          myPrev = redPicks
          enemyPrev = bluePicks
          verifiedGames++
        }
      } else {
        verifiedGames++
      }

      for (const id of myPrev) myUsedSet.add(id)
      for (const id of enemyPrev) enemyUsedSet.add(id)
    }
    enemyUsedConfidence = verifiedGames / previousGames.length
  }

  const maxNonPeakGames = format === 7 ? 6 : format
  const gamesRemainingAfterThis =
    mode === 'global' && !isPeak ? Math.max(0, maxNonPeakGames - gameNumber) : 0

  const myLaneInfo = solveLaneAssignment(myPicks, index.profiles)
  const enemyLaneInfo = solveLaneAssignment(enemyPicks, index.profiles)

  // 提取双方本局已锁定的同组互斥标记（如 pickGroup: 'yuanliu'）
  const myPickGroups = new Set()
  for (const hid of myPicks) {
    const g = index.profiles.get(hid)?.pickGroup
    if (g) myPickGroups.add(g)
  }
  const enemyPickGroups = new Set()
  for (const hid of enemyPicks) {
    const g = index.profiles.get(hid)?.pickGroup
    if (g) enemyPickGroups.add(g)
  }

  // 统计各分路己方剩余的高梯度（T0/T0.5）数量，用于全局留牌预算
  const myHighTierByLane = new Map(LANES.map((l) => [l, 0]))
  for (const hid of available) {
    const p = index.profiles.get(hid)
    if (!p || p.tierRank < 4) continue
    for (const l of p.laneIds) {
      myHighTierByLane.set(l, (myHighTierByLane.get(l) || 0) + 1)
    }
  }

  return {
    mode,
    format,
    gameNumber,
    isPeak,
    stepIndex: actions.length,
    mySide,
    enemySide,
    actionType,
    seed,
    seriesIndex,
    available,
    availableSet,
    myPicks,
    enemyPicks,
    myBans,
    enemyBans,
    myUsedSet,
    enemyUsedSet,
    enemyUsedConfidence,
    gamesRemainingAfterThis,
    myLaneInfo,
    enemyLaneInfo,
    myPickGroups,
    enemyPickGroups,
    myHighTierByLane,
  }
}

/** 识别阵容战术风格标签 */
function classifyStyle(stats) {
  const {
    engageSum,
    flankSum,
    burstSum,
    peelSum,
    frontSum,
    pokeSum,
    siegeSum,
    waveclearSum,
    earlyCount,
    lanePressureSum,
    mobilitySum,
    squishyCarryCount,
  } = stats

  const diveScore = engageSum * 1.4 + flankSum * 1.5 + burstSum * 1.0
  const protectScore = peelSum * 2.1 + frontSum * 0.9 + (squishyCarryCount >= 1 ? 3.5 : 0)
  const pokeScore = pokeSum * 2.0 + siegeSum * 1.4 + waveclearSum * 0.7
  const tempoScore = earlyCount * 3.0 + lanePressureSum * 1.2 + mobilitySum * 0.9

  const best = Math.max(diveScore, protectScore, pokeScore, tempoScore)
  if (best < 10) {
    return {
      key: 'balanced-control',
      label: '均衡运营',
      summary: '五路完整均衡，兼顾前排开团、混伤输出与中后期团战控图。',
    }
  }
  if (diveScore === best && engageSum >= 3) {
    return {
      key: 'dive-engage',
      label: '强开冲阵',
      summary: '多点强开与绕后切入联动，主动寻找团战先手撕裂敌方后排。',
    }
  }
  if (protectScore === best && peelSum >= 2) {
    return {
      key: 'protect-hyper',
      label: '保核阵地',
      summary: '扎实前排与保排保护核心持续输出，稳扎稳打赢下中后期团战。',
    }
  }
  if (pokeScore === best && pokeSum >= 3) {
    return {
      key: 'poke-siege',
      label: '消耗推进',
      summary: '凭借手长消耗、清线与推塔压制抢占视野与兵线主动权。',
    }
  }
  return {
    key: 'skirmish-tempo',
    label: '前期节奏',
    summary: '强化对线压制与野区机动入侵，围绕前中期小规模团战滚雪球。',
  }
}

/**
 * 核心多维阵容评估函数：评估 teamIds（1~5 人）面对 enemyIds 时的综合战斗力
 */
function evaluateComp(teamIds, enemyIds, stateInfo, index, opts = {}) {
  const { profiles } = index
  const n = teamIds.length
  const scale = n / 5
  const teamSet = new Set(teamIds)
  const enemySet = new Set(enemyIds)
  const laneInfo = solveLaneAssignment(teamIds, profiles)

  // 1. 汇总己方属性
  let powerSum = 0
  let frontSum = 0
  let engageSum = 0
  let maxEngage = 0
  let peelSum = 0
  let pokeSum = 0
  let burstSum = 0
  let sustainSum = 0
  let mobilitySum = 0
  let controlSum = 0
  let strongControlCount = 0

  let dpsSum = 0
  let aoeSum = 0
  let waveclearSum = 0
  let siegeSum = 0
  let flankSum = 0
  let lanePressureSum = 0
  let controlResistSum = 0

  let physCount = 0
  let magicCount = 0
  let trueOrMixedCount = 0
  let earlyCount = 0
  let midCount = 0
  let lateCount = 0

  let carryCount = 0
  let semiCount = 0
  let utilityCount = 0
  let econWeightSum = 0

  let rangedCount = 0
  let shortMeleeCount = 0
  let squishyCarryCount = 0
  let highTierCount = 0

  let primarySupportCount = 0
  let primaryMidCount = 0
  let hasMidFlexSupport = false
  const teamGroups = new Set()
  let pickGroupCollisions = 0

  for (const hid of teamIds) {
    const p = profiles.get(hid)
    if (!p) continue
    powerSum += p.basePower
    frontSum += p.front
    engageSum += p.engage
    if (p.engage > maxEngage) maxEngage = p.engage
    peelSum += p.peel
    pokeSum += p.poke
    burstSum += p.burst
    sustainSum += p.sustain
    mobilitySum += p.mobility
    controlSum += p.control
    if (p.control >= 2) strongControlCount++

    dpsSum += p.dps
    aoeSum += p.aoe
    waveclearSum += p.waveclear
    siegeSum += p.siege
    flankSum += p.flank
    lanePressureSum += p.lanePressure
    controlResistSum += p.controlResist

    if (p.damage === 'phys') physCount++
    else if (p.damage === 'magic') magicCount++
    else trueOrMixedCount++

    if (p.phase === 'early') earlyCount++
    else if (p.phase === 'late') lateCount++
    else midCount++

    if (p.econRole === 'carry') carryCount++
    else if (p.econRole === 'utility') utilityCount++
    else semiCount++
    econWeightSum += p.econWeight

    if (p.isRanged) rangedCount++
    if (p.isShortMelee) shortMeleeCount++
    if (p.isSquishyCarry) squishyCarryCount++
    if (p.tierRank >= 4) highTierCount++

    if (p.primaryLane === 5) {
      primarySupportCount++
      if (MID_FLEX_SUPPORT_IDS.has(hid)) hasMidFlexSupport = true
    } else if (p.primaryLane === 3) {
      primaryMidCount++
    }

    if (p.pickGroup) {
      if (teamGroups.has(p.pickGroup)) pickGroupCollisions++
      else teamGroups.add(p.pickGroup)
    }
  }

  // 汇总敌方可见特征
  let eFront = 0
  let eEngage = 0
  let ePoke = 0
  let eBurst = 0
  let eSustain = 0
  let eMobility = 0
  let eControl = 0
  let eFlank = 0
  let eRanged = 0
  let eShortMelee = 0
  let eEarly = 0

  for (const eid of enemyIds) {
    const ep = profiles.get(eid)
    if (!ep) continue
    eFront += ep.front
    eEngage += ep.engage
    ePoke += ep.poke
    eBurst += ep.burst
    eSustain += ep.sustain
    eMobility += ep.mobility
    eControl += ep.control
    eFlank += ep.flank
    if (ep.isRanged) eRanged++
    if (ep.isShortMelee) eShortMelee++
    if (ep.phase === 'early') eEarly++
  }

  // --- A. 五路完整、摇摆、同组互斥与双游走规避 ---
  let laneScore =
    -laneInfo.collisions * 42 - laneInfo.flexUsed * 1.15 - pickGroupCollisions * 80

  // v7.0 规避非体系双游走：除非队内已有正经中单（primaryLane === 3）且包含可摇摆中路的游走
  // （大乔 191 / 孙膑 118 / 少司缘 577），否则重罚选出第二名主路游走
  if (primarySupportCount >= 2) {
    const isValidSystemDoubleSupport =
      primarySupportCount === 2 && primaryMidCount >= 1 && hasMidFlexSupport
    if (!isValidSystemDoubleSupport) {
      laneScore -= 26 + (primarySupportCount - 2) * 20
    }
  }

  // 前两手选人（非巅峰）奖励多路摇摆，迷惑对手二段 Ban
  if (!stateInfo.isPeak && n <= 2 && !opts.isProjected) {
    for (const hid of teamIds) {
      const p = profiles.get(hid)
      if (p && p.flexCount >= 2) laneScore += 2.0
    }
  }

  // --- B. 单卡基础战力（按人头定标，确保第 1~5 手与结构/协同/克制权重同量纲） ---
  const powerScore = (powerSum - 55 * n) * 0.24

  // --- C. 阵容结构闭环（前排 / 开团 / 保排 / 控制 / 混伤） ---
  let structScore = 0
  const remSlots = 5 - n

  // C1. 前排承伤（目标 5 人合计 >= 6，理想 6~9）
  const frontTarget = 6 * scale
  if (frontSum >= frontTarget) {
    structScore += Math.min(7.5, (frontSum - frontTarget) * 1.1 + 3.5 * scale)
    if (frontSum > 10) structScore -= (frontSum - 10) * 1.6 // 避免过度纯肉无输出
  } else {
    const gap = frontTarget - frontSum
    const urgency = n >= 4 ? 3.2 : n === 3 ? 2.1 : 1.1
    structScore -= gap * urgency
  }
  if (n === 5 && frontSum < 6) {
    structScore -= (6 - frontSum) * 3.8
  } else if (remSlots > 0 && frontSum + remSlots * 3 < 6) {
    structScore -= 12 // 剩余位置已无法补足前排的硬警报
  }

  // C2. 主动开团（目标 >= 3，且至少有一名强开手）
  const engageTarget = 3 * scale
  if (engageSum >= engageTarget) {
    structScore += Math.min(6.0, (engageSum - engageTarget) * 0.9 + 2.8 * scale)
  } else {
    const gap = engageTarget - engageSum
    structScore -= gap * (n >= 4 ? 3.0 : 1.5)
  }
  if (n === 5) {
    if (engageSum < 3) structScore -= (3 - engageSum) * 3.6
    if (maxEngage < 2) structScore -= 3.5
  }

  // C3. 后排保护（有脆皮大核或对手高突进时必须有保排）
  const enemyDiveThreat = eFlank + eBurst * 0.6 + eEngage * 0.5
  const needPeel =
    squishyCarryCount > 0 ? Math.max(2, squishyCarryCount + (enemyDiveThreat >= 6 ? 1.5 : 0.5)) : 1
  const peelTarget = needPeel * scale
  if (peelSum >= peelTarget) {
    structScore += Math.min(5.0, (peelSum - peelTarget) * 0.9 + 2.0 * scale)
  } else if (squishyCarryCount > 0) {
    structScore -= (peelTarget - peelSum) * (n >= 4 ? 2.8 : 1.3)
  }
  if (n === 5 && squishyCarryCount > 0 && peelSum < 2) {
    structScore -= (2 - peelSum) * 4.2
  }

  // C4. 控制链
  const ctrlTarget = 5 * scale
  if (controlSum >= ctrlTarget) {
    structScore += Math.min(4.5, (controlSum - ctrlTarget) * 0.65 + 1.8 * scale)
  } else {
    structScore -= (ctrlTarget - controlSum) * (n >= 4 ? 1.5 : 0.7)
  }
  if (n === 5 && strongControlCount >= 2) structScore += 1.6

  // C5. 混伤结构（严禁 4+ 纯物理或纯法术）
  if (n >= 3) {
    const effectivePhys = physCount + trueOrMixedCount * 0.6
    const effectiveMagic = magicCount + trueOrMixedCount * 0.6
    if (physCount >= 4 && magicCount === 0) {
      structScore -= trueOrMixedCount === 0 ? 11.5 : 6.5
    } else if (magicCount >= 4 && physCount === 0) {
      structScore -= trueOrMixedCount === 0 ? 11.5 : 6.5
    } else if (n === 5 && effectivePhys >= 1.5 && effectiveMagic >= 1.5) {
      structScore += 3.2 + Math.min(2.2, trueOrMixedCount * 1.1)
    } else if (n === 4 && (physCount === 4 || magicCount === 4)) {
      structScore -= 4.5
    }
  }

  // --- D. 宏观能力（持续输出 / 清线 / 推塔 / AOE / 抗控） ---
  let macroScore = 0
  if (n >= 3) {
    const dpsTarget = 4 * scale
    macroScore += dpsSum >= dpsTarget ? Math.min(3.5, 1.5 + (dpsSum - dpsTarget) * 0.5) : -(dpsTarget - dpsSum) * (n === 5 ? 2.6 : 1.1)

    const wcTarget = 5 * scale
    macroScore += waveclearSum >= wcTarget ? Math.min(3.2, 1.2 + (waveclearSum - wcTarget) * 0.4) : -(wcTarget - waveclearSum) * (n === 5 ? 2.2 : 0.9)

    const siegeTarget = 3 * scale
    macroScore += siegeSum >= siegeTarget ? Math.min(2.6, 1.0 + (siegeSum - siegeTarget) * 0.45) : -(siegeTarget - siegeSum) * (n === 5 ? 1.8 : 0.7)

    macroScore += Math.min(2.5, aoeSum * 0.32)
    macroScore += Math.min(2.2, sustainSum * 0.28)
    macroScore += Math.min(2.0, lanePressureSum * 0.26)
  }

  // --- E. 经济分配与手长化学反应 ---
  let chemScore = 0
  // E1. 经济曲线
  if (carryCount >= 4) {
    chemScore -= (carryCount - 3) * 9.5 // 严惩四核/五核抢经济
  } else if (n === 5) {
    if (carryCount === 0) {
      chemScore -= 11.0 // 缺核心输出
    } else if (carryCount >= 2 && carryCount <= 3 && utilityCount >= 1) {
      chemScore += 3.8 + (utilityCount >= 2 ? 1.2 : 0)
    } else if (carryCount === 1 && semiCount >= 2 && utilityCount >= 2) {
      chemScore += 3.0 // 经典四保一/单核双半核体系
    }
    if (econWeightSum > 8) chemScore -= (econWeightSum - 8) * 3.0
    if (econWeightSum < 3) chemScore -= (3 - econWeightSum) * 2.5
  } else if (n >= 3 && carryCount >= 3 && utilityCount === 0) {
    chemScore -= 3.2 // 提前预警经济过载
  }

  // E2. 手长与防风筝结构
  if (n >= 4) {
    if (rangedCount === 0) {
      chemScore -= 9.0 + (ePoke >= 3 ? 4.0 : 0)
    } else if (rangedCount === 1 && shortMeleeCount >= 3 && engageSum + mobilitySum < 8) {
      chemScore -= 5.8 + (ePoke >= 4 ? 3.5 : 0)
    } else if (rangedCount >= 2 && rangedCount <= 3 && shortMeleeCount <= 1) {
      chemScore += 2.2
    }
  }

  // E3. 节奏发力期协同
  if (n === 5) {
    if (earlyCount >= 3 && lanePressureSum >= 5 && siegeSum >= 3) {
      chemScore += 2.4 // 强前期滚雪球闭环
    } else if (lateCount >= 3 && waveclearSum >= 6 && peelSum >= 3) {
      chemScore += 2.2 // 稳健后期大核闭环
    } else if (lateCount >= 3 && (waveclearSum < 4 || peelSum < 2)) {
      chemScore -= 4.2 + (eEarly >= 2 ? 3.0 : 0) // 后期拖不动被平推风险
    }
  }

  // --- F. 英雄协同组合（已完成 + 潜在成型） ---
  let comboScore = 0
  const seenCombos = new Set()
  const completedCombos = []
  let strongDone = 0
  let condDone = 0

  for (const hid of teamIds) {
    const p = profiles.get(hid)
    if (!p) continue
    for (const c of p.combos) {
      if (seenCombos.has(c)) continue
      seenCombos.add(c)
      let inTeam = 0
      const missing = []
      for (const cid of c.ids) {
        if (teamSet.has(cid)) inTeam++
        else missing.push(cid)
      }

      if (missing.length === 0) {
        completedCombos.push(c)
        if (c.tier === 'strong') {
          strongDone++
          comboScore += strongDone === 1 ? 10.5 : strongDone === 2 ? 7.5 : 5.0
        } else {
          condDone++
          comboScore += condDone === 1 ? 6.0 : 3.8
        }
      } else if (n < 5 && !opts.isProjected && missing.length <= 5 - n) {
        // 尚在选人中：若缺口英雄仍在 available、不与己方已选 pickGroup 冲突且能落入我方空缺分路，给予体系铺垫加分
        const allReachable = missing.every((mid) => {
          if (!stateInfo.availableSet.has(mid)) return false
          const mp = profiles.get(mid)
          if (!mp) return false
          if (mp.pickGroup && teamGroups.has(mp.pickGroup)) return false
          return mp.laneIds.some((l) => (laneInfo.openWeights.get(l) || 0) > 0)
        })
        if (allReachable) {
          comboScore += c.tier === 'strong' ? 2.6 : 1.2
        }
      }
    }
  }

  // --- G. 机制克制与阵容对位博弈 ---
  let counterScore = 0
  const countersHit = []
  const counteredByHit = []

  if (enemyIds.length > 0 && !stateInfo.isPeak) {
    const seenAdvantageRules = new Set()
    const seenDisadvantageRules = new Set()

    for (const hid of teamIds) {
      const p = profiles.get(hid)
      if (!p) continue

      // 我方克制敌方
      for (const r of p.countersGiven) {
        let hitTargets = 0
        for (const eid of enemyIds) {
          if (r.targetSet.has(eid)) hitTargets++
        }
        if (hitTargets > 0) {
          const isFirst = !seenAdvantageRules.has(r)
          seenAdvantageRules.add(r)
          const base = r.tier === 'hard' ? (isFirst ? 8.2 : 3.2) : isFirst ? 4.4 : 1.8
          counterScore += base + (hitTargets - 1) * (r.tier === 'hard' ? 2.8 : 1.5)
          if (isFirst) countersHit.push(r)
        }
      }

      // 敌方克制我方
      for (const r of p.counteredBy) {
        let hitCounters = 0
        for (const eid of enemyIds) {
          if (r.counterSet.has(eid)) hitCounters++
        }
        if (hitCounters > 0) {
          const isFirst = !seenDisadvantageRules.has(r)
          seenDisadvantageRules.add(r)
          const pen = r.tier === 'hard' ? (isFirst ? 8.8 : 3.5) : isFirst ? 4.6 : 1.8
          counterScore -= pen + (hitCounters - 1) * (r.tier === 'hard' ? 2.5 : 1.2)
          if (isFirst) counteredByHit.push(r)
        }
      }
    }

    // 宏观对位修正（针对对手已暴露的打法特征）
    if (eControl >= 4) counterScore += Math.min(3.5, controlResistSum * 0.85)
    if (eFront + eSustain >= 7) counterScore += Math.min(3.8, (dpsSum * 0.45 + trueOrMixedCount * 1.4))
    if (ePoke >= 4) counterScore += Math.min(3.5, (engageSum * 0.45 + sustainSum * 0.45 + flankSum * 0.4))
    if (eShortMelee >= 2 && eRanged <= 1) counterScore += Math.min(3.2, (pokeSum * 0.45 + peelSum * 0.4 + controlSum * 0.25))
    if (eBurst + eFlank >= 6) counterScore += Math.min(3.5, (peelSum * 0.65 + frontSum * 0.3))
  }

  // 巅峰对决盲选容错加分：高抗控与低硬克制弱点（不怕盲撞天敌）
  if (stateInfo.isPeak && n === 5) {
    counterScore += Math.min(2.6, controlResistSum * 0.55)
    let blindRisk = 0
    for (const hid of teamIds) {
      const p = profiles.get(hid)
      if (!p) continue
      const hardWeakCount = p.counteredBy.filter((r) => r.tier === 'hard').length
      if (hardWeakCount >= 2) blindRisk += 1.6
      else if (hardWeakCount === 1) blindRisk += 0.6
    }
    counterScore -= Math.min(4.5, blindRisk)
  }

  // 先手暴露风险：若敌方仍有空位且强硬克制我方候选的英雄仍在池中，一二楼提前亮易被克制绝活需扣分
  if (!stateInfo.isPeak && enemyIds.length < 5 && !opts.isProjected) {
    const enemyRem = 5 - enemyIds.length
    const exposeWeight = enemyRem >= 3 ? 1.0 : enemyRem === 2 ? 0.65 : 0.35
    let exposePen = 0
    for (const hid of teamIds) {
      // 只重点评估新加入的或核心脆皮英雄
      const p = profiles.get(hid)
      if (!p) continue
      let openHardCounters = 0
      for (const r of p.counteredBy) {
        if (r.tier !== 'hard') continue
        for (const cid of r.counters) {
          if (stateInfo.availableSet.has(cid) && !enemySet.has(cid)) {
            if (stateInfo.enemyUsedConfidence >= 0.7 && stateInfo.enemyUsedSet.has(cid)) continue
            const cp = profiles.get(cid)
            if (!cp) continue
            if (cp.pickGroup && stateInfo.enemyPickGroups.has(cp.pickGroup)) continue
            if (cp.laneIds.some((l) => (stateInfo.enemyLaneInfo.openWeights.get(l) || 0) > 0)) {
              openHardCounters++
              break
            }
          }
        }
      }
      if (openHardCounters > 0) {
        exposePen += Math.min(3.2, openHardCounters * 1.45) * exposeWeight
      }
    }
    counterScore -= Math.min(5.5, exposePen)
  }

  // --- H. 全局 BP 系列赛资源留牌调节 ---
  let globalScore = 0
  if (stateInfo.mode === 'global' && !stateInfo.isPeak && stateInfo.gamesRemainingAfterThis >= 2) {
    // 保证每局拥有 1~2 张 T0/T0.5 奠基王牌，但前两局避免单局一口气打空 4~5 张 T0/T0.5
    if (highTierCount >= 3) {
      const reserveFactor = stateInfo.gamesRemainingAfterThis >= 4 ? 1.0 : 0.65
      globalScore -= (highTierCount - 2) * 2.6 * reserveFactor
    }
    // 若某高梯度英雄所在分路己方剩余高梯度储备极少，且后面还有 >= 3 局，温和节流
    if (opts.candidateId != null) {
      const cp = profiles.get(opts.candidateId)
      if (cp && cp.tierRank >= 4) {
        const laneDepth = stateInfo.myHighTierByLane.get(cp.primaryLane) || 0
        if (laneDepth <= stateInfo.gamesRemainingAfterThis && highTierCount >= 2) {
          globalScore -= 2.0
        }
      }
    }
  }

  const total =
    50 +
    laneScore +
    powerScore +
    structScore +
    macroScore +
    chemScore +
    comboScore +
    counterScore +
    globalScore

  const style = classifyStyle({
    engageSum,
    flankSum,
    burstSum,
    peelSum,
    frontSum,
    pokeSum,
    siegeSum,
    waveclearSum,
    earlyCount,
    lanePressureSum,
    mobilitySum,
    squishyCarryCount,
  })

  return {
    total,
    laneInfo,
    completedCombos,
    countersHit,
    counteredByHit,
    style,
    metrics: {
      frontSum,
      engageSum,
      peelSum,
      controlSum,
      dpsSum,
      waveclearSum,
      siegeSum,
      physCount,
      magicCount,
      trueOrMixedCount,
      carryCount,
      utilityCount,
      rangedCount,
    },
    breakdown: {
      laneScore,
      powerScore,
      structScore,
      macroScore,
      chemScore,
      comboScore,
      counterScore,
      globalScore,
    },
  }
}

/**
 * 选人阶段“以选代禁”紧迫度加分：
 * 如果该英雄同时能补强对手空缺分路 / 凑成对手强协同 / 是当前分路断层 T0，则抢选优先级更高
 */
function computePickUrgency(heroId, stateInfo, index) {
  if (stateInfo.isPeak) return 0
  const p = index.profiles.get(heroId)
  if (!p) return 0

  // 若敌方已锁定该英雄所属的 pickGroup，或全局 BP 中已用过此英雄，则敌方无法抢走，无需恐慌抢选
  if (p.pickGroup && stateInfo.enemyPickGroups.has(p.pickGroup)) {
    return 0
  }
  if (stateInfo.enemyUsedConfidence >= 0.7 && stateInfo.enemyUsedSet.has(heroId)) {
    return 0
  }

  const enemyRem = 5 - stateInfo.enemyPicks.length
  if (enemyRem <= 0) return 0

  let enemyOpenFit = 0
  for (const l of p.laneIds) {
    const w = stateInfo.enemyLaneInfo.openWeights.get(l) || 0
    if (w > enemyOpenFit) enemyOpenFit = w
  }
  if (enemyOpenFit <= 0) return 0

  let urgency = 0
  // 版本稀缺王牌抢占
  if (p.tierRank === 5) urgency += 3.2 * enemyOpenFit
  else if (p.tierRank === 4) urgency += 1.6 * enemyOpenFit

  // 拆对手强协同（以选代禁）
  const enemySet = new Set(stateInfo.enemyPicks)
  for (const c of p.combos) {
    if (c.ids.some((id) => id !== heroId && enemySet.has(id))) {
      urgency += (c.tier === 'strong' ? 3.8 : 1.8) * enemyOpenFit
      break
    }
  }

  // 分路池断层：该英雄是我方某空缺分路唯一的高梯度人选
  for (const l of p.laneIds) {
    if ((stateInfo.myLaneInfo.openWeights.get(l) || 0) <= 0) continue
    const topInLane = []
    for (const hid of index.laneHeroLists.get(l) || []) {
      if (stateInfo.availableSet.has(hid)) {
        topInLane.push(index.profiles.get(hid)?.basePower || 0)
        if (topInLane.length >= 2) break
      }
    }
    if (topInLane.length >= 2 && (p.basePower || 0) >= topInLane[0] - 0.5) {
      const cliff = Math.max(0, topInLane[0] - topInLane[1])
      urgency += Math.min(3.0, cliff * 0.22)
      break
    }
  }

  return Math.min(6.5, urgency)
}

/**
 * 5 人完备阵容前瞻推演（Completion Rollout）：
 * 加入候选英雄后，推演剩余空缺分路的最优补齐，检验阵容是否能完美闭环
 */
function projectBestCompletion(baseTeamIds, stateInfo, index, laneTopPool) {
  const curTeam = baseTeamIds.slice()
  const used = new Set(curTeam)
  const usedGroups = new Set()
  for (const hid of curTeam) {
    const g = index.profiles.get(hid)?.pickGroup
    if (g) usedGroups.add(g)
  }

  // 若对手在己方下一手前仍有选人，保守假设池中 1 名最高战力公共抢手英雄可能被抢/禁
  const blockedSim = new Set()
  if (!stateInfo.isPeak && stateInfo.enemyPicks.length < 5 && curTeam.length < 4) {
    let bestSteal = null
    let bestStealPower = -1
    for (const hid of stateInfo.available) {
      if (used.has(hid)) continue
      if (stateInfo.enemyUsedConfidence >= 0.7 && stateInfo.enemyUsedSet.has(hid)) continue
      const p = index.profiles.get(hid)
      if (!p) continue
      if (p.pickGroup && stateInfo.enemyPickGroups.has(p.pickGroup)) continue
      if (!p.laneIds.some((l) => (stateInfo.enemyLaneInfo.openWeights.get(l) || 0) > 0)) continue
      if (p.basePower > bestStealPower) {
        bestStealPower = p.basePower
        bestSteal = hid
      }
    }
    if (bestSteal != null) blockedSim.add(bestSteal)
  }

  while (curTeam.length < 5) {
    const laneInfo = solveLaneAssignment(curTeam, index.profiles)
    const targetLane = laneInfo.openLanes[0]
    if (!targetLane) break

    const baseSet = new Set(curTeam)
    const extraCombos = []
    for (const hid of curTeam) {
      const p = index.profiles.get(hid)
      if (!p) continue
      for (const c of p.combos) {
        if (c.tier !== 'strong') continue
        for (const cid of c.ids) {
          const cp = index.profiles.get(cid)
          if (
            cp &&
            !baseSet.has(cid) &&
            !blockedSim.has(cid) &&
            !(cp.pickGroup && usedGroups.has(cp.pickGroup)) &&
            stateInfo.availableSet.has(cid) &&
            cp.laneSet.has(targetLane)
          ) {
            extraCombos.push(cid)
          }
        }
      }
    }

    const baseCandidates = (laneTopPool.get(targetLane) || []).filter((hid) => {
      if (used.has(hid) || blockedSim.has(hid)) return false
      const g = index.profiles.get(hid)?.pickGroup
      return !g || !usedGroups.has(g)
    })
    const candSet = new Set(baseCandidates)
    for (const cid of extraCombos) candSet.add(cid)
    const candidates = Array.from(candSet)

    let fallbackPool = candidates
    if (fallbackPool.length === 0) {
      fallbackPool = stateInfo.available
        .filter((hid) => {
          if (used.has(hid)) return false
          const g = index.profiles.get(hid)?.pickGroup
          return !g || !usedGroups.has(g)
        })
        .slice(0, 6)
    }
    if (fallbackPool.length === 0) {
      fallbackPool = stateInfo.available.filter((hid) => !used.has(hid)).slice(0, 6)
    }
    if (fallbackPool.length === 0) break

    let bestHid = fallbackPool[0]
    let bestScore = -Infinity
    for (const hid of fallbackPool) {
      const ev = evaluateComp([...curTeam, hid], stateInfo.enemyPicks, stateInfo, index, {
        isProjected: true,
      })
      if (ev.total > bestScore) {
        bestScore = ev.total
        bestHid = hid
      }
    }

    curTeam.push(bestHid)
    used.add(bestHid)
    const bestGroup = index.profiles.get(bestHid)?.pickGroup
    if (bestGroup) usedGroups.add(bestGroup)
  }

  return evaluateComp(curTeam, stateInfo.enemyPicks, stateInfo, index, { isProjected: true })
}

/**
 * 巅峰对决（BO7 第 7 局无 Ban 盲选）专用确定性束搜索：
 * 基于当前已锁定英雄，一步到位搜索五路完备、强协同闭环的冠军 5 人体系
 */
function runPeakBeamSearch(stateInfo, index) {
  const { profiles, laneHeroLists } = index
  const baseTeam = stateInfo.myPicks.slice()
  const baseLaneInfo = solveLaneAssignment(baseTeam, profiles)
  const openLanes = baseLaneInfo.openLanes.slice()

  if (openLanes.length === 0 || baseTeam.length >= 5) {
    return null
  }

  // 为每个空缺分路精选候选池（剔除已锁定的 pickGroup，按单卡强度前 8 + 与已选/顶级英雄有强协同者）
  const laneCandidates = new Map()
  const topMetaSet = new Set(baseTeam)
  const filterByBaseGroup = (id) => {
    if (!stateInfo.availableSet.has(id)) return false
    const g = profiles.get(id)?.pickGroup
    return !g || !stateInfo.myPickGroups.has(g)
  }
  for (const l of openLanes) {
    const list = (laneHeroLists.get(l) || []).filter(filterByBaseGroup)
    for (const id of list.slice(0, 5)) topMetaSet.add(id)
  }

  for (const l of openLanes) {
    const list = (laneHeroLists.get(l) || []).filter(filterByBaseGroup)
    const picked = new Set(list.slice(0, 8))
    // 补充能与顶级核心构成 strong 协同的英雄
    for (const id of list.slice(8, 22)) {
      const p = profiles.get(id)
      if (!p) continue
      if (p.combos.some((c) => c.tier === 'strong' && c.ids.some((cid) => topMetaSet.has(cid)))) {
        picked.add(id)
      }
      if (picked.size >= 11) break
    }
    laneCandidates.set(l, Array.from(picked))
  }

  // 按分路顺序扩展，避免同一 5 人组合重复排列，并严格排除同 pickGroup 冲突
  const BEAM_WIDTH = 12
  let beam = [{ team: baseTeam, score: 0 }]

  for (const lane of openLanes) {
    const nextBeam = []
    const seenKeys = new Set()
    const cands = laneCandidates.get(lane) || []

    for (const node of beam) {
      const nodeSet = new Set(node.team)
      const nodeGroups = new Set()
      for (const nid of node.team) {
        const ng = profiles.get(nid)?.pickGroup
        if (ng) nodeGroups.add(ng)
      }

      for (const hid of cands) {
        if (nodeSet.has(hid)) continue
        const hg = profiles.get(hid)?.pickGroup
        if (hg && nodeGroups.has(hg)) continue
        const nextTeam = [...node.team, hid]
        const key = nextTeam
          .slice()
          .sort((a, b) => a - b)
          .join(',')
        if (seenKeys.has(key)) continue
        seenKeys.add(key)

        const ev = evaluateComp(nextTeam, [], stateInfo, index, { isProjected: true })
        // 轻微确定性种子扰动，使不同 seed 的巅峰对决在同档顶级体系间有自然变化
        const jitter =
          (detHash01(`${stateInfo.seed}|${stateInfo.seriesIndex}|${stateInfo.mySide}|peak|${key}`) - 0.5) * 0.45
        nextBeam.push({ team: nextTeam, score: ev.total + jitter, ev })
      }
    }

    if (nextBeam.length === 0) break
    nextBeam.sort((a, b) => b.score - a.score)
    beam = nextBeam.slice(0, BEAM_WIDTH)
  }

  if (beam.length === 0 || beam[0].team.length <= baseTeam.length) {
    return null
  }

  const bestBlueprint = beam[0]
  const baseSet = new Set(baseTeam)
  const remainingBlueprintIds = bestBlueprint.team.filter((id) => !baseSet.has(id))

  // 从冠军蓝图中优先拿出核心支点（最高战力 + 摇摆/核心位）
  remainingBlueprintIds.sort((a, b) => {
    const pa = profiles.get(a)
    const pb = profiles.get(b)
    return (pb?.basePower || 0) - (pa?.basePower || 0)
  })

  return {
    chosenId: remainingBlueprintIds[0],
    blueprint: bestBlueprint.team,
    ev: bestBlueprint.ev,
    altBlueprints: beam.slice(0, 5),
  }
}

/** 构造选人自然中文理由（20-60 字） */
function buildPickReason(heroId, evalRes, prevMetrics, stateInfo, index, isPeakBlueprint) {
  const p = index.profiles.get(heroId)
  const name = p?.name || `英雄${heroId}`
  const laneName = LANE_NAMES[evalRes.laneInfo.heroToLane.get(heroId) || p?.primaryLane || 1]
  const parts = []

  if (isPeakBlueprint) {
    parts.push(`巅峰盲选锁定${p?.tier || ''}强势${laneName}${name}`)
  } else if (p && p.tierRank >= 4) {
    parts.push(`拿版本${p.tier}强势${laneName}${name}`)
  } else {
    parts.push(`补齐${laneName}${name}`)
  }

  // 1. 强协同亮点
  const newCombo = evalRes.completedCombos.find((c) => c.ids.includes(heroId))
  if (newCombo) {
    parts.push(`成型「${newCombo.name}」联动`)
  }

  // 2. 机制克制亮点
  const newCounter = evalRes.countersHit.find((r) => r.counterSet.has(heroId))
  if (newCounter) {
    parts.push(`针对反制${newCounter.tag}`)
  }

  // 3. 结构补齐亮点
  if (p && p.front >= 2 && (prevMetrics?.frontSum || 0) < 6) {
    parts.push('补足前排承伤')
  } else if (p && p.engage >= 2 && (prevMetrics?.engageSum || 0) < 3) {
    parts.push('补齐主动开团先手')
  } else if (p && p.peel >= 2 && (prevMetrics?.peelSum || 0) < 2) {
    parts.push('强化后排保排能力')
  } else if (p && p.damage === 'magic' && (prevMetrics?.magicCount || 0) === 0) {
    parts.push('完善法伤混伤结构')
  } else if (p && p.flexCount >= 2 && stateInfo.myPicks.length < 2 && !stateInfo.isPeak) {
    parts.push('具备多路摇摆迷惑对手')
  } else if (p && p.dps >= 2) {
    parts.push('提供稳定持续输出')
  } else if (p && p.control >= 2) {
    parts.push('补强团队控制链')
  } else {
    parts.push(`契合${evalRes.style.label}体系`)
  }

  let text = `${parts.slice(0, 3).join('，')}。`
  if (text.length < 20) {
    text = `${parts.slice(0, 3).join('，')}，稳步完善五路阵容闭环。`
  }
  if (text.length > 60) {
    text = `${text.slice(0, 57)}...`
  }
  return text
}

/** 选人主决策 */
function decidePick(stateInfo, index) {
  const { profiles, laneHeroLists } = index
  const { available, myPicks, enemyPicks, isPeak } = stateInfo

  // 极端兜底：仅剩 1 名可选英雄
  if (available.length <= 1) {
    const hid = available[0]
    const p = profiles.get(hid)
    return {
      heroId: hid,
      heroName: p?.name || '',
      reason: `当前英雄池仅剩${p?.name || hid}可选，顺位锁定完成本手征召。`,
      style: {
        key: 'balanced-control',
        label: '均衡运营',
        summary: '依据剩余英雄池稳健完成阵容拼图。',
      },
      shortlist: [
        {
          heroId: hid,
          name: p?.name || '',
          lane: LANE_NAMES[p?.primaryLane || 1],
          score: round1(p?.basePower || 50),
          reasons: ['唯一合法候选'],
          lineup: null,
          banImpact: null,
          banTarget: null,
        },
      ],
    }
  }

  const prevEval =
    myPicks.length > 0 ? evaluateComp(myPicks, enemyPicks, stateInfo, index) : null

  // 分支 A：BO7 巅峰对决束搜索
  if (isPeak) {
    const peakRes = runPeakBeamSearch(stateInfo, index)
    if (peakRes && stateInfo.availableSet.has(peakRes.chosenId)) {
      const hid = peakRes.chosenId
      const p = profiles.get(hid)
      const stepEval = evaluateComp([...myPicks, hid], [], stateInfo, index)
      const blueprintNames = peakRes.blueprint
        .map((id) => profiles.get(id)?.name || id)
        .join('+')

      // 构造 shortlist（从最优蓝图剩余成员及其他备选蓝图首推汇总）
      const seen = new Set()
      const shortlist = []
      const baseSet = new Set(myPicks)
      for (const alt of peakRes.altBlueprints) {
        const candId = alt.team.find((id) => !baseSet.has(id) && !seen.has(id))
        if (candId == null || !stateInfo.availableSet.has(candId)) continue
        seen.add(candId)
        const cp = profiles.get(candId)
        shortlist.push({
          heroId: candId,
          name: cp?.name || '',
          lane: LANE_NAMES[alt.ev?.laneInfo?.heroToLane?.get(candId) || cp?.primaryLane || 1],
          score: round1(alt.score),
          reasons: [
            `巅峰${cp?.tier || ''}级核心`,
            alt.ev?.completedCombos?.length
              ? `体系联动：${alt.ev.completedCombos[0].name}`
              : '五路结构完备',
          ],
          lineup: alt.team.map((id) => profiles.get(id)?.name || id).join('/'),
          banImpact: null,
          banTarget: null,
        })
        if (shortlist.length >= 5) break
      }

      return {
        heroId: hid,
        heroName: p?.name || '',
        reason: buildPickReason(hid, stepEval, prevEval?.metrics, stateInfo, index, true),
        style: peakRes.ev?.style || stepEval.style,
        shortlist: shortlist.length > 0 ? shortlist : [
          {
            heroId: hid,
            name: p?.name || '',
            lane: LANE_NAMES[p?.primaryLane || 1],
            score: round1(peakRes.ev?.total || stepEval.total),
            reasons: ['巅峰对决最优体系'],
            lineup: blueprintNames,
            banImpact: null,
            banTarget: null,
          },
        ],
      }
    }
  }

  // 分支 B：常规 / 全局 BP 两阶段前瞻选人
  // 阶段 1：全量候选快速精确评估
  const stage1 = []
  for (const hid of available) {
    const evalRes = evaluateComp([...myPicks, hid], enemyPicks, stateInfo, index, {
      candidateId: hid,
    })
    const urgency = computePickUrgency(hid, stateInfo, index)
    const jitter =
      (detHash01(
        `${stateInfo.seed}|${stateInfo.seriesIndex}|g${stateInfo.gameNumber}|s${stateInfo.stepIndex}|${stateInfo.mySide}|pick|${hid}`
      ) -
        0.5) *
      0.34

    stage1.push({
      heroId: hid,
      evalRes,
      urgency,
      jitter,
      immScore: evalRes.total + urgency + jitter,
    })
  }

  stage1.sort((a, b) => b.immScore - a.immScore)

  // 阶段 2：若本手选完仍未满 5 人，对 Top 候选做 5 人完备阵容前瞻推演
  const needRollout = myPicks.length < 4
  let finalCandidates = stage1

  if (needRollout) {
    // 为每个分路预构建前 5 强 + 前排/开团/保排功能位候选池（非游走路优先非主路游走，避免推演漏掉正经功能位）
    const laneTopPool = new Map()
    for (const l of LANES) {
      const list = (laneHeroLists.get(l) || []).filter((id) => stateInfo.availableSet.has(id))
      const chosen = new Set(list.slice(0, 5))
      const funcSorted = list
        .slice(5, 22)
        .filter((id) => l === 5 || profiles.get(id)?.primaryLane !== 5)
        .map((id) => {
          const p = profiles.get(id)
          return {
            id,
            s: p ? p.front * 1.4 + p.engage * 1.3 + p.peel * 1.2 + p.basePower * 0.08 : 0,
          }
        })
        .sort((a, b) => b.s - a.s)
      for (const x of funcSorted.slice(0, 2)) chosen.add(x.id)
      laneTopPool.set(l, Array.from(chosen))
    }

    // 精选 Top 14 候选（同时确保每个我方空缺分路至少保送前 2 名，不遗漏关键补位）
    const topSet = new Set()
    const toExpand = []
    for (const item of stage1.slice(0, 12)) {
      topSet.add(item.heroId)
      toExpand.push(item)
    }
    for (const l of stateInfo.myLaneInfo.openLanes) {
      let added = 0
      for (const item of stage1) {
        if (added >= 2) break
        const p = profiles.get(item.heroId)
        if (p && p.laneSet.has(l) && !topSet.has(item.heroId)) {
          topSet.add(item.heroId)
          toExpand.push(item)
          added++
        }
      }
    }

    const immWeight = myPicks.length === 0 ? 0.56 : myPicks.length === 1 ? 0.52 : myPicks.length === 2 ? 0.48 : 0.44
    const projWeight = 1 - immWeight

    finalCandidates = toExpand.map((item) => {
      const proj = projectBestCompletion([...myPicks, item.heroId], stateInfo, index, laneTopPool)
      const blended = item.immScore * immWeight + (proj.total + item.urgency * 0.65) * projWeight + item.jitter * 0.2
      return {
        ...item,
        projEval: proj,
        finalScore: blended,
      }
    })
    finalCandidates.sort((a, b) => b.finalScore - a.finalScore)
  } else {
    finalCandidates = stage1.slice(0, 10).map((item) => ({
      ...item,
      finalScore: item.immScore,
    }))
  }

  const best = finalCandidates[0]
  const chosenId = best.heroId
  const chosenProfile = profiles.get(chosenId)
  const reason = buildPickReason(
    chosenId,
    best.evalRes,
    prevEval?.metrics,
    stateInfo,
    index,
    false
  )

  const shortlist = finalCandidates.slice(0, 5).map((item) => {
    const p = profiles.get(item.heroId)
    const laneId = item.evalRes.laneInfo.heroToLane.get(item.heroId) || p?.primaryLane || 1
    const reasons = []
    if (p) reasons.push(`${p.tier} 级${LANE_NAMES[laneId]}`)
    const combo = item.evalRes.completedCombos.find((c) => c.ids.includes(item.heroId))
    if (combo) reasons.push(`联动：${combo.name}`)
    const counter = item.evalRes.countersHit.find((r) => r.counterSet.has(item.heroId))
    if (counter) reasons.push(`反制：${counter.tag}`)
    if (item.urgency >= 2.2) reasons.push('高优先抢选/拆体系')
    if (p && p.front >= 2 && (prevEval?.metrics?.frontSum || 0) < 6) reasons.push('补强前排坦度')
    if (p && p.engage >= 2 && (prevEval?.metrics?.engageSum || 0) < 3) reasons.push('补足开团先手')
    if (reasons.length < 2) reasons.push(`契合${item.evalRes.style.label}`)

    return {
      heroId: item.heroId,
      name: p?.name || '',
      lane: LANE_NAMES[laneId],
      score: round1(item.finalScore),
      reasons: reasons.slice(0, 3),
      lineup: combo ? combo.name : item.evalRes.style.label,
      banImpact: null,
      banTarget: null,
    }
  })

  return {
    heroId: chosenId,
    heroName: chosenProfile?.name || '',
    reason,
    style: best.evalRes.style,
    shortlist,
  }
}

/**
 * 计算某方在各分路上的可用池断层（Top1 与 Top2/Top3 的战力落差）
 */
function computeLaneCliffs(stateInfo, index, excludeSet, excludeGroups) {
  const cliffs = new Map()
  for (const lane of LANES) {
    const list = []
    for (const hid of index.laneHeroLists.get(lane) || []) {
      if (!stateInfo.availableSet.has(hid)) continue
      if (excludeSet && excludeSet.has(hid)) continue
      const p = index.profiles.get(hid)
      if (!p) continue
      if (excludeGroups && p.pickGroup && excludeGroups.has(p.pickGroup)) continue
      list.push({ id: hid, power: p.basePower, tierRank: p.tierRank })
      if (list.length >= 4) break
    }
    const top1 = list[0]?.power || 40
    const top2 = list[1]?.power || 35
    const top3 = list[2]?.power || 32
    cliffs.set(lane, {
      topIds: list.map((x) => x.id),
      top1,
      drop12: Math.max(0, top1 - top2),
      drop13: Math.max(0, top1 - top3),
      highTierCount: list.filter((x) => x.tierRank >= 4).length,
    })
  }
  return cliffs
}

/** 构造禁人自然中文理由（20-60 字） */
function buildBanReason(item, stateInfo, index) {
  const p = index.profiles.get(item.heroId)
  const name = p?.name || `英雄${item.heroId}`
  const parts = []

  if (item.protectScore >= 10) {
    parts.push(`封锁${name}保护我方已选核心`)
    if (item.protectTag) parts.push(`防其${item.protectTag}克制`)
  } else if (item.comboDenyScore >= 9) {
    parts.push(`禁掉${name}拆散对手「${item.comboDenyName}」联动`)
  } else if (item.chokeScore >= 7 && item.chokeLane) {
    parts.push(`二段针对卡对手${LANE_NAMES[item.chokeLane]}池，封锁${p?.tier || ''}${name}`)
  } else if (stateInfo.enemyPicks.length === 0) {
    parts.push(
      stateInfo.mySide === 'red'
        ? `红方一阶段封锁版本${p?.tier || ''}强点${name}，限制蓝方一抢`
        : `蓝方一阶段封锁${p?.tier || ''}高威胁${name}，压缩对手体系`
    )
  } else {
    parts.push(`封锁${p?.tier || ''}高威胁${name}，削弱对手阵容成型`)
  }

  if (item.gapFillScore >= 4.5 && parts.length < 2) {
    parts.push('断其前排/开团关键拼图')
  } else if (item.chokeLane && parts.length < 2) {
    parts.push(`精准打击对手${LANE_NAMES[item.chokeLane]}空缺`)
  }

  let text = `${parts.slice(0, 2).join('，')}。`
  if (text.length < 20) {
    text = `${parts.slice(0, 2).join('，')}，最大化限制对手战术选择。`
  }
  if (text.length > 60) {
    text = `${text.slice(0, 57)}...`
  }
  return text
}

/** 禁人主决策（Phase 1 封版本 + Phase 2 精准卡池 / 拆联动 / 护核心） */
function decideBan(stateInfo, index) {
  const { profiles } = index
  const { available, myPicks, enemyPicks, myLaneInfo, enemyLaneInfo } = stateInfo

  if (available.length <= 1) {
    const hid = available[0]
    const p = profiles.get(hid)
    return {
      heroId: hid,
      heroName: p?.name || '',
      reason: `当前仅剩${p?.name || hid}可禁，顺位执行本手禁人。`,
      style: {
        key: 'balanced-control',
        label: '均衡运营',
        summary: '依据局势执行常规禁人。',
      },
      shortlist: [
        {
          heroId: hid,
          name: p?.name || '',
          lane: LANE_NAMES[p?.primaryLane || 1],
          score: round1(p?.basePower || 50),
          reasons: ['唯一合法候选'],
          lineup: null,
          banImpact: 10,
          banTarget: '常规封锁',
        },
      ],
    }
  }

  const isPhase2 = enemyPicks.length >= 2 || myPicks.length >= 2
  const enemyExclude = stateInfo.enemyUsedConfidence >= 0.7 ? stateInfo.enemyUsedSet : null
  const enemyCliffs = computeLaneCliffs(stateInfo, index, enemyExclude, stateInfo.enemyPickGroups)
  const myCliffs = computeLaneCliffs(stateInfo, index, null, stateInfo.myPickGroups)

  // 评估敌方当前已选阵容缺口（用于判断禁掉某英雄是否直击敌方软肋）
  let eFront = 0
  let eEngage = 0
  let ePeel = 0
  let ePhys = 0
  let eMagic = 0
  let eSquishy = 0
  for (const eid of enemyPicks) {
    const ep = profiles.get(eid)
    if (!ep) continue
    eFront += ep.front
    eEngage += ep.engage
    ePeel += ep.peel
    if (ep.damage === 'phys') ePhys++
    else if (ep.damage === 'magic') eMagic++
    if (ep.isSquishyCarry) eSquishy++
  }

  // 评估我方当前已选阵容特征（用于识别护核需求与当前风格）
  const myCompEval =
    myPicks.length > 0 ? evaluateComp(myPicks, enemyPicks, stateInfo, index) : null
  const myStyle = myCompEval?.style || {
    key: 'balanced-control',
    label: '均衡运营',
    summary: '先手限制版本强点与对手体系，保留多套阵容后手变化。',
  }

  // 蓝方一阶段留牌：识别蓝方自己最想 B1 抢的顶级英雄，若有 2+ 个 T0 可选则略微避开禁掉自己的头号 B1 目标
  let blueTopB1Target = null
  if (!isPhase2 && stateInfo.mySide === 'blue') {
    const topTargets = available
      .map((id) => profiles.get(id))
      .filter((p) => p && p.tierRank >= 4)
      .sort((a, b) => b.basePower - a.basePower)
    if (topTargets.length >= 2) {
      blueTopB1Target = topTargets[0].id
    }
  }

  const myPickSet = new Set(myPicks)
  const enemyPickSet = new Set(enemyPicks)
  const scored = []

  for (const hid of available) {
    const p = profiles.get(hid)
    if (!p) continue

    // 1. 敌方可用性判定：
    // (a) 本局对手已选过同 pickGroup 英雄（如元流之子任一形态）-> 对手必不可能再选该组其他形态，绝不浪费 Ban 位
    // (b) 全局 BP 前局敌方已用过该英雄 -> 降低禁选价值避免浪费 Ban 位
    const enemyGroupLocked = Boolean(p.pickGroup && stateInfo.enemyPickGroups.has(p.pickGroup))
    const enemyAlreadyUsed =
      stateInfo.mode === 'global' &&
      !stateInfo.isPeak &&
      stateInfo.enemyUsedConfidence >= 0.7 &&
      stateInfo.enemyUsedSet.has(hid)

    // 计算敌方空缺分路适配权重（若已同组锁定则敌方无法选取，适配权重置 0）
    let enemyOpenFit = 0
    let bestChokeLane = null
    let chokeScore = 0

    if (!enemyGroupLocked) {
      for (const l of p.laneIds) {
        const w = enemyLaneInfo.openWeights.get(l) || 0
        if (w > enemyOpenFit) enemyOpenFit = w
        if (w > 0 && isPhase2) {
          const cliff = enemyCliffs.get(l)
          if (cliff) {
            const rankIdx = cliff.topIds.indexOf(hid)
            let localChoke = 0
            if (rankIdx === 0) {
              localChoke = 6.5 + Math.min(8.5, cliff.drop12 * 0.55 + cliff.drop13 * 0.25)
              if (cliff.highTierCount <= 2) localChoke += 3.2
            } else if (rankIdx === 1) {
              localChoke = 3.2 + Math.min(5.0, cliff.drop13 * 0.35)
            }
            localChoke *= w
            if (localChoke > chokeScore) {
              chokeScore = localChoke
              bestChokeLane = l
            }
          }
        }
      }
    }

    // 2. 基础版本威胁分
    let metaThreat = (p.basePower - 45) * 0.72
    if (!isPhase2) {
      // 一阶段：红方更急需封锁版本 T0/T0.5 先手怪，蓝方略微保留自己的 B1 目标
      if (stateInfo.mySide === 'red' && p.tierRank >= 4) {
        metaThreat += p.tierRank === 5 ? 8.5 : 4.2
      } else if (stateInfo.mySide === 'blue' && hid === blueTopB1Target) {
        metaThreat -= 7.5
      }
      if (p.flexCount >= 2 && p.tierRank >= 4) {
        metaThreat += 2.2 // 封锁版本顶级摇摆位
      }
    } else {
      // 二阶段：若敌方已锁死该英雄的所有分路，则威胁大幅衰减
      if (enemyOpenFit === 0) {
        metaThreat = metaThreat * 0.12 - 28
      } else {
        metaThreat *= 0.45 + 0.55 * enemyOpenFit
      }
    }

    // 3. 保护我方已选核心（封锁天克我方已选英雄的强反制位）
    let protectScore = 0
    let protectTag = ''
    if (myPicks.length > 0 && enemyOpenFit > 0) {
      for (const r of p.countersGiven) {
        let hitCount = 0
        for (const mid of myPicks) {
          if (r.targetSet.has(mid)) hitCount++
        }
        if (hitCount > 0) {
          const val = (r.tier === 'hard' ? 21.5 : 10.0) + (hitCount - 1) * 5.0
          if (val > protectScore) {
            protectScore = val
            protectTag = r.tag
          } else {
            protectScore += val * 0.35
          }
        }
      }
      // 宏观护核：我方有脆皮且缺保排，对手空位高突进刺客威胁大
      if (
        myCompEval &&
        myCompEval.metrics.peelSum < 2 &&
        myPicks.some((id) => profiles.get(id)?.isSquishyCarry) &&
        p.flank >= 2 &&
        p.burst >= 2
      ) {
        protectScore += 4.5
      }
      protectScore *= 0.35 + 0.65 * enemyOpenFit
    }

    // 4. 拆对手强协同联动
    let comboDenyScore = 0
    let comboDenyName = ''
    if (enemyPicks.length > 0 && enemyOpenFit > 0) {
      for (const c of p.combos) {
        const partnerInEnemy = c.ids.some((cid) => cid !== hid && enemyPickSet.has(cid))
        if (partnerInEnemy) {
          const val = c.tier === 'strong' ? 16.5 : 8.2
          if (val > comboDenyScore) {
            comboDenyScore = val
            comboDenyName = c.name
          } else {
            comboDenyScore += val * 0.3
          }
        }
      }
      comboDenyScore *= 0.4 + 0.6 * enemyOpenFit
    }

    // 5. 断敌方阵容结构缺口（如敌方 3 手无前排/无开团/纯物理缺法伤）
    let gapFillScore = 0
    if (isPhase2 && enemyOpenFit > 0) {
      if (eFront < 3 && p.front >= 2) gapFillScore += 4.8
      if (eEngage < 2 && p.engage >= 2) gapFillScore += 4.2
      if (eSquishy >= 1 && ePeel < 1 && p.peel >= 2) gapFillScore += 3.8
      if (ePhys >= 3 && eMagic === 0 && p.damage === 'magic') gapFillScore += 4.0
      if (eMagic >= 3 && ePhys === 0 && p.damage === 'phys') gapFillScore += 4.0
      gapFillScore *= enemyOpenFit
    }

    // 6. 防误伤己方：若此英雄是己方薄弱空缺分路的唯一顶级选择，且非天克我方核心，则避免自断后路
    let selfHarmPenalty = 0
    if (isPhase2 && protectScore < 12) {
      for (const l of p.laneIds) {
        const myW = myLaneInfo.openWeights.get(l) || 0
        if (myW <= 0) continue
        const myCliff = myCliffs.get(l)
        if (myCliff && myCliff.topIds[0] === hid && myCliff.drop12 >= 8) {
          // 如果它对我方有强协同，误伤更痛
          const myComboPartner = p.combos.some(
            (c) => c.tier === 'strong' && c.ids.some((cid) => cid !== hid && myPickSet.has(cid))
          )
          selfHarmPenalty = Math.max(
            selfHarmPenalty,
            (enemyOpenFit < 0.5 ? 12.0 : 5.5) + (myComboPartner ? 4.5 : 0)
          )
        }
      }
    }

    const usedPenalty = (enemyAlreadyUsed ? 18.0 : 0) + (enemyGroupLocked ? 65.0 : 0)
    const jitter =
      (detHash01(
        `${stateInfo.seed}|${stateInfo.seriesIndex}|g${stateInfo.gameNumber}|s${stateInfo.stepIndex}|${stateInfo.mySide}|ban|${hid}`
      ) -
        0.5) *
      0.34

    const total =
      45 +
      metaThreat +
      chokeScore +
      protectScore +
      comboDenyScore +
      gapFillScore -
      selfHarmPenalty -
      usedPenalty +
      jitter

    let banTarget = '版本强点'
    if (protectScore >= 10) banTarget = '保护我方核心'
    else if (comboDenyScore >= 9) banTarget = `拆「${comboDenyName}」联动`
    else if (chokeScore >= 7 && bestChokeLane) banTarget = `卡对手${LANE_NAMES[bestChokeLane]}`
    else if (gapFillScore >= 4.5) banTarget = '断敌方阵容闭环'

    scored.push({
      heroId: hid,
      total,
      metaThreat,
      chokeScore,
      chokeLane: bestChokeLane,
      protectScore,
      protectTag,
      comboDenyScore,
      comboDenyName,
      gapFillScore,
      banTarget,
    })
  }

  scored.sort((a, b) => b.total - a.total)
  const best = scored[0]
  const bestProfile = profiles.get(best.heroId)

  const shortlist = scored.slice(0, 5).map((item) => {
    const p = profiles.get(item.heroId)
    const reasons = []
    if (p) reasons.push(`${p.tier} 级${LANE_NAMES[p.primaryLane]}`)
    if (item.protectScore >= 10) reasons.push(`护核：防${item.protectTag || '硬克制'}`)
    if (item.comboDenyScore >= 9) reasons.push(`拆联动：${item.comboDenyName}`)
    if (item.chokeScore >= 6 && item.chokeLane) {
      reasons.push(`卡${LANE_NAMES[item.chokeLane]}池断层`)
    }
    if (item.gapFillScore >= 4.5) reasons.push('断敌方关键功能位')
    if (reasons.length < 2) reasons.push('版本高优先级封锁')

    return {
      heroId: item.heroId,
      name: p?.name || '',
      lane: LANE_NAMES[item.chokeLane || p?.primaryLane || 1],
      score: round1(item.total),
      reasons: reasons.slice(0, 3),
      lineup: null,
      banImpact: round1(clamp((item.total - 40) * 1.4, 5, 99)),
      banTarget: item.banTarget,
    }
  })

  return {
    heroId: best.heroId,
    heroName: bestProfile?.name || '',
    reason: buildBanReason(best, stateInfo, index),
    style: myStyle,
    shortlist,
  }
}

export function createCoach(context) {
  const index = buildIndex(context)

  return {
    id: 'gemini',
    name: '老林（Gemini Neon）',
    tagline: '五路推演 · 精准卡池 · 全局留牌',

    decide(draftState) {
      const available = Array.isArray(draftState?.available) ? draftState.available : []
      if (available.length === 0) {
        throw new Error('draftState.available is empty')
      }

      const stateInfo = analyzeDraftState(draftState, index)
      const result =
        stateInfo.actionType === 'ban'
          ? decideBan(stateInfo, index)
          : decidePick(stateInfo, index)

      // 终极安全校验：确保返回 heroId 严格在 draftState.available 中
      if (!stateInfo.availableSet.has(result.heroId)) {
        const fallbackId = available[0]
        const fp = index.profiles.get(fallbackId)
        return {
          heroId: fallbackId,
          heroName: fp?.name || '',
          reason: `根据当前可用英雄池，稳妥锁定${fp?.name || fallbackId}以推进本局 BP 节奏。`,
          style: result.style || {
            key: 'balanced-control',
            label: '均衡运营',
            summary: '稳健完成五路配置。',
          },
          shortlist: result.shortlist || [],
        }
      }

      return result
    },
  }
}

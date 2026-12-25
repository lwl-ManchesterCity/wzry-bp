/**
 * 100% 本地纯算法复盘引擎（零 LLM、零网络依赖、毫秒级出报告）
 *
 * 复用全套硬指标计算（八维雷达、五轴对位、逐路对位、七项体系闭环度、
 * 三条胜利路径、组合协同与结构、KPL 版本强度），并基于这些事实块
 * 确定性合成综合判断、双方优劣势、关键对位与获胜条件。
 */

import { compareComposition, judgeComposition, metaUsagePolicy } from './composition.mjs'
import { createBpStrategyEngine } from './bp-strategy.mjs'
import { AXIS_LABEL } from './matchup.mjs'
import { RADAR_KEYS } from './synergy.mjs'

const clamp = (v, min, max) => Math.max(min, Math.min(max, v))

const PHASE_COPY_FIGHT = {
  early: '前期强势（0–8 分钟）：优先抢中线权与河道资源，趁对手发育未成型前主动入侵野区提速滚雪球。',
  mid: '中期发力（8–15 分钟）：围绕主宰/暴君团战与中外塔争夺打节奏，抓住核心两件套窗口奠定胜势。',
  late: '中后期大核（15 分钟+）：前期稳住视野与兵线发育、减少无谓接团，拖到核心三件套成型后正面接管团战。',
  balanced: '全期均衡衔接：前、中、后期均有发力点，根据对手强势期灵活选择提速逼团或稳守反打。',
}

const PHASE_COPY_SKIRMISH = {
  early: '前期强势（0–8 分钟）：优先抢边中线权与小规模节奏，尽量避免无优势正面 5v5 硬碰硬。',
  mid: '中期发力（8–15 分钟）：围绕转线运营、视野拉扯与局部以多打少寻找突破口，避免正面硬接团。',
  late: '中后期大核（15 分钟+）：前期稳住视野与兵线发育，后期依托拉扯、保核反打或抓对手失误破局，切忌正面硬拼。',
  balanced: '全期均衡衔接：前、中、后期以稳健控线、视野运营与局部反打为主，避开正面硬碰硬。',
}

function summarizeTeam({ side, name, oppName, synergy, closure, axes, meta, oppClosure, offRoleCount = 0 }) {
  const isBlue = side === 'blue'
  const strengths = []
  const weaknesses = []

  // 1. 强协同与结构长板
  for (const combo of synergy.combos.filter((c) => c.tier === 'strong').slice(0, 2)) {
    strengths.push(`成型强协同「${combo.name}」（${combo.heroes.join(' + ')}）：${combo.mechanism}`)
  }
  for (const f of synergy.findings.filter((x) => x.level === 'strong').slice(0, 2)) {
    strengths.push(`${f.title}：${f.detail}`)
  }

  // 2. 五轴领先项
  const leadingAxes = Object.entries(AXIS_LABEL)
    .map(([key, label]) => ({
      label,
      lead: isBlue ? axes[key].diff : -axes[key].diff,
      score: isBlue ? axes[key].blue : axes[key].red,
    }))
    .filter((a) => a.lead >= 7)
    .sort((a, b) => b.lead - a.lead)
  if (leadingAxes.length) {
    const top = leadingAxes[0]
    strengths.push(`${top.label}明显占优（${top.score} 分，领先 ${top.lead} 分）`)
  }
  if (meta.avg !== null && meta.avg >= 68) {
    strengths.push(`版本强度在线（均分 ${meta.avg}），英雄个体容错较高`)
  }
  if (!strengths.length) {
    strengths.push(
      closure.passed <= 3
        ? `阵容缺乏明显结构长板（体系闭环仅 ${closure.passed}/${closure.total}），主要依赖个体操作与局部抓失误`
        : `整体结构相对均衡（体系闭环 ${closure.passed}/${closure.total}），具备多点发力空间`,
    )
  }

  // 3. 短板与缺口
  if (closure.missing.length) {
    weaknesses.push(`体系闭环存在缺口：缺 ${closure.missing.join('、')}（${closure.passed}/${closure.total} · ${closure.tierLabel}）`)
  }
  for (const f of synergy.findings.filter((x) => x.level === 'weak').slice(0, 2)) {
    weaknesses.push(`${f.title}：${f.detail}`)
  }
  for (const b of synergy.broken.slice(0, 1)) {
    weaknesses.push(`原定「${b.name}」因 ${b.missing} 被禁而未能成型`)
  }
  const blockedPaths = (closure.paths?.paths || []).filter((p) => p.status === 'blocked')
  if (blockedPaths.length) {
    const selfBlocked = blockedPaths.every((p) => String(p.detail || '').startsWith('自身条件不足'))
    weaknesses.push(
      `${blockedPaths.map((p) => p.label).join('、')}路径${selfBlocked ? '因自身条件不足' : '受阵容结构与对手克制影响'}难以直接执行`,
    )
  }
  if (!weaknesses.length) {
    weaknesses.push('阵容七项闭环齐全，容错较高，需防范对手针对性避战拉扯')
  }

  // 4. 强势期与推荐打法（统一路径与错位约束状态机，杜绝内部逻辑打架）
  const phaseCount = synergy.structure.phaseCount || { early: 0, mid: 0, late: 0 }
  const earlyN = phaseCount.early || 0
  const midN = phaseCount.mid || 0
  const lateN = phaseCount.late || 0
  let dominantPhase = 'balanced'
  if (earlyN >= 2 && earlyN >= lateN + 1 && midN <= 3) dominantPhase = 'early'
  else if (lateN >= 2 && lateN >= earlyN + 1 && midN <= 3) dominantPhase = 'late'
  else if (midN >= 3) dominantPhase = 'mid'
  else if (earlyN > lateN) dominantPhase = 'early'
  else if (lateN > earlyN) dominantPhase = 'late'

  const allPaths = closure.paths?.paths || []
  const openPaths = allPaths.filter((p) => p.status === 'open')
  const contestedPaths = allPaths.filter((p) => p.status === 'contested')
  const teamfightPath = allPaths.find((p) => p.key === 'teamfight')
  const siegePath = allPaths.find((p) => p.key === 'siege')
  const pickPath = allPaths.find((p) => p.key === 'pick')
  const usableCount = openPaths.length + contestedPaths.length
  const canFightFront = teamfightPath?.status !== 'blocked' && offRoleCount < 2

  const keyTiming = `${(canFightFront ? PHASE_COPY_FIGHT : PHASE_COPY_SKIRMISH)[dominantPhase]}（前${earlyN}/中${midN}/后${lateN}）`

  const gameplan = []
  if (offRoleCount >= 2) {
    // 严重分路错位：全部建议统一围绕调整落位与守线避战，不与提速逼团自相矛盾
    gameplan.push(`当前存在 ${offRoleCount} 人分路错位，建议优先调整至主/副路落位，实战中以守线发育避战为主`)
    gameplan.push('错位状态下对线与野区节奏吃紧，尽量避开关键资源团正面硬拼，以换资源和防守反打过渡')
    gameplan.push('待核心装备成型或对手强开脱节后，再寻找局部以多打少的反击窗口')
  } else if (usableCount === 0) {
    // 三条进攻路径全部封死：全部建议统一围绕防守反打与守线拖节奏
    gameplan.push('三条进攻路径均受限，建议以防守反打、守线发育和等待对手先手失误为主')
    gameplan.push('优先保住中路兵线与河道防守视野，避免在无优势地形主动开团或强行抓单')
    gameplan.push('依托防御塔与高地地形拖延节奏，抓对手冲阵脱节或技能真空期反打')
  } else {
    if (openPaths.length) {
      for (const p of openPaths.slice(0, 2)) {
        gameplan.push(`优先执行「${p.label}」胜利路径：${p.detail}`)
      }
    } else if (contestedPaths.length) {
      const topC = contestedPaths[0]
      gameplan.push(`核心突破口在于「${topC.label}」（受制状态）：${topC.detail}`)
    }

    if (gameplan.length < 3) {
      if (oppClosure.missing.length) {
        gameplan.push(
          canFightFront
            ? `针对${oppName}「缺${oppClosure.missing[0]}」的短板，在关键资源团果断提速施压`
            : `针对${oppName}「缺${oppClosure.missing[0]}」的短板，通过转线运营与视野拉扯持续施压`,
        )
      } else {
        gameplan.push(`围绕${name}的强势期控好河道视野与中线权，稳步推进外塔`)
      }
    }

    if (gameplan.length < 3) {
      if (teamfightPath?.status === 'open') {
        gameplan.push('正面团战路径畅通，可围绕主宰/暴君与视野主动逼团扩大优势')
      } else if (closure.passed >= 6 && teamfightPath?.status === 'contested') {
        gameplan.push('正面 5v5 具备一战之力，抢占先手视野后可围绕关键龙团决胜')
      } else if (pickPath?.status !== 'blocked') {
        gameplan.push('尽量避开纯正面硬碰硬，通过转线牵制与局部抓单创造突破口')
      } else if (siegePath?.status !== 'blocked') {
        gameplan.push('避开正面强开与盲目抓单，围绕中线权与龙兵稳步推进磨塔')
      } else {
        gameplan.push(`利用${leadingAxes[0]?.label || '局部节奏'}寻找小规模人数差，稳扎稳打积累优势`)
      }
    }
  }

  return {
    strengths: strengths.slice(0, 4),
    weaknesses: weaknesses.slice(0, 4),
    keyTiming,
    gameplan: gameplan.slice(0, 3),
  }
}

export function createLocalReviewEngine({
  heroMap,
  kplStats,
  synergyEngine,
  matchupModel,
  metaModel,
  counterEngine = null,
  chemistryEngine = null,
  bpStrategyEngine = null,
}) {
  const bpStrategy = bpStrategyEngine || createBpStrategyEngine({ heroMap, metaModel, counterEngine })
  function pickStats(heroIds) {
    return heroIds.map((id) => {
      const hero = heroMap.get(Number(id))
      const stat = kplStats?.heroes?.[String(id)]
      return {
        heroId: Number(id),
        name: hero?.name || `英雄${id}`,
        job: hero?.title || '',
        lane: stat?.lane || '',
        games: stat?.games ?? 0,
        winRate: stat?.games ? Number(stat.winRate) : null,
      }
    })
  }

  function review(snapshot) {
    const actions = snapshot?.currentGame?.actions || []
    const bluePicks = actions.filter((a) => a.side === 'blue' && a.type === 'pick').map((a) => Number(a.heroId))
    const redPicks = actions.filter((a) => a.side === 'red' && a.type === 'pick').map((a) => Number(a.heroId))
    const allBans = actions.filter((a) => a.type === 'ban').map((a) => Number(a.heroId))
    const blueName = snapshot?.blueName || '蓝色方'
    const redName = snapshot?.redName || '红色方'

    // 1. 组合协同 + 结构 + 八维雷达（全局 BP 下，对手前局已用的废 Ban 不计入「拆组合」）
    const isPeak = Boolean(snapshot?.currentGame?.isPeak)
    const isGlobalSeries = !isPeak && snapshot?.settings?.mode === 'global' && Number(snapshot?.settings?.format || 1) > 1
    const groupOf = (id) => heroMap.get(Number(id))?.pickGroup || `hero-${id}`
    const prevGames = snapshot?.previousGames || []
    const prevBlueGroups = isGlobalSeries
      ? new Set(prevGames.filter((g) => !g?.isPeak).flatMap((g) => (g.actions || []).filter((a) => a.side === 'blue' && a.type === 'pick').map((a) => groupOf(a.heroId))))
      : null
    const prevRedGroups = isGlobalSeries
      ? new Set(prevGames.filter((g) => !g?.isPeak).flatMap((g) => (g.actions || []).filter((a) => a.side === 'red' && a.type === 'pick').map((a) => groupOf(a.heroId))))
      : null

    const blueBans = actions.filter((a) => a.side === 'blue' && a.type === 'ban').map((a) => Number(a.heroId))
    const redBans = actions.filter((a) => a.side === 'red' && a.type === 'ban').map((a) => Number(a.heroId))
    const effectiveRedBans = prevBlueGroups ? redBans.filter((id) => !prevBlueGroups.has(groupOf(id))) : redBans
    const effectiveBlueBans = prevRedGroups ? blueBans.filter((id) => !prevRedGroups.has(groupOf(id))) : blueBans
    const blueSynergy = synergyEngine.analyzeTeam(bluePicks, effectiveRedBans)
    const redSynergy = synergyEngine.analyzeTeam(redPicks, effectiveBlueBans)
    const crossNotes = synergyEngine.compareSides(blueSynergy, redSynergy)
      .map((n) => n.replace(/蓝方/g, blueName).replace(/红方/g, redName))
    const blueRadar = synergyEngine.radarProfile(bluePicks)
    const redRadar = synergyEngine.radarProfile(redPicks)
    const synergyMatchup = { blue: blueSynergy, red: redSynergy, crossNotes }
    const radar = {
      axes: RADAR_KEYS.map((key, index) => ({
        key,
        blueRaw: blueRadar.raw[index] ?? 0,
        redRaw: redRadar.raw[index] ?? 0,
        bluePct: blueRadar.pct[index] ?? 0,
        redPct: redRadar.pct[index] ?? 0,
      })),
    }

    // 2. 五轴对局模型 + 逐路对位
    const lineupInput = snapshot?.lineups || {}
    const axes = matchupModel.compareAxes(bluePicks, redPicks)
    const lanes = matchupModel.laneMatchups(bluePicks, redPicks, lineupInput.blue || null, lineupInput.red || null)
    const axisNotes = matchupModel.axisNotes(axes, blueName, redName)
    const matchup = { axes, lanes, notes: axisNotes }

    // 提取实际落位（laneId -> heroId），供化学反应双游走中路摇摆精确判定
    const toAssignedMap = (picks, manual) => {
      const res = matchupModel.assignLanes(picks, manual)
      const map = {}
      for (const [laneId, item] of res.slots.entries()) map[laneId] = item.id
      return map
    }
    const blueAssignedLanes = toAssignedMap(bluePicks, lineupInput.blue || null)
    const redAssignedLanes = toAssignedMap(redPicks, lineupInput.red || null)

    // 3. 体系闭环度 + 胜利路径
    const blueClosure = judgeComposition(blueSynergy, redSynergy)
    const redClosure = judgeComposition(redSynergy, blueSynergy)
    const closureCompare = compareComposition(blueClosure, redClosure, blueName, redName)

    // 4. 版本强度、机制硬克制 & 化学反应（经济分配 + 手长风筝）
    const metaCompare = metaModel.compare(bluePicks, redPicks)
    const blueMeta = metaCompare.blue
    const redMeta = metaCompare.red
    const baseMetaPolicy = metaUsagePolicy(Math.abs(closureCompare.gap || 0), metaCompare.sampleReady)
    const metaPolicy = metaCompare.fused
      ? {
        ...baseMetaPolicy,
        diagnosticOnly: false,
        text: '版本强度以巅峰赛与主流博主梯度共识为主基准（KPL 职业胜率作轻量微调），在综合胜率中占约 20% 权重。',
      }
      : baseMetaPolicy
    const counters = counterEngine
      ? counterEngine.analyze(bluePicks, redPicks)
      : { blueHits: [], redHits: [], blueScore: 0, redScore: 0, diff: 0 }
    const chemistry = chemistryEngine
      ? chemistryEngine.analyze(bluePicks, redPicks, { blueLanes: blueAssignedLanes, redLanes: redAssignedLanes })
      : { blue: { economyScore: 0, economyStatus: 'balanced', economyNote: '' }, red: { economyScore: 0, economyStatus: 'balanced', economyNote: '' }, economyDiff: 0, kiteEdge: 0, kiteWinner: null, kiteNote: '', totalDiff: 0 }
    const bpStrategyResult = bpStrategy.analyze({
      bluePicks,
      redPicks,
      blueBans,
      redBans,
      actions,
      blueSynergy,
      redSynergy,
      previousGames: prevGames,
      settings: snapshot?.settings || {},
      isPeak,
      blueName,
      redName,
    })

    // 5. 四维唯一裁判公式（体系 30% / 跨队克制协同与化学反应 25% / 五轴与逐路对位 25% / 版本强度 20%）
    const UNPLAYED_META_BASELINE = 32
    const effectiveMetaAvg = (metaTeam) => {
      if (!metaTeam?.members?.length) return 50
      const total = metaTeam.members.reduce(
        (sum, m) => sum + (m.score === null ? UNPLAYED_META_BASELINE : m.score),
        0,
      )
      return total / metaTeam.members.length
    }
    const blueEffMeta = effectiveMetaAvg(blueMeta)
    const redEffMeta = effectiveMetaAvg(redMeta)
    const effMetaDiff = blueEffMeta - redEffMeta

    // 组合协同防刷分：精选强协同最多计 2 条；若多条强协同共享朵莉亚（159）同一大招刷新 CD，后续条目按 33% 备选价值折算
    const comboScoreOf = (teamSyn) => {
      const explicitList = teamSyn.combos.filter((c) => c.tier === 'strong' && c.source !== 'derived')
      let explicitScore = 0
      let explicitCount = 0
      let doliaUsed = false
      for (const c of explicitList) {
        if (explicitCount >= 2) break
        const usesDolia = (Array.isArray(c.heroIds) && c.heroIds.includes(159)) || (Array.isArray(c.heroes) && c.heroes.includes('朵莉亚'))
        if (usesDolia && doliaUsed) {
          explicitScore += 1.5
        } else {
          explicitScore += 4.5
          if (usesDolia) doliaUsed = true
        }
        explicitCount += 1
      }
      const derivedStrong = teamSyn.combos.filter((c) => c.tier === 'strong' && c.source === 'derived').length
      const conditional = Math.min(2, teamSyn.combos.filter((c) => c.tier !== 'strong').length)
      return explicitScore + Math.min(2, derivedStrong) * 2.5 + conditional * 1.0
    }
    const comboDiff = comboScoreOf(synergyMatchup.blue) - comboScoreOf(synergyMatchup.red)

    // 5a. 体系闭环支柱（连续平滑边际递减，消除 |diff|>=2 的悬崖跳变与暴力砍半）
    const closureDiff = blueClosure.passed - redClosure.passed
    const absClose = Math.abs(closureDiff)
    const smoothClosureMag = absClose === 0
      ? 0
      : absClose === 1
        ? 3.0
        : absClose === 2
          ? 5.8
          : 5.8 + (absClose - 2) * 2.3
    const pillarClosure = Math.sign(closureDiff) * smoothClosureMag

    // 5b. 跨队克制 + 协同 + 化学反应支柱（含 19 组机制克制、经济分配、连续手长风筝与 4 维风格相克）
    const pillarCounterSynergy = counters.diff * 1.05 + comboDiff * 0.50 + chemistry.totalDiff * 0.78

    // 5c. 五轴 + 逐路对位支柱（正式接入 matchup.lanes，含手动换路、同路克制与错位补位惩罚）
    const axesWeighted = (
      matchup.axes.teamfight.diff * 0.28
      + matchup.axes.lane.diff * 0.22
      + matchup.axes.skirmish.diff * 0.18
      + matchup.axes.rotate.diff * 0.17
      + matchup.axes.siege.diff * 0.15
    )
    const activeLanes = matchup.lanes.filter((l) => !l.vacant)
    const laneEdgeAvg = activeLanes.length
      ? activeLanes.reduce((sum, l) => sum + l.edge, 0) / activeLanes.length
      : 0
    // 分路错位惩罚：把英雄放到非主/副路或直接空缺分路，真实扣减对位胜率
    const laneRoleScore = (sideKey) => matchup.lanes.reduce((pen, l) => {
      const slot = l[sideKey]
      if (!slot) return pen - 3.5
      return slot.natural ? pen : pen - 2.2
    }, 0)
    const offRoleDiff = laneRoleScore('blue') - laneRoleScore('red')
    const pillarAxes = axesWeighted * 0.36 + laneEdgeAvg * 0.65 + offRoleDiff

    // 5d. 三源融合版本强度支柱（系数校准至实际方差贡献 ~20%；无梯度降级且样本不足时严格归零）
    const pillarMeta = (!metaCompare.fused && metaPolicy.diagnosticOnly) ? 0 : effMetaDiff * 0.34

    // 平滑 S 型曲线（tanh）映射至 [15, 85]：大差距平滑拉开层次、消灭 28/72 硬截断撞墙
    const toSmoothWinRate = (edge) => Math.round(50 + 35 * Math.tanh(edge / 44))
    const rawEdge = pillarClosure + pillarCounterSynergy + pillarAxes + pillarMeta

    const blueWinRate = toSmoothWinRate(rawEdge)
    const redWinRate = 100 - blueWinRate
    const favoredSide = Math.abs(blueWinRate - 50) <= 2 ? 'even' : blueWinRate > 50 ? 'blue' : 'red'
    const confidence = Math.abs(blueWinRate - 50) >= 10 ? '高' : Math.abs(blueWinRate - 50) >= 5 ? '中' : '低'

    // 前 / 中 / 后期三段节奏曲线（融合特殊机制英雄对发育/运营节点的加速修正）
    const computeTempoModifiers = (picks, chemSide, sideName) => {
      const set = new Set(picks.map(Number))
      let early = 0
      let mid = 0
      let late = 0
      const notes = []
      // 太乙真人（186）：被动加钱加速核心发育，让后期/高吃钱大核提前 2–3 分钟发力
      if (set.has(186) && ((chemSide?.highGoldCount || 0) >= 1 || (chemSide?.lateCount || 0) >= 1)) {
        mid += 3.8
        late += 1.8
        notes.push(`${sideName}携带太乙真人被动加钱，核心装备成型提前，中期（8–15m）提前进入发力期`)
      }
      // 大乔（191）：电梯回城与全图转线大幅加快前中期控图运营节奏
      if (set.has(191)) {
        early += 1.6
        mid += 3.5
        notes.push(`${sideName}拥有大乔电梯运营体系，前中期转线压塔与视野节奏显著提速`)
      }
      // 姜子牙（148）：封神突破等级上限，中后期属性成长占优
      if (set.has(148)) {
        mid += 1.8
        late += 3.2
        notes.push(`${sideName}拥有姜子牙封神机制，中后期等级与基础属性上限更高`)
      }
      // 朵莉亚（159）：刷新大招在中后期关键团战产生双倍技能质变
      if (set.has(159)) {
        mid += 2.2
        late += 2.8
        notes.push(`${sideName}朵莉亚大招刷新机制让中后期团战上限明显抬升`)
      }
      // 孙膑（118）：二技能群体加速与抬血，中后期拉扯团战强度跃升
      if (set.has(118)) {
        mid += 2.0
        late += 2.6
        notes.push(`${sideName}孙膑体系加速抬血，中后期拉扯与反打容错显著增强`)
      }
      // 裴擒虎（502）：一级双形态野区入侵与前期推塔节奏点
      if (set.has(502)) {
        early += 3.2
        notes.push(`${sideName}裴擒虎前期双形态抢节奏与入侵野区压迫力极强`)
      }
      return { early, mid, late, notes }
    }

    const blueTempo = computeTempoModifiers(bluePicks, chemistry.blue, blueName)
    const redTempo = computeTempoModifiers(redPicks, chemistry.red, redName)
    // 保留双方所有生效的特殊机制说明（不按蓝方截断，确保换边对称）
    const phaseNotes = [...blueTempo.notes, ...redTempo.notes]

    const bPhase = blueSynergy.structure.phaseCount || { early: 0, mid: 0, late: 0 }
    const rPhase = redSynergy.structure.phaseCount || { early: 0, mid: 0, late: 0 }
    // 后期 15m+ 去除前期入侵 tempoDiff，避免前期快攻重复继承到后期导致大后期阵容倒挂
    const lateStyleDiff = (chemistry.styleDiff || 0) - (chemistry.styleBreakdown?.tempoDiff || 0)
    const earlyDelta = (bPhase.early - rPhase.early) * 3.4 + (blueTempo.early - redTempo.early) + chemistry.economyDiff * 0.65 + chemistry.kiteEdge * 0.55 + (matchup.axes.lane.diff * 0.30 + matchup.axes.skirmish.diff * 0.24 + laneEdgeAvg * 0.65) + rawEdge * 0.36
    const midDelta = (bPhase.mid - rPhase.mid) * 2.4 + (blueTempo.mid - redTempo.mid) + chemistry.economyDiff * 0.8 + chemistry.kiteEdge * 0.6 + (chemistry.styleDiff || 0) * 0.5 + (matchup.axes.rotate.diff * 0.24 + matchup.axes.teamfight.diff * 0.24) + rawEdge * 0.62
    const lateDelta = (bPhase.late - rPhase.late) * 4.5 + (blueTempo.late - redTempo.late) + chemistry.kiteEdge * 0.55 + lateStyleDiff * 0.45 + (matchup.axes.teamfight.diff * 0.30 + matchup.axes.siege.diff * 0.20) + rawEdge * 0.42
    const phaseCurve = [
      { key: 'early', label: '前期 · 0–8m', blue: toSmoothWinRate(earlyDelta) },
      { key: 'mid', label: '中期 · 8–15m', blue: toSmoothWinRate(midDelta) },
      { key: 'late', label: '后期 · 15m+', blue: toSmoothWinRate(lateDelta) },
    ].map((pt) => ({ ...pt, red: 100 - pt.blue }))

    const leaderName = favoredSide === 'blue' ? blueName : favoredSide === 'red' ? redName : ''
    const loserName = favoredSide === 'blue' ? redName : favoredSide === 'red' ? blueName : ''
    const dir = favoredSide === 'blue' ? 1 : favoredSide === 'red' ? -1 : 0
    const summaryParts = []

    if (favoredSide === 'even') {
      summaryParts.push(`双方阵容整体势均力敌（体系闭环 ${blueName} ${blueClosure.passed}/${blueClosure.total} vs ${redName} ${redClosure.passed}/${redClosure.total}），胜负取决于前中期节奏执行与关键团战先手。`)
    } else {
      // 按实际四大支柱在胜方方向上的贡献排序，绝不再出现「胜方与描述支柱方向自相矛盾」
      const reasons = []
      if (pillarClosure * dir >= 2.8) {
        reasons.push(`体系闭环更完整（${blueName} ${blueClosure.passed}/${blueClosure.total} vs ${redName} ${redClosure.passed}/${redClosure.total}）`)
      }
      if (counters.diff * dir >= 2.5) {
        const topHit = dir > 0 ? counters.blueHits[0] : counters.redHits[0]
        if (topHit) reasons.push(`机制克制占优（${topHit.by}${topHit.tag}）`)
      }
      if (chemistry.totalDiff * dir >= 2.2) {
        const loserChem = dir > 0 ? chemistry.red : chemistry.blue
        if (loserChem.roamPenalty <= -3) {
          reasons.push(
            (loserChem.primaryRoamCount || 2) >= 3
              ? `${loserName}存在${loserChem.primaryRoamCount}游走严重重叠`
              : `${loserName}存在非体系双游走重叠`,
          )
        }
        else if (chemistry.kiteWinner === favoredSide) reasons.push('手长拉扯风筝占优')
        else if (loserChem.economyStatus === 'conflict') reasons.push(`${loserName}存在多核抢钱发育冲突`)
        else if (chemistry.styleNotes?.some((n) => n.winner === favoredSide)) reasons.push('跨队风格相克占优')
      }
      if (pillarAxes * dir >= 2.5) {
        const topAxis = Object.entries(AXIS_LABEL)
          .map(([k, l]) => ({ label: l, lead: dir * matchup.axes[k].diff }))
          .sort((a, b) => b.lead - a.lead)[0]
        if (topAxis && topAxis.lead >= 5) reasons.push(`「${topAxis.label}」领先 ${topAxis.lead} 分`)
      }
      if (pillarMeta * dir >= 2.2) {
        reasons.push(`版本梯度更扎实（${blueMeta.avg} vs ${redMeta.avg}）`)
      }
      const degree = Math.abs(blueWinRate - 50) >= 12 ? '占据明显优势' : Math.abs(blueWinRate - 50) >= 6 ? '综合占优' : '略占上风'
      summaryParts.push(
        reasons.length
          ? `${leaderName}${degree}，核心优势在于${reasons.slice(0, 2).join('且')}。`
          : `${leaderName}在综合对局博弈中${degree}。`,
      )
    }
    if (closureCompare.paths?.side && closureCompare.paths?.text) {
      const pathText = closureCompare.paths.text.replace(/蓝方/g, blueName).replace(/红方/g, redName)
      if (favoredSide !== 'even' && closureCompare.paths.side !== favoredSide) {
        const pathWinner = closureCompare.paths.side === 'blue' ? blueName : redName
        summaryParts.push(pathText.replace(`${pathWinner}路径更稳`, `不过${pathWinner}在胜利路径上仍有反打空间`))
      } else {
        summaryParts.push(pathText)
      }
    }

    // 6. 关键对位与克制卡片（机制硬克制优先 + 逐路对位差值最大分路 + 跨队结构互动）
    const matchups = []
    for (const hit of counters.blueHits.slice(0, 2)) {
      matchups.push({
        title: `${blueName}机制克制：${hit.by} 克制 ${hit.against.join('、')}`,
        analysis: `【${hit.tag}】${hit.reason}`,
      })
    }
    for (const hit of counters.redHits.slice(0, 2)) {
      matchups.push({
        title: `${redName}机制克制：${hit.by} 克制 ${hit.against.join('、')}`,
        analysis: `【${hit.tag}】${hit.reason}`,
      })
    }
    if (chemistry.kiteWinner && chemistry.kiteNote) {
      const kiterName = chemistry.kiteWinner === 'blue' ? blueName : redName
      matchups.push({
        title: `${kiterName}手长风筝压制`,
        analysis: chemistry.kiteNote,
      })
    }
    for (const sNote of (chemistry.styleNotes || []).slice(0, 2)) {
      const sideLabel = sNote.winner === 'blue' ? blueName : redName
      matchups.push({
        title: `${sideLabel}风格相克占优`,
        analysis: sNote.detail,
      })
    }
    const sharpLanes = matchup.lanes
      .filter((l) => !l.vacant && Math.abs(l.edge) >= 4)
      .sort((a, b) => Math.abs(b.edge) - Math.abs(a.edge))
      .slice(0, 3)
    for (const l of sharpLanes) {
      const winSide = l.leader === 'blue' ? blueName : redName
      matchups.push({
        title: `${l.lane}对位：${l.blue?.name} vs ${l.red?.name}`,
        analysis: `${winSide}在该路对位领先 ${Math.abs(l.edge)} 分（${l.blue?.score} vs ${l.red?.score}），可通过线权辐射野区与河道资源。`,
      })
    }
    for (const note of synergyMatchup.crossNotes.slice(0, 2)) {
      matchups.push({
        title: '跨队机制博弈',
        analysis: note,
      })
    }
    if (!matchups.length) {
      matchups.push({
        title: '五路对位均衡',
        analysis: '双方各分路对位分差均较小，前中期打野与游走的联动支援将决定边路突破口。',
      })
    }

    // 7. 本场核心获胜条件（彻底清除旧版元规则废话与硬编码「蓝方/红方」，全部给可执行实战胜负手）
    const keyFactors = []
    if (counters.blueHits.length && counters.diff >= 2) {
      const top = counters.blueHits[0]
      keyFactors.push(`${blueName}的「${top.by}」对 ${top.against.join('、')} 形成${top.tag}，团战盯防到位即可打断${redName}核心节奏`)
    } else if (counters.redHits.length && counters.diff <= -2) {
      const top = counters.redHits[0]
      keyFactors.push(`${redName}的「${top.by}」对 ${top.against.join('、')} 形成${top.tag}，${blueName}需错位进场或提前消耗化解克制点`)
    }
    if (chemistry.blue.economyStatus === 'conflict') keyFactors.push(`${blueName}经济冲突：${chemistry.blue.economyNote}`)
    if (chemistry.red.economyStatus === 'conflict') keyFactors.push(`${redName}经济冲突：${chemistry.red.economyNote}`)
    if (chemistry.kiteNote) keyFactors.push(chemistry.kiteNote)
    if (sharpLanes.length) {
      const topLane = sharpLanes[0]
      const laneWin = topLane.leader === 'blue' ? blueName : redName
      keyFactors.push(`${topLane.lane}对位突破口：${laneWin}（${topLane.leader === 'blue' ? topLane.blue?.name : topLane.red?.name}）领先 ${Math.abs(topLane.edge)} 分，应优先围绕该路建立线权辐射野区`)
    }
    const earlyBlue = phaseCurve[0].blue
    const midBlue = phaseCurve[1].blue
    const lateBlue = phaseCurve[2].blue
    if (Math.abs(earlyBlue - lateBlue) >= 6) {
      if (earlyBlue > 50 && lateBlue < 50) {
        keyFactors.push(`节奏时间差：${blueName}前期占优（${earlyBlue}%），但后期被${redName}反超（${100 - lateBlue}%），${blueName}需在 12 分钟前提速滚雪球，${redName}稳守拖后期更有机会`)
      } else if (earlyBlue < 50 && lateBlue > 50) {
        keyFactors.push(`节奏时间差：${redName}前期占优（${100 - earlyBlue}%），但后期被${blueName}反超（${lateBlue}%），${blueName}稳住前 8 分钟发育中后期更具主动权`)
      } else if (earlyBlue > 50 && midBlue > 50 && lateBlue > 50) {
        keyFactors.push(
          earlyBlue > lateBlue
            ? `节奏走势：${blueName}全程保持优势（前${earlyBlue}%/中${midBlue}%/后${lateBlue}%），但后期优势有所收窄，宜在中前期扩大经济差`
            : `节奏走势：${blueName}全程占优且越打越强（前${earlyBlue}%/中${midBlue}%/后${lateBlue}%），稳步控图即可扩大胜势`,
        )
      } else if (earlyBlue < 50 && midBlue < 50 && lateBlue < 50) {
        keyFactors.push(
          lateBlue > earlyBlue
            ? `节奏走势：${redName}全程保持优势（前${100 - earlyBlue}%/中${100 - midBlue}%/后${100 - lateBlue}%），${blueName}后期虽有回暖但仍处下风，需寻机抓关键团战失误`
            : `节奏走势：${redName}全程占优且后期进一步扩大（前${100 - earlyBlue}%/中${100 - midBlue}%/后${100 - lateBlue}%），${blueName}前中期必须主动提速破局`,
        )
      } else {
        keyFactors.push(`节奏波动：双方前中后期互有拉扯（${blueName} 前${earlyBlue}% → 中${midBlue}% → 后${lateBlue}%），中期关键龙团的视野与先手将直接决定局势走向`)
      }
    }
    if (synergyMatchup.blue.combos.length && keyFactors.length < 4) {
      const c = synergyMatchup.blue.combos[0]
      keyFactors.push(`${blueName}能否围绕「${c.name}」（${c.heroes.join(' + ')}）打出连贯配合`)
    }
    if (synergyMatchup.red.combos.length && keyFactors.length < 4) {
      const c = synergyMatchup.red.combos[0]
      keyFactors.push(`${redName}能否围绕「${c.name}」（${c.heroes.join(' + ')}）找到破局窗口`)
    }
    if (keyFactors.length < 3) {
      keyFactors.push('10 分钟暗影主宰/暴君节点团战的先手开团与后排保护执行')
    }

    // 手动分路错位统计
    const blueOffRole = matchup.lanes.filter((l) => l.blue && !l.blue.natural).map((l) => `${l.blue.name}走${l.lane}`)
    const redOffRole = matchup.lanes.filter((l) => l.red && !l.red.natural).map((l) => `${l.red.name}走${l.lane}`)

    const blueSummary = summarizeTeam({
      side: 'blue',
      name: blueName,
      oppName: redName,
      synergy: synergyMatchup.blue,
      closure: blueClosure,
      axes: matchup.axes,
      meta: blueMeta,
      oppClosure: redClosure,
      offRoleCount: blueOffRole.length,
    })
    const redSummary = summarizeTeam({
      side: 'red',
      name: redName,
      oppName: blueName,
      synergy: synergyMatchup.red,
      closure: redClosure,
      axes: matchup.axes,
      meta: redMeta,
      oppClosure: blueClosure,
      offRoleCount: redOffRole.length,
    })
    if (chemistry.blue.economyNote) {
      if (chemistry.blue.economyScore > 0) blueSummary.strengths.unshift(chemistry.blue.economyNote)
      else blueSummary.weaknesses.unshift(chemistry.blue.economyNote)
    }
    if (chemistry.red.economyNote) {
      if (chemistry.red.economyScore > 0) redSummary.strengths.unshift(chemistry.red.economyNote)
      else redSummary.weaknesses.unshift(chemistry.red.economyNote)
    }
    if (blueOffRole.length) blueSummary.weaknesses.unshift(`分路存在错位补位（${blueOffRole.join('、')}），对位与团战发挥受限`)
    if (redOffRole.length) redSummary.weaknesses.unshift(`分路存在错位补位（${redOffRole.join('、')}），对位与团战发挥受限`)

    const reviewPayload = {
      verdict: {
        blueWinRate,
        redWinRate,
        favoredSide,
        confidence,
        summary: summaryParts.join(' '),
      },
      blue: blueSummary,
      red: redSummary,
      matchups: matchups.slice(0, 4),
      keyFactors: keyFactors.slice(0, 4),
      synergyNotes: [],
    }

    const statsBasis = {
      source: kplStats?.source || 'KPL 职业赛事快照',
      seasonName: kplStats?.seasonName || 'KPL 赛季数据',
      seasonRange: kplStats?.seasonRange || '',
      fetchedAt: kplStats?.fetchedAt || '',
      blue: { picks: pickStats(bluePicks) },
      red: { picks: pickStats(redPicks) },
    }

    const synergyBasis = {
      blue: synergyMatchup.blue,
      red: synergyMatchup.red,
      crossNotes: synergyMatchup.crossNotes,
      radar,
      axes: matchup.axes,
      lanes: matchup.lanes,
      axisNotes: matchup.notes,
      closure: {
        blue: blueClosure,
        red: redClosure,
        hint: closureCompare.hint,
        paths: closureCompare.paths,
      },
      meta: {
        blue: blueMeta,
        red: redMeta,
        policy: metaPolicy,
        fused: Boolean(metaCompare.fused),
        tierSource: metaCompare.tierSource || '',
      },
      counters,
      phaseCurve,
      phaseNotes,
      chemistry,
      bpStrategy: bpStrategyResult,
    }

    return {
      review: reviewPayload,
      statsBasis,
      synergyBasis,
      model: 'KPL 纯算法引擎',
    }
  }

  return { review }
}

/**
 * 100% 本地纯算法复盘引擎（零 LLM、零网络依赖、毫秒级出报告）
 *
 * 复用全套硬指标计算（八维雷达、五轴对位、逐路对位、七项体系闭环度、
 * 三条胜利路径、组合协同与结构、KPL 版本强度），并基于这些事实块
 * 确定性合成综合判断、双方优劣势、关键对位与获胜条件。
 */

import { compareComposition, judgeComposition, metaUsagePolicy } from './composition.mjs'
import { AXIS_LABEL } from './matchup.mjs'
import { RADAR_KEYS } from './synergy.mjs'

const clamp = (v, min, max) => Math.max(min, Math.min(max, v))

const PHASE_COPY = {
  early: '前期强势（前 8 分钟）：利用线权与野区入侵尽早建立经济差，滚起雪球压缩对手发育空间。',
  mid: '中期发力（8–15 分钟）：围绕主宰/暴君团战与中一塔争夺打节奏，抓住装备成型窗口奠定胜势。',
  late: '中后期大核（15 分钟后）：前期稳住发育与视野，避免无谓接团，拖到双 C 核心装成型后正面接管团战。',
}

function summarizeTeam({ side, name, oppName, synergy, closure, axes, meta, oppClosure }) {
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
    strengths.push(`整体结构均衡（体系闭环 ${closure.passed}/${closure.total}），具备多点发力空间`)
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
    weaknesses.push(`${blockedPaths.map((p) => p.label).join('、')}路径受对手克制难以直接执行`)
  }
  if (!weaknesses.length) {
    weaknesses.push('阵容七项闭环齐全，容错较高，需防范对手针对性避战拉扯')
  }

  // 4. 强势期与推荐打法
  const phaseCounts = synergy.structure.phaseCounts || {}
  const dominantPhase = Object.entries(phaseCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || 'mid'
  const keyTiming = PHASE_COPY[dominantPhase] || PHASE_COPY.mid

  const openPaths = (closure.paths?.paths || []).filter((p) => p.status === 'open')
  const gameplan = []
  if (openPaths.length) {
    for (const p of openPaths.slice(0, 2)) {
      gameplan.push(`优先执行「${p.label}」胜利路径：${p.detail}`)
    }
  } else {
    gameplan.push(`利用${leadingAxes[0]?.label || '局部节奏'}寻找小规模人数差，避免陷入被动消耗`)
  }
  if (oppClosure.missing.length) {
    gameplan.push(`针对${oppName}「缺${oppClosure.missing[0]}」的短板，在关键资源团果断提速施压`)
  } else {
    gameplan.push(`围绕${name}的强势期控好河道视野与中线权，稳步推进外塔`)
  }
  if (gameplan.length < 3) {
    gameplan.push(
      closure.passed >= 6
        ? '正面 5v5 容错充足，优先逼迫对手接龙团或高地团'
        : '尽量避开纯正面硬碰硬，通过转线牵制与抓单创造突破口',
    )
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
}) {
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

    // 1. 组合协同 + 结构 + 八维雷达
    const blueBans = actions.filter((a) => a.side === 'blue' && a.type === 'ban').map((a) => Number(a.heroId))
    const redBans = actions.filter((a) => a.side === 'red' && a.type === 'ban').map((a) => Number(a.heroId))
    const blueSynergy = synergyEngine.analyzeTeam(bluePicks, redBans)
    const redSynergy = synergyEngine.analyzeTeam(redPicks, blueBans)
    const crossNotes = synergyEngine.compareSides(blueSynergy, redSynergy)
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
    const axisNotes = matchupModel.axisNotes(axes)
    const matchup = { axes, lanes, notes: axisNotes }

    // 3. 体系闭环度 + 胜利路径
    const blueClosure = judgeComposition(blueSynergy, redSynergy)
    const redClosure = judgeComposition(redSynergy, blueSynergy)
    const closureCompare = compareComposition(blueClosure, redClosure)

    // 4. 版本强度
    const metaCompare = metaModel.compare(bluePicks, redPicks)
    const blueMeta = metaCompare.blue
    const redMeta = metaCompare.red
    const metaPolicy = metaUsagePolicy(Math.abs(closureCompare.gap || 0), metaCompare.sampleReady)

    // 5. 确定性胜率倾向与综合判断
    // 未登场英雄按冷门基准分 32 折算进综合版本均分，避免「2个0出场冷门跳过不算反而拉高均分」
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

    const closureDiff = blueClosure.passed - redClosure.passed
    const axesWeighted = (
      matchup.axes.teamfight.diff * 0.28
      + matchup.axes.lane.diff * 0.22
      + matchup.axes.skirmish.diff * 0.18
      + matchup.axes.rotate.diff * 0.17
      + matchup.axes.siege.diff * 0.15
    )
    const strongComboDiff =
      synergyMatchup.blue.combos.filter((c) => c.tier === 'strong').length
      - synergyMatchup.red.combos.filter((c) => c.tier === 'strong').length

    // 体系闭环差 >= 2 时体系优先；体系接近时综合五轴净胜、强协同与真实版本强度差
    const rawEdge = Math.abs(closureDiff) >= 2
      ? closureDiff * 5.2 + axesWeighted * 0.22 + effMetaDiff * 0.22 + strongComboDiff * 1.6
      : closureDiff * 3.5 + axesWeighted * 0.55 + effMetaDiff * 0.45 + strongComboDiff * 1.8

    const blueWinRate = Math.round(clamp(50 + rawEdge, 28, 72))
    const redWinRate = 100 - blueWinRate
    const favoredSide = Math.abs(blueWinRate - 50) <= 2 ? 'even' : blueWinRate > 50 ? 'blue' : 'red'
    const confidence = Math.abs(blueWinRate - 50) >= 8 ? '高' : Math.abs(blueWinRate - 50) >= 4 ? '中' : '低'

    const leaderName = favoredSide === 'blue' ? blueName : favoredSide === 'red' ? redName : ''
    const summaryParts = []
    if (favoredSide === 'even') {
      summaryParts.push(`双方阵容整体势均力敌（体系闭环 ${blueName} ${blueClosure.passed}/${blueClosure.total} vs ${redName} ${redClosure.passed}/${redClosure.total}），胜负更取决于前中期节奏执行与关键团战拉扯。`)
    } else if (Math.abs(closureDiff) >= 2) {
      summaryParts.push(`${leaderName}体系闭环度明显领先（${blueName} ${blueClosure.passed}/${blueClosure.total} vs ${redName} ${redClosure.passed}/${redClosure.total}），团战容错与胜利路径完整度占优。`)
    } else {
      const topAxis = Object.entries(AXIS_LABEL)
        .map(([k, l]) => ({ label: l, lead: favoredSide === 'blue' ? matchup.axes[k].diff : -matchup.axes[k].diff }))
        .sort((a, b) => b.lead - a.lead)[0]
      summaryParts.push(`${leaderName}在综合阵容对抗中略占上风${topAxis && topAxis.lead >= 6 ? `，尤其在「${topAxis.label}」领先 ${topAxis.lead} 分` : ''}。`)
    }
    if (closureCompare.paths?.text) summaryParts.push(closureCompare.paths.text)

    // 6. 关键对位卡片（来自逐路对位差值最大的分路 + 跨队结构互动）
    const matchups = []
    const sharpLanes = matchup.lanes
      .filter((l) => !l.vacant && Math.abs(l.edge) >= 4)
      .sort((a, b) => Math.abs(b.edge) - Math.abs(a.edge))
      .slice(0, 3)
    for (const l of sharpLanes) {
      const winSide = l.leader === 'blue' ? blueName : redName
      matchups.push({
        title: `${l.lane}对位：${l.blue?.name} vs ${l.red?.name}`,
        analysis: `${winSide}在该路对位领先 ${Math.abs(l.edge)} 分（${l.blue?.score} vs ${l.red?.score}），可通过线权辐射野区与河道资源。`,
        unverified: false,
      })
    }
    for (const note of synergyMatchup.crossNotes.slice(0, 2)) {
      matchups.push({
        title: '跨队机制博弈',
        analysis: note,
        unverified: false,
      })
    }
    if (!matchups.length) {
      matchups.push({
        title: '五路对位均衡',
        analysis: '双方各分路对位分差均较小，前中期打野与游走的联动支援将决定边路突破口。',
        unverified: false,
      })
    }

    // 7. 获胜条件
    const keyFactors = []
    if (closureCompare.hint?.text) keyFactors.push(closureCompare.hint.text)
    if (synergyMatchup.blue.combos.length) {
      const c = synergyMatchup.blue.combos[0]
      keyFactors.push(`${blueName}能否围绕「${c.name}」（${c.heroes.join(' + ')}）打出连贯配合`)
    }
    if (synergyMatchup.red.combos.length) {
      const c = synergyMatchup.red.combos[0]
      keyFactors.push(`${redName}能否围绕「${c.name}」（${c.heroes.join(' + ')}）找到破局窗口`)
    }
    for (const note of matchup.notes.slice(0, 2)) {
      if (keyFactors.length < 4) keyFactors.push(note)
    }
    if (keyFactors.length < 3) {
      keyFactors.push('10 分钟暗影主宰/暴君节点团战的先手开团与后排保护执行')
    }

    const reviewPayload = {
      verdict: {
        blueWinRate,
        redWinRate,
        favoredSide,
        confidence,
        summary: summaryParts.join(' '),
      },
      blue: summarizeTeam({
        side: 'blue',
        name: blueName,
        oppName: redName,
        synergy: synergyMatchup.blue,
        closure: blueClosure,
        axes: matchup.axes,
        meta: blueMeta,
        oppClosure: redClosure,
      }),
      red: summarizeTeam({
        side: 'red',
        name: redName,
        oppName: blueName,
        synergy: synergyMatchup.red,
        closure: redClosure,
        axes: matchup.axes,
        meta: redMeta,
        oppClosure: blueClosure,
      }),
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
      },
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

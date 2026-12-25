/**
 * BP 博弈与全局英雄池消耗评估引擎（BP Strategy Evaluator）
 *
 * 1. Ban 位效率（仅在有 Ban 位的对局启用）：
 *    - 精准识别全局 BP 下的「废 Ban（禁掉对手前几局已用过、本局本来就选不了的英雄）」并扣除有效率；
 *    - 识别有效 Ban：拆散对手强协同、保护性封锁天克我方核心、封锁版本 T0/T0.5 王牌、以及二段针对卡对手空缺分路。
 * 2. 全局 BP 英雄池消耗比（仅在全局 BP 多局赛制启用，BO3/BO5/BO7）：
 *    统计本局及系列赛累计交出的 T0/T0.5 稀缺王牌数量与阵容总版本消耗，给出「田忌赛马」式的策略提示。
 */

export function createBpStrategyEngine({ heroMap, metaModel, counterEngine = null }) {
  const nameOf = (id) => heroMap.get(Number(id))?.name || `英雄${id}`
  const primaryLaneOf = (id) => heroMap.get(Number(id))?.laneIds?.[0] ?? null

  function evalBans(bans, myPicks, oppPicks, oppBroken, oppGlobalUsedSet) {
    const brokenTargets = new Set((oppBroken || []).map((b) => b.missing))
    // 对手后两手（4/5 楼）所补的分路，用来判定二段 Ban 是否精准卡了对手空缺分路
    const oppLateLanes = new Set(oppPicks.slice(3).map(primaryLaneOf).filter(Boolean))

    const highlights = []
    const wasted = []
    let effectiveCount = 0
    let wastedCount = 0
    let brokeComboCount = 0
    let protectiveCount = 0
    let highMetaCount = 0
    let chokeLaneCount = 0

    for (let idx = 0; idx < bans.length; idx++) {
      const banId = bans[idx]
      const name = nameOf(banId)

      // 全局 BP 废 Ban 检测：禁掉对手前几局已经用过的英雄（对手本来就无法再选）
      if (oppGlobalUsedSet && oppGlobalUsedSet.has(Number(banId))) {
        wastedCount += 1
        wasted.push({ heroId: banId, name, reason: '对手全局已用' })
        continue
      }

      const tags = []
      if (brokenTargets.has(name)) {
        tags.push('拆散组合')
        brokeComboCount += 1
      }
      if (counterEngine && myPicks.length) {
        const threat = counterEngine.analyze([banId], myPicks)
        if (threat.blueHits.length) {
          tags.push(`保护核心(${threat.blueHits[0].tag})`)
          protectiveCount += 1
        }
      }
      const meta = metaModel ? metaModel.scoreOf(banId) : null
      if (meta && ((meta.score !== null && meta.score >= 80) || meta.communityTier === 'T0' || meta.communityTier === 'T0.5')) {
        tags.push('封锁王牌')
        highMetaCount += 1
      }
      // 二段 Ban（第 3-5 个 Ban）针对对手后期空缺分路的 T1+ 强点卡池
      const banLane = primaryLaneOf(banId)
      if (idx >= 2 && banLane && oppLateLanes.has(banLane) && meta && (meta.score ?? 0) >= 70) {
        tags.push('针对卡池')
        chokeLaneCount += 1
      }

      if (tags.length) {
        effectiveCount += 1
        highlights.push({ heroId: banId, name, tags })
      }
    }

    const rate = bans.length ? Math.round((effectiveCount / bans.length) * 100) : 0
    return {
      total: bans.length,
      effectiveCount,
      wastedCount,
      rate,
      brokeComboCount,
      protectiveCount,
      highMetaCount,
      chokeLaneCount,
      highlights: highlights.slice(0, 4),
      wasted,
    }
  }

  function evalPoolCost(picks, prevPicks) {
    const isScarce = (id) => {
      if (!metaModel) return false
      const m = metaModel.scoreOf(id)
      return Boolean(
        m && (
          (m.score !== null && m.score >= 80)
          || m.communityTier === 'T0'
          || m.communityTier === 'T0.5'
        ),
      )
    }
    const scarceNow = picks.filter(isScarce).map(nameOf)
    const scarceSeries = [...new Set([...prevPicks, ...picks])].filter(isScarce).length
    const totalCost = picks.reduce((sum, id) => {
      const m = metaModel?.scoreOf(id)
      return sum + (m?.score ?? 50)
    }, 0)
    return {
      scarceNow,
      scarceCount: scarceNow.length,
      scarceSeries,
      totalCost,
    }
  }

  /** 逐手关键转折点评：从完整 actions 序列提取最具影响力的 2–4 个 BP 转折点 */
  function evalKeyTurns({ actions = [], blueSynergy, redSynergy, prevBlueSet, prevRedSet, blueName, redName, hasBans }) {
    if (!Array.isArray(actions) || !actions.length) return []
    const turns = []
    const pickedBlue = []
    const pickedRed = []
    const bannedBlue = []
    const bannedRed = []
    const blueStrongCombos = (blueSynergy?.combos || []).filter((c) => c.tier === 'strong' && c.source !== 'derived')
    const redStrongCombos = (redSynergy?.combos || []).filter((c) => c.tier === 'strong' && c.source !== 'derived')
    const triggeredCombos = new Set()

    for (let i = 0; i < actions.length; i++) {
      const act = actions[i]
      const heroId = Number(act?.heroId)
      if (!heroId || !act?.side || !act?.type) continue
      const isBlue = act.side === 'blue'
      const sideName = isBlue ? blueName : redName
      const oppName = isBlue ? redName : blueName
      const heroName = nameOf(heroId)

      if (act.type === 'ban') {
        const banIdx = isBlue ? bannedBlue.length + 1 : bannedRed.length + 1
        if (isBlue) bannedBlue.push(heroId)
        else bannedRed.push(heroId)
        const oppUsedSet = isBlue ? prevRedSet : prevBlueSet
        if (oppUsedSet && oppUsedSet.has(heroId)) {
          turns.push({
            order: i,
            priority: 95,
            step: `${isBlue ? 'B' : 'R'}Ban${banIdx}`,
            side: act.side,
            heroName,
            verdict: 'bad',
            title: '全局废 Ban',
            detail: `${sideName}第 ${banIdx} Ban 禁掉对手全局已用的「${heroName}」，白白浪费宝贵 Ban 位`,
          })
        }
        continue
      }

      if (act.type === 'pick') {
        const myPicked = isBlue ? pickedBlue : pickedRed
        const oppPicked = isBlue ? pickedRed : pickedBlue
        const pickIdx = myPicked.length + 1
        const stepLabel = `${isBlue ? 'B' : 'R'}${pickIdx}`

        // 1. B1 强势首抢定调
        if (isBlue && pickIdx === 1 && metaModel) {
          const m = metaModel.scoreOf(heroId)
          if (m && (m.communityTier === 'T0' || (m.score !== null && m.score >= 88))) {
            turns.push({
              order: i,
              priority: 72,
              step: stepLabel,
              side: 'blue',
              heroName,
              verdict: 'good',
              title: 'B1 强势首抢',
              detail: `${blueName}一楼直接抢下版本 ${m.communityTier || 'T0'} 王牌「${heroName}」，开局即握紧阵容主动权`,
            })
          }
        }

        // 2. 精准后手反制 & 对手二段漏 Ban 天敌
        if (counterEngine && oppPicked.length > 0) {
          const hitRes = counterEngine.analyze([heroId], oppPicked)
          const topHit = hitRes.blueHits[0]
          if (topHit && (topHit.tier === 'hard' || topHit.against.length >= 2)) {
            turns.push({
              order: i,
              priority: topHit.tier === 'hard' ? 92 : 80,
              step: stepLabel,
              side: act.side,
              heroName,
              verdict: 'good',
              title: '精准后手反制',
              detail: `${sideName}在 ${stepLabel} 亮出「${heroName}」，针对${oppName}已选的 ${topHit.against.join('、')} 形成【${topHit.tag}】，直击要害`,
            })
            // 若发生在二段选人（pickIdx >= 4）且有 Ban 位，说明对手二段 Ban 放掉了天敌
            if (hasBans && pickIdx >= 4 && topHit.tier === 'hard') {
              turns.push({
                order: i + 0.1,
                priority: 88,
                step: `${isBlue ? 'R' : 'B'}二段Ban`,
                side: isBlue ? 'red' : 'blue',
                heroName,
                verdict: 'bad',
                title: '二段放掉天敌',
                detail: `${oppName}在已亮 ${topHit.against.join('、')} 的情况下二段未禁「${heroName}」，被${sideName}反手拿来天克，成为本局 BP 失分点`,
              })
            }
          }
        }

        myPicked.push(heroId)

        // 3. 招牌强协同成型
        const myCombos = isBlue ? blueStrongCombos : redStrongCombos
        for (const c of myCombos) {
          const key = `${act.side}:${c.name}`
          if (triggeredCombos.has(key)) continue
          const namesInTeam = new Set(myPicked.map(nameOf))
          if (Array.isArray(c.heroes) && c.heroes.includes(heroName) && c.heroes.every((hn) => namesInTeam.has(hn))) {
            triggeredCombos.add(key)
            turns.push({
              order: i,
              priority: 76,
              step: stepLabel,
              side: act.side,
              heroName,
              verdict: 'good',
              title: '核心体系成型',
              detail: `${sideName}在 ${stepLabel} 锁下「${heroName}」，正式激活「${c.name}」（${c.heroes.join(' + ')}）强协同`,
            })
            break
          }
        }
      }
    }

    // 选出优先级最高的最多 4 条，再按 BP 时间先后排序展示
    return turns
      .sort((a, b) => b.priority - a.priority || a.order - b.order)
      .slice(0, 4)
      .sort((a, b) => a.order - b.order)
      .map(({ step, side, heroName, verdict, title, detail }) => ({ step, side, heroName, verdict, title, detail }))
  }

  function analyze({
    bluePicks,
    redPicks,
    blueBans,
    redBans,
    actions = [],
    blueSynergy,
    redSynergy,
    previousGames = [],
    settings = {},
    blueName = '蓝方',
    redName = '红方',
  }) {
    const hasBans = blueBans.length > 0 || redBans.length > 0
    const isGlobalSeries = settings?.mode === 'global' && Number(settings?.format || 1) > 1

    const prevBluePicks = previousGames
      .filter((g) => !g?.isPeak)
      .flatMap((g) => (g.actions || [])
        .filter((a) => a.side === 'blue' && a.type === 'pick')
        .map((a) => Number(a.heroId)))
    const prevRedPicks = previousGames
      .filter((g) => !g?.isPeak)
      .flatMap((g) => (g.actions || [])
        .filter((a) => a.side === 'red' && a.type === 'pick')
        .map((a) => Number(a.heroId)))

    const prevBlueSet = isGlobalSeries ? new Set(prevBluePicks) : null
    const prevRedSet = isGlobalSeries ? new Set(prevRedPicks) : null

    const blueBanEval = evalBans(blueBans, bluePicks, redPicks, redSynergy?.broken || [], prevRedSet)
    const redBanEval = evalBans(redBans, redPicks, bluePicks, blueSynergy?.broken || [], prevBlueSet)

    const bluePool = evalPoolCost(bluePicks, prevBluePicks)
    const redPool = evalPoolCost(redPicks, prevRedPicks)

    let poolNote = ''
    if (isGlobalSeries) {
      const diff = bluePool.scarceCount - redPool.scarceCount
      if (diff >= 2) {
        poolNote = `${blueName}本局交出 ${bluePool.scarceCount} 名高优先级王牌（${bluePool.scarceNow.join('、')}），较${redName}（${redPool.scarceCount} 名）英雄池消耗偏重，需确保本局兑现胜势`
      } else if (diff <= -2) {
        poolNote = `${redName}本局交出 ${redPool.scarceCount} 名高优先级王牌（${redPool.scarceNow.join('、')}），${blueName}以更低英雄池成本周旋，保留了更多后程底牌`
      } else {
        poolNote = `双方本局王牌消耗接近（${blueName} ${bluePool.scarceCount} 名 vs ${redName} ${redPool.scarceCount} 名），全局英雄池厚度维持均衡`
      }
    }

    let banNote = ''
    if (hasBans) {
      const wastedParts = []
      if (blueBanEval.wastedCount) {
        wastedParts.push(`${blueName}有 ${blueBanEval.wastedCount} 个废Ban（${blueBanEval.wasted.map((x) => x.name).join('、')}对手全局已用）`)
      }
      if (redBanEval.wastedCount) {
        wastedParts.push(`${redName}有 ${redBanEval.wastedCount} 个废Ban（${redBanEval.wasted.map((x) => x.name).join('、')}对手全局已用）`)
      }
      const gap = blueBanEval.effectiveCount - redBanEval.effectiveCount
      if (gap >= 2) {
        banNote = `${blueName} Ban 位针对性更强（有效率 ${blueBanEval.rate}% vs ${redBanEval.rate}%），精准限制了对手体系与空缺分路`
      } else if (gap <= -2) {
        banNote = `${redName} Ban 位针对性更强（有效率 ${redBanEval.rate}% vs ${blueBanEval.rate}%），更有效拆解了对手核心拼图`
      } else {
        banNote = `双方 Ban 位博弈旗鼓相当（有效率 ${blueName} ${blueBanEval.rate}% vs ${redName} ${redBanEval.rate}%）`
      }
      if (wastedParts.length) {
        banNote += `；另注意${wastedParts.join('，')}`
      }
    }

    const keyTurns = evalKeyTurns({
      actions,
      blueSynergy,
      redSynergy,
      prevBlueSet,
      prevRedSet,
      blueName,
      redName,
      hasBans,
    })

    return {
      hasBans,
      isGlobalSeries,
      blue: { bans: blueBanEval, pool: bluePool },
      red: { bans: redBanEval, pool: redPool },
      banNote,
      poolNote,
      keyTurns,
    }
  }

  return { analyze }
}

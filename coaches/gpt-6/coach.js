/**
 * GPT-6 · 先看五人能不能赢团，再决定哪张牌必须现在拿。
 * 用五位掩码保留摇摆分路，分路截取候选后枚举整队，比较双方失去某英雄
 * 后的最佳替代阵容。选人兼顾抢夺与补强，禁人看对手损失和己方代价。
 * 系列赛按同路剩余强牌调节留牌成本，巅峰对决只优化自己的五人组合。
 * v7.0 以版本梯度为主，按职业组互斥搜索，双游走必须有主路中单和摇摆点。
 * 只读取本地英雄数据，不调用裁判、推荐服务或外部依赖。
 */

const LANES = ['对抗路', '打野', '中路', '发育路', '游走']
const TIER = { T0: 90, 'T0.5': 82, T1: 72, T2: 58, T3: 45, T4: 34 }
const bits = Array.from({ length: 32 }, (_, i) => i.toString(2).split('1').length - 1)
const positive = x => Math.max(0, x)

function tie(seed, id) {
  let hash = 2166136261
  for (const c of seed + '/' + id) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619)
  return ((hash ^ (hash >>> 16)) >>> 0) / 4294967296
}

function makeCard(ctx, hero) {
  const { id, name, classId } = hero
  const lanes = [...new Set((hero.laneIds || []).filter(x => x >= 1 && x <= 5))].map(x => x - 1)
  const [front = 0, engage = 0, peel = 0, poke = 0, burst = 0, sustain = 0,
    mobility = 0, control = 0, phase, damage] = ctx.synergy?.traits?.[id] || []
  const [dps = 0, aoe = 0, wave = 0, siege = 0, flank = 0, pressure = 0,
    resist = 0] = ctx.macro?.traits?.[id] || []
  const tier = ctx.metaTiers?.heroes?.[id]?.tier
  const power = ctx.metaTiers?.tierScores?.[tier] ?? TIER[tier] ?? 58
  const { games = 0, winRate } = ctx.kplStats?.heroes?.[id] || {}
  // 场次仅作样本门槛。胜率按百分数计，修正上限小于半档 T0 / T0.5 的分差。
  const pro = games >= 40 && Number.isFinite(winRate)
    ? Math.max(-1.25, Math.min(1.25, (winRate - 50) * 0.1)) : 0
  const base = (power - 65) * 0.42 + pro + 0.35 * (pressure + mobility + resist + burst)
  const roam = lanes[0] === 4
  const carry = classId === 5 || phase === 'late' || (classId === 4 && phase !== 'early')
    || (dps >= 2 && mobility >= 3 && front < 2)
  return {
    id, name: name || String(id), lanes, tier, base, premium: power >= 82,
    group: hero.pickGroup || id, roam, mid: lanes[0] === 2,
    // 先核对主路。少司缘若与规则编号不一致，只有数据明确列出中路才放行。
    flexRoam: roam && (id === 191 || id === 118 || id === 582 || (name === '少司缘' && lanes.includes(2))),
    front, engage, peel, poke, burst, sustain, control, dps, aoe, wave, siege, flank, pressure,
    magic: +(damage === 'magic'), phys: +(damage === 'phys'), late: +(phase === 'late'),
    ranged: +(poke >= 2 || classId === 5), farm: +carry,
    fragile: +(carry && front === 0 && mobility <= 1),
    beats: new Map(), combos: [],
  }
}

// 按原始主路判断，避免将走对抗路的第二名游走当成普通战边。
function supportConflict(team) {
  let count = 0, mid = false, flex = false
  for (const h of team) {
    if (h.roam) count++
    if (h.mid) mid = true
    if (h.flexRoam) flex = true
  }
  return count > 2 || (count === 2 && !(mid && flex))
}

// 每种已占分路集合只保留副路代价最小的排布。已撞路的局面也保留最大匹配。
function placements(team) {
  let states = new Map([[0, { mask: 0, cost: 0, slots: Array(5).fill(null) }]])
  for (const hero of team) {
    const next = new Map(states)
    for (const state of states.values()) {
      for (const [index, lane] of hero.lanes.entries()) {
        const mask = state.mask | (1 << lane)
        const cost = state.cost + index * 2
        if (mask === state.mask || next.get(mask)?.cost <= cost) continue
        const slots = state.slots.slice()
        slots[lane] = hero
        next.set(mask, { mask, cost, slots })
      }
    }
    states = next
  }
  const rank = Math.max(...Array.from(states.keys(), m => bits[m]))
  return [...states.values()].filter(s => bits[s.mask] === rank)
}

function structure(team, enemy, reserve) {
  let front = 0, engage = 0, peel = 0, poke = 0, control = 0, sustain = 0
  let dps = 0, aoe = 0, wave = 0, siege = 0, flank = 0, pressure = 0, burst = 0
  let phys = 0, magic = 0, late = 0, farm = 0, ranged = 0, fragile = 0, premium = 0
  for (const h of team) {
    front += h.front; engage += h.engage; peel += h.peel; poke += h.poke
    control += h.control; sustain += h.sustain; burst += h.burst
    dps += h.dps; aoe += h.aoe; wave += h.wave; siege += h.siege
    flank += h.flank; pressure += h.pressure; ranged += h.ranged
    phys += h.phys; magic += h.magic; late += h.late
    farm += h.farm; fragile += h.fragile; premium += h.premium
  }
  const defense = 26 * positive(6 - front) + 20 * positive(3 - engage)
    + (fragile ? 24 : 15) * positive(2 - peel) + 2.5 * positive(6 - control)
  const conflict = 42 * positive(Math.max(phys, magic) - 3) + 15 * positive(farm - 3)
    + 4 * positive(late - 2) + 5 * positive(2 - ranged) + 2 * positive(4 - poke)
  const tempo = Math.min(10, pressure) + 0.8 * Math.min(9, wave) + Math.min(6, siege)
    + Math.min(8, aoe) + 1.3 * Math.min(7, dps) + 0.6 * Math.min(11, burst)
    + 0.8 * Math.min(6, sustain) + Math.min(9, control) + Math.min(6, flank)
  const matchup = enemy.dive * Math.min(5, peel) + enemy.range * Math.min(7, engage + flank)
    + enemy.tanks * Math.min(8, dps) - enemy.dive * fragile
  return tempo + matchup - defense - conflict - reserve * positive(premium - 2)
}

function options(hero, allies, enemies, pool, future, depth) {
  const targets = new Map(), risks = [], links = []
  let score = hero.base
  for (const target of enemies) {
    const hit = hero.beats.get(target.id)
    const risk = target.beats.get(hero.id)
    if (hit) {
      score += hit.value
      if (!targets.has(hit.tag)) targets.set(hit.tag, [])
      targets.get(hit.tag).push(target.name)
    }
    if (risk) {
      score -= risk.value
      risks.push('需防' + target.name + '的' + risk.tag)
    }
  }
  let potential = 0
  for (const combo of hero.combos) {
    const partners = combo.ids.filter(id => id !== hero.id && !allies.has(id))
    if (!partners.length) {
      score += combo.value
      links.push(combo.name)
    } else if (partners.every(id => pool.has(id))) {
      potential = Math.max(potential, combo.value * 0.35)
    }
  }
  // 同路只剩少量高梯度牌时，每张牌的跨局机会成本更高。
  const save = future && hero.premium ? Math.min(4, 1.4 * future / Math.max(1, depth[hero.lanes[0]])) : 0
  const attacks = Array.from(targets, ([tag, names]) => '用' + tag + '应对' + names.join('、'))
  return { hero, score: score - save, potential, attacks, risks, links }
}

// 保留每名英雄入选时的最佳五人组，以及禁掉最优组某一人后的最高分。
// 新最优组出现时，若旧最优组本就不含该英雄，它就是此前最佳替代。
function record(result, slots, score, fixed) {
  const { best, withHero, without } = result
  if (!best || score > best.score) {
    for (const h of slots) {
      if (!fixed.has(h.id) && !best?.slots.includes(h)) without.set(h.id, best?.score ?? -Infinity)
    }
    result.best = { score, slots: slots.slice() }
  } else {
    for (const h of best.slots) {
      if (score > without.get(h.id) && !slots.includes(h)) without.set(h.id, score)
    }
  }
  for (let lane = 0; lane < 5; lane++) {
    const h = slots[lane]
    if (fixed.has(h.id)) continue
    const old = withHero.get(h.id)
    if (!old || score > old.score) withHero.set(h.id, { score, lane, slots: slots.slice() })
  }
}

function project(team, rivals, pool, future, blind = false) {
  const fixed = new Set(team.map(h => h.id))
  const present = new Set(fixed)
  const groups = new Set(team.map(h => h.group))
  const depth = Array(5).fill(0)
  for (const h of pool.values()) if (h.premium && h.lanes.length) depth[h.lanes[0]]++
  const enemy = { dive: 0, range: 0, tanks: 0 }
  for (const h of rivals) {
    if (h.flank >= 2 || h.engage >= 3) enemy.dive += 0.55
    if (h.poke >= 2) enemy.range += 0.5
    if (h.front === 3) enemy.tanks += 0.65
  }
  const layouts = placements(team)
  const vacant = layouts.reduce((mask, s) => mask | (31 ^ s.mask), 0)
  const result = { best: null, withHero: new Map(), without: new Map(), candidates: new Map() }
  const lists = LANES.map(() => [])
  for (const h of pool.values()) {
    if (fixed.has(h.id)) continue
    const info = options(h, fixed, rivals, pool, future, depth)
    // 现手不能依赖尚未拿到的中单。整队推演则允许先拿中单，再补体系游走。
    info.overlap = h.roam && supportConflict([...team, h])
    info.lane = h.lanes.find(lane => vacant & (1 << lane))
    result.candidates.set(h.id, info)
    h.lanes.forEach((lane, index) => {
      if (!(vacant & (1 << lane))) return
      const value = info.score - 2 * index
      lists[lane].push({ h, value, priority: value + info.potential })
    })
  }
  // 外部若传入已撞组的阵容，仍可比较单卡，但不将其计为合法整队。
  if (groups.size !== team.length) return result
  // 盲选不必推演对手，可扩大搜索范围。只剩两路空缺时遍历所有搭配。
  const width = [0, Infinity, Infinity, 10, blind ? 9 : 7, blind ? 8 : 5][5 - team.length]
  for (const list of lists) {
    list.sort((a, b) => b.priority - a.priority || a.h.id - b.h.id)
    if (list.length > width) list.length = width
  }
  const reserve = Math.min(3.8, future * 1.25)
  for (const { mask, slots, cost } of layouts) {
    if (bits[mask] !== team.length) continue
    function search(lane, score) {
      while (lane < 5 && slots[lane]) lane++
      if (lane === 5) {
        if (supportConflict(slots)) return
        record(result, slots, score + structure(slots, enemy, reserve), fixed)
        return
      }
      for (const { h, value } of lists[lane]) {
        if (groups.has(h.group)) continue
        // 已锁定队友的联动已计入单卡分。新搭档在最后一人入队时只加一次。
        let bonus = 0
        for (const combo of h.combos) {
          if (combo.ids.every(id => id === h.id || present.has(id))
            && combo.ids.some(id => id !== h.id && !fixed.has(id))) bonus += combo.value
        }
        slots[lane] = h
        present.add(h.id)
        groups.add(h.group)
        search(lane + 1, score + value + bonus)
        groups.delete(h.group)
        present.delete(h.id)
        slots[lane] = null
      }
    }
    search(0, -cost)
  }
  return result
}

// gap 衡量「选他」相对最优阵容的损失，loss 衡量「失去他」的损失。
// 极小或已撞路的池子可能拼不出整队，降级到能增加分路覆盖的单卡。
function evaluate(plan, id) {
  const info = plan?.candidates.get(id)
  if (!info) return null
  const lineup = plan.withHero.get(id)
  const fits = info.lane != null
  const gap = lineup ? positive(plan.best.score - lineup.score) : plan.best ? 45 : 0
  const essential = plan.best?.slots.includes(info.hero)
  const loss = essential ? Math.min(40, positive(plan.best.score - plan.without.get(id))) : 0
  const priority = fits ? positive(15 - gap) + 0.38 * positive(info.score) + loss : 0
  return { info, lineup, fits, gap, loss, priority, lane: lineup?.lane ?? info.lane ?? info.hero.lanes[0] }
}

function describe(entry, ban, blind) {
  const { own, opp, hero } = entry
  const view = (ban ? opp : own) || own || opp
  const { attacks, risks, links } = view.info
  const lane = LANES[view.lane] || '机动位'
  const reasons = []
  if (attacks.length) reasons.push(...attacks.map(a => ban ? '防止对方' + a : a))
  if (links.length) reasons.push(...links.map(s => (ban ? '拆掉' : '组成') + s))
  if (!view.fits) reasons.push('可用分路受限，按单卡能力补位')
  else if (ban) {
    if (opp?.loss > 0.5) reasons.push('对手在' + lane + '缺少同等强度的替代人选')
    else reasons.push('压缩对手' + lane + '的选择空间')
  } else {
    const partners = view.lineup?.slots.filter(h => h !== hero).map(h => h.id) || []
    const link = hero.combos.find(c => c.ids.every(id => id === hero.id || partners.includes(id)))
    if (link && !links.length) reasons.push('为「' + link.name + '」保留搭档位')
    if (hero.front >= 2 && hero.engage >= 2) reasons.push('补足前排承伤和主动开团')
    else if (hero.peel >= 2) reasons.push('保护后排，给核心留出输出时间')
    else if (hero.siege >= 2 && hero.dps >= 2) reasons.push('提供持续输出和推塔能力')
    else if (hero.poke >= 2) reasons.push('用远程消耗争取团前血量优势')
    else if (hero.flank >= 2) reasons.push('从侧翼切入，威胁对方后排')
    else if (hero.control >= 2) reasons.push('衔接控制，限制敌方走位')
    else reasons.push('补齐分路，保持阵容平衡')
    if (hero.lanes.length > 1) reasons.push('可在' + hero.lanes.map(l => LANES[l]).join('、') + '摇摆')
    if (!blind && opp?.priority > 18) reasons.push('同时抢走对手的优选')
  }
  if (hero.tier) reasons.push('版本 ' + hero.tier)
  reasons.push(...risks)
  const action = ban ? '禁掉' : blind ? '盲选' : '选出'
  const tail = ban ? '迫使对手调整后续选人' : '保留阵容的团战能力'
  let reason = action + hero.name + '，' + reasons[0]
  if (reason.length < 19) reason += '，' + (reasons[1]?.startsWith('版本') ? tail : reasons[1] || tail)
  if (reason.length < 19) reason += '，' + tail
  return {
    reason: reason.slice(0, 59) + '。',
    candidate: {
      heroId: hero.id, name: hero.name, lane, score: Math.round(entry.score * 100) / 100,
      reasons, lineup: ban ? null : own?.lineup?.slots.map(h => h.name) ?? null,
      banImpact: ban ? Math.round((opp?.loss || 0) * 100) / 100 : null,
      banTarget: ban ? opp?.lineup?.slots.map(h => h.name) ?? null : null,
    },
  }
}

export function createCoach(context) {
  const cards = new Map()
  for (const h of context.heroes || context.heroMap?.values() || []) cards.set(h.id, makeCard(context, h))
  for (const combo of context.synergy?.combos || []) {
    const ids = [...new Set(combo.ids.map(Number))]
    if (ids.length < 2 || new Set(ids.map(id => cards.get(id)?.group ?? id)).size !== ids.length) continue
    const link = { ids, name: combo.name, value: combo.tier === 'strong' ? 11 : 5 }
    for (const id of ids) cards.get(id)?.combos.push(link)
  }
  // 同时支持协议中的多对多规则和项目快照中的 by / against 单对多规则。
  for (const rule of context.counters?.rules || []) {
    const value = rule.tier === 'hard' ? 15 : 7
    for (const id of rule.counters ?? [rule.by]) {
      const beats = cards.get(Number(id))?.beats
      if (!beats) continue
      for (const target of rule.targets ?? rule.against ?? []) {
        if ((beats.get(Number(target))?.value || 0) < value) {
          beats.set(Number(target), { value, tag: rule.tag || '机制克制' })
        }
      }
    }
  }

  function decide(state) {
    const { side, settings = {}, currentGame: game = {}, previousGames = [], available = [] } = state
    const blind = !!game.isPeak
    const ban = state.type === 'ban'
    // 空集合没有合法数字，不虚构英雄 ID。
    if (!available.length) return {
      heroId: null, reason: '当前没有合法候选英雄，请检查本局征召进度与可用英雄池。', shortlist: [],
    }
    const global = !blind && settings.mode === 'global'
    const end = settings.format === 7 ? 6 : settings.format || 1
    const future = global ? positive(end - (game.number || 1)) : 0
    const mine = [], theirs = [], used = new Set()
    const picked = new Set(), ownUsed = new Set(), oppUsed = new Set()
    const groupOf = id => cards.get(id)?.group ?? id
    for (const a of game.actions || []) {
      if (blind && a.side !== side) continue
      used.add(a.heroId)
      if (a.type === 'pick' && cards.has(a.heroId)) {
        const team = a.side === side ? mine : theirs
        team.push(cards.get(a.heroId))
        picked.add(groupOf(a.heroId))
      }
    }
    if (global) {
      for (const prev of previousGames) {
        if (prev.isPeak) continue
        for (const a of prev.actions || []) {
          if (a.type === 'pick') (a.side === side ? ownUsed : oppUsed).add(groupOf(a.heroId))
        }
      }
    }
    const legal = new Map()
    for (const id of available) {
      legal.set(id, cards.get(id) || makeCard(context, context.heroMap?.get(id) || { id }))
    }
    // 当局选人锁组，禁用只锁单个 ID。历史用组只锁对应一方，盲选不继承。
    const ownPool = new Map(), oppPool = new Map()
    for (const [id, h] of legal) {
      if (used.has(id) || picked.has(h.group)) continue
      if (!ownUsed.has(h.group)) ownPool.set(id, h)
      if (!oppUsed.has(h.group)) oppPool.set(id, h)
    }
    // 选人时 available 会隐藏我方历史用过的整组，推演对手时补回其可用形态。
    if (!ban && ownUsed.size) {
      for (const [id, h] of cards) {
        if (ownUsed.has(h.group) && !oppUsed.has(h.group)
          && !picked.has(h.group) && !used.has(id)) oppPool.set(id, h)
      }
    }
    const ours = project(mine, theirs, ownPool, future, blind)
    const enemy = blind ? null : project(theirs, mine, oppPool, future)
    const firstBan = ban && theirs.length < 3
    const firstPick = firstBan ? side === 'blue' : side === 'red'
    const seed = [state.seed, state.seriesIndex, game.number, side, state.type, mine.length, theirs.length].join('/')
    const rows = []
    // 禁人只从对手能选的池子取，绝不把已锁组的其他形态列为禁用目标。
    for (const hero of (ban ? oppPool : ownPool).values()) {
      const own = evaluate(ours, hero.id)
      const opp = evaluate(enemy, hero.id)
      if (ban ? !opp : !own) continue
      let score
      if (ban) {
        // 蓝方首轮、红方二轮拥有下一抢，优先保住自己的不可替代牌。
        const cost = (own?.loss || 0) * (firstPick ? 1.6 : 0.55)
          + (own?.priority || 0) * (firstPick ? 0.48 : 0.12)
        const threat = opp.priority + 0.48 * opp.info.score + opp.loss
          + 3 * opp.info.attacks.length + 2 * opp.info.links.length
        score = threat - cost - (opp.fits ? 0 : 250)
        if (own?.loss === 40) score -= 600
      } else {
        const contested = blind ? 0 : (opp?.priority || 0) * (theirs.length >= 4 ? 0.18 : 0.48)
        const urgency = blind || mine.length === 4 ? 0 : 0.36 * own.info.score + 0.8 * own.loss
          + (mine.length < 3 ? (hero.lanes.length - 1) * 1.4 : 0)
        score = contested + urgency - own.gap * (blind ? 2 : 1)
        if (!ours.best) score += own.info.score
        if (!own.fits) score -= 500
        else if (ours.best && !own.lineup) score -= 150
      }
      rows.push({ hero, own, opp, score, tie: tie(seed, hero.id) })
    }
    // 即使极小英雄池拼不出整队，也优先避开非体系双游走。
    const clean = ban ? rows : rows.filter(row => !row.own.info.overlap)
    const ranked = clean.length ? clean : rows
    ranked.sort((a, b) => b.score - a.score || b.tie - a.tie || a.hero.id - b.hero.id)
    if (!rows.length) return {
      heroId: available[0], heroName: legal.get(available[0]).name,
      reason: '当前可用名单与历史记录冲突，按本手提供的合法名单落子。', shortlist: [],
    }
    const top = ranked.slice(0, 5).map(row => describe(row, ban, blind))
    const { hero, opp } = ranked[0]
    const style = blind
      ? { key: 'blind', label: '巅峰盲选', summary: '以五路完整、强联动和团战容错决定整队。' }
      : ban
        ? { key: 'deny', label: firstBan ? '首轮争夺' : '二轮卡池', summary: '压缩对手剩余分路，同时保留己方关键牌。' }
        : opp?.priority > 18
          ? { key: 'contest', label: '以抢代禁', summary: '先拿双方都缺少替代的英雄，兼顾己方成阵。' }
          : { key: 'balance', label: '攻守联动', summary: '围绕前排、控制和持续输出安排五路分工。' }
    return {
      heroId: hero.id, heroName: hero.name, reason: top[0].reason, style,
      shortlist: top.map(x => x.candidate),
    }
  }

  return { id: 'gpt-6', name: 'SK（GPT-6.3 Astra）', tagline: '五路推演 · 抢禁联动 · 全局留牌', decide }
}

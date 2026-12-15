/**
 * 复盘流水线与事实块拼装。
 *
 * 这里全是无副作用的纯函数：不碰 express、不读文件、不依赖模块级数据，
 * 输入相同则输出相同，所以每一环都能单测。
 * 事实由程序算、模型只负责解释——这个文件就是「程序算事实」的那一层。
 */
import { RADAR_KEYS } from './synergy.mjs'
import { AXIS_LABEL } from './matchup.mjs'
import { describeMembers } from './meta-strength.mjs'
import { checkVerdictConsistency, repairReviewConsistency } from './composition.mjs'

// 模型偶尔会夹带 <|endoftext|> 之类的特殊 token 或代码块包裹，解析前先清洗
export function parseModelJson(content) {
  const text = String(content || '')
    .replace(/<\|[^|]*\|>/g, '')
    .replace(/^```(?:json)?\s*|\s*```$/g, '')
    .trim()
  try {
    return JSON.parse(text)
  } catch {
    const start = text.indexOf('{')
    const end = text.lastIndexOf('}')
    if (start < 0 || end <= start) return null
    try {
      return JSON.parse(text.slice(start, end + 1))
    } catch {
      return null
    }
  }
}

// 模型对组合的解释必须落在程序检测出的组合上，避免它编造不存在的搭配
function matchDetectedCombo(text, detected, used = new Set()) {
  const value = String(text || '')
  // 同一对英雄可能挂两条不同组合（刘禅+沈梦溪既是开团接火也是推进压制），
  // 只按英雄名匹配会把第二条也标成第一条，所以先按组合名匹配，再退回英雄名
  const pool = detected.filter((item) => !used.has(item))
  const byName = pool.find((item) => item.name && value.includes(item.name))
  if (byName) return byName
  return pool.find((item) => item.heroes.every((name) => value.includes(name)))
      || detected.find((item) => item.heroes.every((name) => value.includes(name)))
}

export function normalizeReview(value, detectedCombos = [], allowedKeys = new Set()) {
  if (!value || typeof value !== 'object') throw new Error('模型未返回 JSON 对象')
  const blueWinRate = Math.max(0, Math.min(100, Number(value.verdict?.blueWinRate)))
  if (!Number.isFinite(blueWinRate)) throw new Error('模型缺少有效的胜率倾向')
  // 一条检测出的组合只对应一条说明，避免同一对英雄的不同组合互相串台
  const usedCombos = new Set()
  return {
    verdict: {
      favoredSide: ['blue', 'red', 'even'].includes(value.verdict?.favoredSide) ? value.verdict.favoredSide : 'even',
      blueWinRate: Math.round(blueWinRate),
      redWinRate: 100 - Math.round(blueWinRate),
      confidence: String(value.verdict?.confidence || '中'),
      summary: String(value.verdict?.summary || ''),
    },
    blue: normalizeTeam(value.blue),
    red: normalizeTeam(value.red),
    synergyNotes: Array.isArray(value.synergyNotes)
      ? value.synergyNotes
          .map((item) => {
            const matched = matchDetectedCombo(item?.combo, detectedCombos, usedCombos)
            if (!matched) return null
            usedCombos.add(matched)
            return {
              side: matched.side,
              combo: matched.heroes.join(' + '),
              name: matched.name,
              tier: matched.tier,
              impact: String(item?.impact || ''),
              counter: String(item?.counter || ''),
            }
          })
          .filter(Boolean)
          .slice(0, 8)
      : [],
    // 只接受事实块里真实存在的编号；模型自己编的 key 会被剔掉并标记，供前端提示
    matchups: Array.isArray(value.matchups) ? value.matchups.slice(0, 6).map((item) => {
      const raw = Array.isArray(item?.factKeys) ? item.factKeys.map(String) : []
      const valid = raw.filter((key) => allowedKeys.has(key))
      return {
        title: String(item?.title || '关键对位'),
        analysis: String(item?.analysis || ''),
        factKeys: valid.slice(0, 4),
        unverified: valid.length === 0,
        droppedKeys: raw.length - valid.length,
      }
    }) : [],
    keyFactors: Array.isArray(value.keyFactors) ? value.keyFactors.slice(0, 8).map(String) : [],
  }
}

function normalizeTeam(team) {
  return {
    strengths: Array.isArray(team?.strengths) ? team.strengths.slice(0, 6).map(String) : [],
    weaknesses: Array.isArray(team?.weaknesses) ? team.weaknesses.slice(0, 6).map(String) : [],
    gameplan: Array.isArray(team?.gameplan) ? team.gameplan.slice(0, 8).map(String) : [],
    keyTiming: String(team?.keyTiming || ''),
  }
}

/** 双方检测出的组合摊平成带 side 的列表：模型的解释只能落在这些组合上 */
export function collectDetectedCombos(analysis) {
  if (!analysis) return []
  return [
    ...analysis.blue.combos.map((combo) => ({ ...combo, side: 'blue' })),
    ...analysis.red.combos.map((combo) => ({ ...combo, side: 'red' })),
  ]
}

/**
 * 复盘流水线：归一化 → 硬约束自动纠正 → 软标记。
 * 硬约束（版本不进胜负因素、倾向跟随体系/路径提示）按程序事实纠正，其余只标记。
 */
export function runReviewPipeline({ parsed, analysis }) {
  const review = normalizeReview(parsed, collectDetectedCombos(analysis), collectFactKeys(analysis))
  review.repairs = repairReviewConsistency(review, analysis?.closure, analysis?.meta)
  review.consistency = checkVerdictConsistency(review, analysis?.closure, analysis?.meta)
  return review
}

function structureLine(structure) {
  const names = (list) => (list?.length ? `（${list.join('、')}）` : '')
  const damage = Object.entries(structure.damageMix)
    .filter(([, count]) => count > 0)
    .map(([type, count]) => `${{ phys: '物理', magic: '法术', true: '真实', mixed: '混合' }[type]}${count}`)
    .join('/')
  return [
    `前排承伤 ${structure.front}/15`,
    `硬开团 ${structure.engageCount} 人${names(structure.hardEngage)}`,
    `保人型 ${structure.peelCount} 人${names(structure.protectors)}`,
    `远程消耗 ${structure.pokeScore}`,
    `爆发型 ${structure.burstCount} 人`,
    `控制 ${structure.controlScore}`,
    `机动均值 ${structure.mobilityAvg}`,
    `伤害分布 ${damage}`,
    `强势期 前中期${structure.phaseCount.early}/中期${structure.phaseCount.mid}/后期${structure.phaseCount.late}`,
  ].join('，')
}

function teamSynergyLines(label, analysis, side) {
  const lines = [`${label}：`]
  const strong = analysis.combos.filter((combo) => combo.tier === 'strong')
  const conditional = analysis.combos.filter((combo) => combo.tier === 'conditional')
  const keyOf = (combo) => `combo.${side}.${analysis.combos.indexOf(combo)}`

  if (strong.length) {
    lines.push('  · 成型的强协同：')
    for (const combo of strong) {
      lines.push(`    - [${keyOf(combo)}] ${combo.heroes.join(' + ')}（${combo.name}）：${combo.mechanism}`)
    }
  }
  if (conditional.length) {
    lines.push('  · 条件协同（需满足前提才成立）：')
    for (const combo of conditional) {
      lines.push(`    - [${keyOf(combo)}] ${combo.heroes.join(' + ')}（${combo.name}），条件：${combo.need || '阵容完整度'}；${combo.mechanism}`)
    }
  }
  if (!analysis.combos.length) lines.push('  · 未形成记录在案的成型搭配')

  if (analysis.broken.length) {
    lines.push('  · 被对方禁用拆掉的搭配：')
    for (const item of analysis.broken) {
      lines.push(`    - ${item.held} 的 ${item.name} 缺少 ${item.missing}，该组合无法成立`)
    }
  }

  lines.push(`  · [structure.${side}] 结构指标：${structureLine(analysis.structure)}`)
  if (analysis.findings.length) {
    lines.push('  · 结构结论（程序判定，可直接引用）：')
    for (const finding of analysis.findings) {
      lines.push(`    - [${finding.level === 'strong' ? '优势' : '短板'}] ${finding.title}：${finding.detail}`)
    }
  }
  return lines
}

export function buildSynergyBlock(analysis) {
  if (!analysis) return ''
  const lines = [
    '【阵容协同与结构】以下内容由程序依据英雄定位标签计算得出，属于确定事实，不需要你重新推导，但必须解释它的实战含义。行首方括号内的编号是该条事实的 factKey，引用时必须原样写出。',
    '',
    ...teamSynergyLines('蓝方', analysis.blue, 'blue'),
    '',
    ...teamSynergyLines('红方', analysis.red, 'red'),
  ]
  if (analysis.crossNotes.length) {
    lines.push('', '双方对照：', ...analysis.crossNotes.map((note) => `- ${note}`))
  }
  lines.push(
    '',
    '使用要求：',
    '- 标签是结构化定位摘要，代表"这个英雄能提供什么功能"，不是技能数值；若与你对英雄的理解冲突，以实际技能为准，但不得因此忽略组合结论。',
    '- 组合库只收录机制明确的常见搭配，另外一部分由英雄功能标签在运行时推导；两类都代表该协同客观存在，必须体现。',
  )
  return lines.join('\n')
}
export function buildMatchupBlock(analysis) {
  if (!analysis) return { text: '（本次未提供五轴对局模型）', keys: [] }
  const keys = []
  const lines = []
  if (!analysis.axes && !analysis.meta) return { text: '（本次未提供五轴对局模型）', keys: [] }

  if (analysis.axes) {
    lines.push('【五轴对局模型】程序按英雄功能标签计算，0-100 是相对单人满分的五人上限，两侧独立计分，不相加为 100。分值接近时应当明确说「接近」，不要硬造差距。')
    for (const key of ['lane', 'skirmish', 'rotate', 'teamfight', 'siege']) {
      const item = analysis.axes[key]
      if (!item) continue
      const factKey = `axes.${key}`
      keys.push(factKey)
      const lead = Math.abs(item.diff) < 6 ? '两队接近' : item.diff > 0 ? `蓝方领先 ${item.diff}` : `红方领先 ${-item.diff}`
      const shape = item.blueShape || item.redShape
        ? `；团战环节：蓝方 ${item.blueShape?.join('、') || '无突出结构'}，红方 ${item.redShape?.join('、') || '无突出结构'}`
        : ''
      lines.push(
        `- [${factKey}] ${AXIS_LABEL[key]}：蓝 ${item.blue} / 红 ${item.red}，${lead}；蓝方主要贡献 ${item.blueDrivers.join('、') || '—'}，红方主要贡献 ${item.redDrivers.join('、') || '—'}${shape}`,
      )
    }
  } else {
    lines.push('【五轴对局模型】（本次数据不足，未生成）')
  }

  if (analysis.lanes?.length) {
    lines.push('', '【逐路对位】分路以教练排布为准（未手动排布时按主路自动落位），标「补位」表示该英雄本局不站自己最擅长的分路，评价这条线时要考虑这一点；标「无人」表示该路没有对位英雄，不能编造对位关系。')
    analysis.lanes.forEach((row, index) => {
      const factKey = `lanes.${index}`
      keys.push(factKey)
      const label = (item) => `${item.name}（${item.score}${item.natural ? '' : '，补位'}）`
      const b = row.blue ? `蓝方 ${label(row.blue)}` : '蓝方无人'
      const r = row.red ? `红方 ${label(row.red)}` : '红方无人'
      if (row.vacant) {
        lines.push(`- [${factKey}] ${row.lane}：${b} vs ${r}，不存在对位压制关系`)
        return
      }
      const lead = row.leader === 'even' ? '双方持平' : `${row.leader === 'blue' ? '蓝方' : '红方'}领先 ${Math.abs(row.edge)}`
      const why = row.driver.length ? `；依据：${row.driver.join('、')}` : ''
      lines.push(`- [${factKey}] ${row.lane}：${b} vs ${r}，${lead}${why}`)
    })
  }

  if (analysis.closure) {
    const { blue, red, gap, hint, paths } = analysis.closure
    lines.push(
      '',
      '【体系闭环度】把团战拆成必须成立的环节，逐项判「有 / 没有」，不做加权求和——缺一个环节，其余环节都会打折。这是唯一能把「体系」和「对线」分开看的量。',
    )
    for (const [side, team] of [['blue', blue], ['red', red]]) {
      if (!team) continue
      const factKey = `closure.${side}`
      keys.push(factKey)
      const detail = team.checks.map((check) => `${check.ok ? '✓' : '✗'} ${check.label}（${check.detail}）`).join('；')
      const missing = team.missing.length ? `；缺口：${team.missing.join('、')}` : '；无缺口'
      lines.push(`- [${factKey}] ${side === 'blue' ? '蓝方' : '红方'} ${team.passed}/${team.total} 环节成立，${team.tier} 档「${team.tierLabel}」：${detail}${missing}`)
    }
    keys.push('closure.hint')
    lines.push(`- [closure.hint] 体系对比：${hint.text}（通过环节数差 ${Math.abs(gap)}）`)

    if (paths) {
      lines.push(
        '',
        '【胜利路径】三条路（正面团战 / 推进拆塔 / 单抓分带）逐条判「自己走不走得通 + 对方解不解得掉」。可执行 = 自己能打且对方解不掉；受制 = 自己能打但对方有对应手段；被封死 = 自身条件不足或对方完全克制。',
      )
      for (const [side, team] of [['blue', paths.blue], ['red', paths.red]]) {
        const factKey = `path.${side}`
        keys.push(factKey)
        const detail = team.paths.map((path) => `${path.label}【${path.statusLabel}】${path.detail}`).join('；')
        lines.push(`- [${factKey}] ${side === 'blue' ? '蓝方' : '红方'}可执行 ${team.usable} 条、被封死 ${team.blocked} 条：${detail}`)
      }
      keys.push('path.hint')
      lines.push(`- [path.hint] 路径对比：${paths.text}`)
    }
  }

  if (analysis.meta) {
    const { blue, red, diff } = analysis.meta
    const noSample = (team) => (team.noSample.length
      ? `未登场 ${team.noSample.length} 人：${team.noSample.join('、')}`
      : '全员有样本')
    lines.push(
      '',
      '【版本强度】本赛季 KPL 出场次数与胜率的合成分（0-100），出场越多、胜率越高分越高。未登场记「没有样本」，不等于弱——新英雄刚进池子也会是 0 场，不得据此判定英雄强弱。',
    )
    for (const [side, team] of [['blue', blue], ['red', red]]) {
      const factKey = `meta.${side}`
      keys.push(factKey)
      const avg = team.avg === null ? '无有效样本' : team.avg
      lines.push(`- [${factKey}] ${side === 'blue' ? '蓝方' : '红方'}版本强度 ${avg}（有效样本 ${team.knownCount} 人，${noSample(team)}）：${describeMembers(team)}`)
    }
    if (diff !== null) {
      const gap = Math.abs(diff)
      const side = diff > 0 ? '蓝方' : '红方'
      const tail = analysis.meta.evenNoSample
        ? '；双方未登场人数相同，差距不来自缺样本'
        : '；双方未登场人数不同，解读时须说明这一点'
      // 样本不足时差值仍是事实，但不能写成「占优」——那等于让一两个人的均分代表全队
      const conclusion = analysis.meta.sampleReady === false
        ? `有效样本不足（蓝 ${analysis.meta.blue.knownCount} 人 / 红 ${analysis.meta.red.knownCount} 人，各需至少 ${analysis.meta.minSample} 人），版本层本轮不参与裁决，差 ${gap} 分只作参考`
        : gap < 10
          ? `两队接近（差 ${gap}）`
          : `${side}版本层占优 ${gap} 分`
      lines.push(`- [meta.diff] 版本层结论：${conclusion}${tail}`)
      keys.push('meta.diff')
    }
    if (analysis.meta.policy) {
      keys.push('meta.policy')
      lines.push(`- [meta.policy] 本轮用法：${analysis.meta.policy.text}`)
    }
  }

  if (analysis.axisNotes?.length) {
    lines.push('', '五轴结论：', ...analysis.axisNotes.map((note) => `- ${note}`))
  }
  return { text: lines.join('\n'), keys }
}

// 返回给前端用于核对的结构化分析
export function buildSynergyBasis(analysis) {
  if (!analysis) return null
  const pick = (side) => ({
    combos: side.combos,
    broken: side.broken,
    structure: side.structure,
    findings: side.findings,
  })
  return {
    blue: pick(analysis.blue),
    red: pick(analysis.red),
    crossNotes: analysis.crossNotes,
    axes: analysis.axes,
    lanes: analysis.lanes,
    axisNotes: analysis.axisNotes,
    meta: analysis.meta,
    closure: analysis.closure,
    radar: analysis.radar
      ? {
          corpusSize: analysis.radar.blue.corpusSize,
          axes: RADAR_KEYS.map((key, i) => ({
            key,
            blueRaw: analysis.radar.blue.raw[i],
            redRaw: analysis.radar.red.raw[i],
            bluePct: analysis.radar.blue.pct[i],
            redPct: analysis.radar.red.pct[i],
          })),
        }
      : null,
  }
}

/** 收集本轮事实块里真实存在的 factKey，供服务端校验模型引用 */
export function collectFactKeys(analysis) {
  if (!analysis) return new Set()
  const keys = new Set(['structure.blue', 'structure.red'])
  for (const side of ['blue', 'red']) {
    analysis[side].combos.forEach((_, index) => keys.add(`combo.${side}.${index}`))
  }
  if (analysis.axes) for (const key of Object.keys(analysis.axes)) keys.add(`axes.${key}`)
  if (analysis.lanes) analysis.lanes.forEach((_, index) => keys.add(`lanes.${index}`))
  if (analysis.meta) {
    keys.add('meta.blue')
    keys.add('meta.red')
    if (analysis.meta.diff !== null) keys.add('meta.diff')
    if (analysis.meta.policy) keys.add('meta.policy')
  }
  if (analysis.closure) {
    keys.add('closure.blue')
    keys.add('closure.red')
    keys.add('closure.hint')
    if (analysis.closure.paths) {
      keys.add('path.blue')
      keys.add('path.red')
      keys.add('path.hint')
    }
  }
  return keys
}


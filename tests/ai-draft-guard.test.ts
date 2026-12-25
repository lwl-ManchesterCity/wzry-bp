import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { createSynergyEngine } from '../shared/core/synergy.mjs'
import {
  MODEL_CHOICE_GAP,
  MODEL_TEMPERATURE,
  buildDecisionContext,
  createDraftAdvisor,
  modelMenu,
} from '../shared/core/ai-draft.mjs'
import { styleForGame } from '../shared/styles.mjs'
import type { Hero } from '../src/types'

const root = path.resolve(__dirname, '..')
const heroes: Hero[] = JSON.parse(readFileSync(path.join(root, 'src/data/heroes.json'), 'utf8'))
const synergy = JSON.parse(readFileSync(path.join(root, 'src/data/hero-synergy.json'), 'utf8'))
const macro = JSON.parse(readFileSync(path.join(root, 'src/data/hero-macro.json'), 'utf8'))
const kplStats = JSON.parse(readFileSync(path.join(root, 'src/data/kpl-stats.json'), 'utf8'))
const heroMap = new Map(heroes.map((hero) => [hero.id, hero]))

let advisor: ReturnType<typeof createDraftAdvisor>

beforeAll(() => {
  const synergyEngine = createSynergyEngine({ synergy, heroes, macro })
  advisor = createDraftAdvisor({ heroes, heroMap, kplStats, synergyEngine, synergy, macro })
})

const planKey = (item: { plan?: { names?: string[] } | null }) => [...(item.plan?.names || [])].sort().join('+')
const idOf = (name: string) => heroes.find((hero) => hero.name === name)!.id

/** 取一个真实局面下 AI 这一手的「前 5 名」与「闸门内菜单」 */
function stateOf(type: 'ban' | 'pick', aiSide: 'blue' | 'red', lineups: Record<'blue' | 'red', string[]>, seed: string) {
  const picks = { blue: lineups.blue.map(idOf), red: lineups.red.map(idOf) }
  const used = new Set([...picks.blue, ...picks.red])
  const ranked = advisor.rank({
    teamPicks: type === 'ban' ? picks[aiSide === 'blue' ? 'red' : 'blue'] : picks[aiSide],
    available: heroes.filter((hero) => !used.has(hero.id)).map((hero) => hero.id),
    myPicks: picks[aiSide],
    oppPicks: picks[aiSide === 'blue' ? 'red' : 'blue'],
    limit: 8,
    mode: type,
    style: styleForGame(seed, 1, 0),
    seed,
    step: picks.blue.length + picks.red.length,
  })
  return { type, offered: ranked.slice(0, 5), menu: modelMenu(ranked, type) }
}

// 从真实对局里取的几个选人局面：开局首抢、中段、最后一手补打野
const pickStates = [
  { aiSide: 'blue' as const, lineups: { blue: [], red: [] } },
  { aiSide: 'red' as const, lineups: { blue: ['盾山'], red: [] } },
  { aiSide: 'blue' as const, lineups: { blue: ['哪吒', '女娲'], red: ['盾山', '黄忠'] } },
  { aiSide: 'red' as const, lineups: { blue: ['镜', '鬼谷子', '元流之子(坦克)', '鲁班七号'], red: ['盾山', '黄忠', '沈梦溪', '关羽'] } },
]

describe('模型取舍的闸门 modelMenu', () => {
  it('前 5 名里只留与第 1 名分差在闸门以内的，保持原名次', () => {
    const menu = modelMenu([
      { id: 1, score: 220.8 },
      { id: 2, score: 217.5 },
      { id: 3, score: 223.0 },
      { id: 4, score: 210.0 },
      { id: 5, score: 219.0 },
      { id: 6, score: 220.5 },
    ], 'pick')
    // 第 3 名分数比第 1 名高，照常保留；第 4 名低 10.8 被挡掉；第 6 名分数再接近也不在前 5 里
    expect(menu.map((item) => item.id)).toEqual([1, 2, 3, 5])
  })

  it('禁人按「禁后对手整队分的下降值」算，不看合成分', () => {
    const menu = modelMenu([
      { id: 1, score: 439, banImpact: 52.2 },
      { id: 2, score: 252, banImpact: 48.4 },
      { id: 3, score: 247, banImpact: 50.5 },
    ], 'ban')
    // 第 2 名合成分只差一点，但禁用收益少了 3.8，是明显更差的禁人
    expect(menu.map((item) => item.id)).toEqual([1, 3])
  })

  it('正好卡在闸门上的同方案成员不会被浮点误差挡掉', () => {
    // 4.4 − 1.1 = 3.3000…03
    const menu = modelMenu([{ id: 1, score: 226.5 }, { id: 2, score: 223.2 }, { id: 3, score: 223.1 }], 'pick')
    expect(menu.map((item) => item.id)).toEqual([1, 2])
  })

  it('输入为空时返回空列表', () => {
    expect(modelMenu([], 'pick')).toEqual([])
    expect(modelMenu(null, 'ban')).toEqual([])
  })

  it(`阈值 ${MODEL_CHOICE_GAP}：同一套最佳方案的全员都在闸门内，更弱的方案被挡在外面`, () => {
    // 3.3 的来历：同方案候选之间只差「灵活度加成」1.1×出现次数，成员之间最多差 3 档。
    // 这里用真实局面验证这层含义——数据变了导致同方案成员被挡掉，就要重新量。
    expect(MODEL_CHOICE_GAP).toBe(3.3)
    let siblings = 0
    let shrunkPicks = 0
    const states = [
      ...pickStates.map((state) => stateOf('pick', state.aiSide, state.lineups, 'guard-a')),
      stateOf('ban', 'blue', { blue: [], red: [] }, 'diag-0'),
    ]
    for (const state of states) {
      const [top, ...rest] = state.offered
      // 规则首选永远在菜单里，且是第一个
      expect(state.menu[0]).toBe(top)
      if (state.type === 'pick') {
        for (const item of rest.filter((candidate) => planKey(candidate) && planKey(candidate) === planKey(top))) {
          siblings += 1
          expect(state.menu).toContain(item)
        }
        if (state.menu.length < state.offered.length) shrunkPicks += 1
      }
    }
    expect(siblings).toBeGreaterThan(2)
    // 最后一手补打野那个局面：更弱的方案被闸门挡在外面，只有同档位（分差 <= MODEL_CHOICE_GAP）能留给模型
    const lastPick = states[states.length - 2]
    expect(lastPick.offered.length).toBe(5)
    expect(lastPick.menu.length).toBeLessThan(lastPick.offered.length)
    for (const item of lastPick.menu) {
      expect(lastPick.offered[0].score - item.score).toBeLessThanOrEqual(MODEL_CHOICE_GAP + 1e-6)
    }
    expect(shrunkPicks).toBeGreaterThan(0)
    // 首禁（diag-0）：留进菜单的禁人方案与第 1 名分差均在闸门内，被挡掉的均超过闸门
    const firstBan = states[states.length - 1]
    const topDrop = firstBan.offered[0].oppDrop ?? 0
    for (const item of firstBan.menu) {
      expect(topDrop - (item.oppDrop ?? 0)).toBeLessThanOrEqual(MODEL_CHOICE_GAP + 1e-6)
    }
    for (const item of firstBan.offered.slice(firstBan.menu.length)) {
      expect(topDrop - (item.oppDrop ?? 0)).toBeGreaterThan(MODEL_CHOICE_GAP - 1e-6)
    }
  }, 20000)
})

describe('交给模型的候选文案', () => {
  const base = {
    side: 'blue' as const,
    sideName: '蓝色方',
    gameNumber: 1,
    picks: [] as string[],
    oppPicks: [] as string[],
    banCount: 1,
    style: null,
    memory: [] as string[],
  }

  it('选人候选带整队评分', () => {
    const text = buildDecisionContext({
      ...base,
      type: 'pick',
      candidates: [{ id: 521, name: '海月', lane: '中路', score: 220.8, reasons: ['整队方案：海月、大乔、伽罗、哪吒、影', '成型组合：保护链'] }],
    })
    expect(text).toContain('heroId 521 = 海月（中路，整队评分 220.8，整队方案：海月、大乔、伽罗、哪吒、影；成型组合：保护链）')
    expect(text).toContain('括号里的数值是程序比较的结果')
  })

  it('禁人候选带禁后损失，理由里的原句不重复', () => {
    const text = buildDecisionContext({
      ...base,
      type: 'ban',
      candidates: [{ id: 189, name: '鲁班大师', lane: '游走', score: 280, banImpact: 34.08, reasons: ['禁后对手最佳整队评分下降 34.1', '补充前排承伤'] }],
    })
    expect(text).toContain('heroId 189 = 鲁班大师（游走，禁后对手整队评分下降 34.1，补充前排承伤）')
  })

  it('没有禁用收益的禁人候选也给出数字，不留空', () => {
    const text = buildDecisionContext({ ...base, type: 'ban', candidates: [{ id: 7, name: '某英雄', lane: '', reasons: [] }] })
    expect(text).toContain('heroId 7 = 某英雄（禁后对手整队评分下降 0.0）')
  })

  it('temperature 钉死为 0.5（带评分后同分档内更稳：同一局面重复问最多 2 种选择，0.95 时 3 种）', () => {
    expect(MODEL_TEMPERATURE).toBe(0.5)
  })
})

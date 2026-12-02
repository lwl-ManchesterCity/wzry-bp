import { describe, expect, it } from 'vitest'
import {
  buildSeriesSave,
  parseSeriesSave,
  SERIES_STATE_KEY,
  SERIES_STATE_VERSION,
  type SeriesSaveInput,
} from '../src/engine/series-storage'
import type { Game, SeriesSettings } from '../src/types'

const settings: SeriesSettings = {
  mode: 'global',
  format: 7,
  ruleset: 'kpl2026',
  opponent: 'ai',
  humanSide: 'blue',
}

const game: Game = {
  number: 1,
  isPeak: false,
  actions: [
    { side: 'blue', type: 'ban', heroId: 1 },
    { side: 'red', type: 'ban', heroId: 2 },
    { side: 'blue', type: 'pick', heroId: 3 },
  ],
  completedAt: '2026-11-18T10:00:00.000Z',
}

function input(overrides: Partial<SeriesSaveInput> = {}): SeriesSaveInput {
  return {
    settings,
    blueName: '我方',
    redName: 'DeepSeek',
    seriesSeed: 'seed-1',
    seriesIndex: 3,
    previousGames: [],
    currentGame: game,
    manualLanes: { blue: { 3: 2 }, red: {} },
    aiHistory: [{
      gameNumber: 1,
      step: 3,
      side: 'red',
      type: 'pick',
      heroId: 4,
      heroName: '英雄4',
      reason: '补开团',
      engine: 'rules',
      style: { key: 'engage', label: '强开团', summary: '先手开团' },
      shortlist: [{
        heroId: 4,
        name: '英雄4',
        lane: '游走',
        score: 120,
        reasons: ['补上主动开团手段'],
        lineup: null,
        banImpact: null,
        banTarget: null,
      }],
    }],
    ...overrides,
  }
}

describe('系列赛存档', () => {
  it('完整存档可以原样解析回来', () => {
    const save = buildSeriesSave(input())
    const parsed = parseSeriesSave(JSON.stringify(save))
    expect(parsed).not.toBeNull()
    expect(parsed!.version).toBe(SERIES_STATE_VERSION)
    expect(parsed!.settings).toEqual(settings)
    expect(parsed!.currentGame.actions).toHaveLength(3)
    expect(parsed!.manualLanes.blue).toEqual({ 3: 2 })
    expect(parsed!.aiHistory).toHaveLength(1)
    expect(parsed!.aiHistory[0].heroName).toBe('英雄4')
    expect(parsed!.seriesSeed).toBe('seed-1')
    expect(parsed!.seriesIndex).toBe(3)
  })

  it('没有存档、坏 JSON、版本不符都按新系列赛处理', () => {
    expect(parseSeriesSave(null)).toBeNull()
    expect(parseSeriesSave('')).toBeNull()
    expect(parseSeriesSave('{oops')).toBeNull()
    expect(parseSeriesSave(JSON.stringify({ ...buildSeriesSave(input()), version: 999 }))).toBeNull()
  })

  it('关键字段不合法时整份丢弃，避免半截状态带崩对局', () => {
    const save = buildSeriesSave(input())
    expect(parseSeriesSave(JSON.stringify({ ...save, settings: { ...settings, format: 9 } }))).toBeNull()
    expect(parseSeriesSave(JSON.stringify({ ...save, currentGame: { ...game, actions: 'nope' } }))).toBeNull()
    expect(parseSeriesSave(JSON.stringify({ ...save, previousGames: [{ number: 1 }] }))).toBeNull()
    expect(parseSeriesSave(JSON.stringify({ ...save, manualLanes: { blue: {}, red: null } }))).toBeNull()
  })

  it('局号/巅峰局标记与赛制对不上的存档整份丢弃', () => {
    const previous = { ...game, number: 1 }
    const current = { ...game, number: 2 }
    const valid = buildSeriesSave(input({ previousGames: [previous], currentGame: current }))
    expect(parseSeriesSave(JSON.stringify(valid))).not.toBeNull()

    // 当前局号跳号
    const skipped = buildSeriesSave(input({ previousGames: [previous], currentGame: { ...current, number: 3 } }))
    expect(parseSeriesSave(JSON.stringify(skipped))).toBeNull()
    // 归档局号不连续
    const gap = buildSeriesSave(input({ previousGames: [{ ...previous, number: 2 }], currentGame: current }))
    expect(parseSeriesSave(JSON.stringify(gap))).toBeNull()
    // 第 2 局不可能是巅峰对决
    const peak = buildSeriesSave(input({ previousGames: [previous], currentGame: { ...current, isPeak: true } }))
    expect(parseSeriesSave(JSON.stringify(peak))).toBeNull()
  })

  it('AI 历史里单条损坏只丢那一条，其余照常恢复', () => {
    const save = buildSeriesSave(input())
    const broken = { ...save, aiHistory: [save.aiHistory[0], { gameNumber: 'x' }] }
    const parsed = parseSeriesSave(JSON.stringify(broken))
    expect(parsed).not.toBeNull()
    expect(parsed!.aiHistory).toHaveLength(1)
  })

  it('存档键名固定，旧页面不会误读别的数据', () => {
    expect(SERIES_STATE_KEY).toBe('wzry-bp-series-state')
  })
})

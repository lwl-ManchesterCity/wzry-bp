import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { useDraft } from '../src/composables/useDraft'
import { addAction, createGame, getSteps } from '../src/engine/draft'
import { parseSeriesSave, SERIES_STATE_KEY } from '../src/engine/series-storage'
import type { Hero } from '../src/types'

const heroes: Hero[] = Array.from({ length: 20 }, (_, index) => ({
  id: index + 1,
  name: `英雄${index + 1}`,
  title: '',
  avatar: '',
  classId: 1,
  laneIds: [1],
  pickGroup: `hero-${index + 1}`,
}))

let store: Map<string, string>

beforeEach(() => {
  store = new Map()
  ;(globalThis as any).window = {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, String(value)) },
      removeItem: (key: string) => { store.delete(key) },
      clear: () => store.clear(),
      key: (index: number) => [...store.keys()][index] ?? null,
      get length() { return store.size },
    },
    confirm: () => true,
  }
})

afterEach(() => {
  delete (globalThis as any).window
})

async function flush() {
  await nextTick()
  await nextTick()
}

/** 存档校验只要求归档局号连续且非巅峰；测试里不用把六局真打完 */
function archivedGames(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    number: index + 1,
    isPeak: false,
    actions: [],
    completedAt: '2026-12-01T00:00:00.000Z',
  }))
}

describe('系列赛记录持久化', () => {
  it('落子后自动写入本机存档', async () => {
    const draft = useDraft(heroes)
    draft.settings.opponent = 'ai'
    draft.settings.humanSide = 'blue'
    draft.confirmHero(1)
    await flush()

    const save = parseSeriesSave(store.get(SERIES_STATE_KEY) ?? null)
    expect(save).not.toBeNull()
    expect(save!.settings.opponent).toBe('ai')
    expect(save!.currentGame.actions.map((action) => action.heroId)).toEqual([1])
  })

  it('刷新后恢复同一系列赛的进度、设置与种子', async () => {
    const first = useDraft(heroes)
    first.settings.opponent = 'ai'
    first.settings.humanSide = 'red'
    first.seriesSeed.value = 'fixed-seed'
    first.confirmHero(1)
    await flush()

    const restored = useDraft(heroes)
    expect(restored.currentGame.value.actions.map((action) => action.heroId)).toEqual([1])
    expect(restored.settings.opponent).toBe('ai')
    expect(restored.settings.humanSide).toBe('red')
    expect(restored.seriesSeed.value).toBe('fixed-seed')
    expect(restored.seriesIndex.value).toBe(first.seriesIndex.value)
  })

  it('AI 逐手历史随存档保留，撤销后清掉没发生过的记录', async () => {
    const draft = useDraft(heroes)
    draft.settings.opponent = 'ai'
    draft.previousGames.value = archivedGames(6)
    draft.currentGame.value = createGame(7, 7)
    draft.confirmHero(1)
    draft.recordAiTurn({
      gameNumber: 7,
      step: 1,
      side: 'red',
      type: 'pick',
      heroId: 5,
      heroName: '英雄5',
      reason: '补开团',
      engine: 'rules',
      style: null,
      shortlist: [],
    })
    await flush()

    const restored = useDraft(heroes)
    expect(restored.aiHistory.value).toHaveLength(1)
    expect(restored.aiHistory.value[0].heroName).toBe('英雄5')

    restored.undo()
    await flush()
    expect(restored.aiHistory.value).toHaveLength(0)
  })

  it('进入下一局后上一局随存档恢复', async () => {
    const draft = useDraft(heroes)
    let heroId = 1
    for (const step of getSteps('kpl2026')) {
      addAction(
        draft.currentGame.value,
        { side: step.side, type: step.type, heroId },
        draft.previousGames.value,
        draft.settings,
        heroes,
      )
      heroId += 1
    }
    expect(draft.complete.value).toBe(true)
    draft.nextGame()
    await flush()

    const restored = useDraft(heroes)
    expect(restored.previousGames.value).toHaveLength(1)
    expect(restored.previousGames.value[0].actions).toHaveLength(20)
    expect(restored.currentGame.value.number).toBe(2)
  })

  it('巅峰对决选满后刷新，恢复时把选择权交给还缺人的一方', async () => {
    const first = useDraft(heroes)
    first.settings.opponent = 'ai'
    first.settings.humanSide = 'blue'
    first.previousGames.value = archivedGames(6)
    first.currentGame.value = createGame(7, 7)
    for (let id = 1; id <= 5; id += 1) {
      addAction(
        first.currentGame.value,
        { side: 'blue', type: 'pick', heroId: id },
        first.previousGames.value,
        first.settings,
        heroes,
      )
    }
    await flush()

    const restored = useDraft(heroes)
    expect(restored.peakSide.value).toBe('red')
    expect(restored.aiTurn.value).toBe(true)
  })

  it('本机存储不可写时提示记录未保存，对局照常推进', async () => {
    ;(globalThis as any).window.localStorage.setItem = () => { throw new Error('quota exceeded') }
    const draft = useDraft(heroes)
    draft.confirmHero(1)
    await flush()
    expect(draft.storageError.value).toBe(true)
    expect(draft.currentGame.value.actions).toHaveLength(1)
  })

  it('重开本局只在确认后清空，并返回是否真的清了', async () => {
    const draft = useDraft(heroes)
    expect(draft.resetCurrentGame()).toBe(false)
    draft.confirmHero(1)
    expect(draft.resetCurrentGame()).toBe(true)
    expect(draft.currentGame.value.actions).toHaveLength(0)
  })

  it('新建系列赛会清空进度与 AI 历史', async () => {
    const draft = useDraft(heroes)
    draft.confirmHero(1)
    draft.recordAiTurn({
      gameNumber: 1,
      step: 1,
      side: 'red',
      type: 'pick',
      heroId: 5,
      heroName: '英雄5',
      reason: 'test',
      engine: 'rules',
      style: null,
      shortlist: [],
    })
    await flush()

    draft.resetSeries()
    await flush()
    const save = parseSeriesSave(store.get(SERIES_STATE_KEY) ?? null)
    expect(save).not.toBeNull()
    expect(save!.currentGame.actions).toHaveLength(0)
    expect(save!.previousGames).toHaveLength(0)
    expect(save!.aiHistory).toHaveLength(0)
  })
})

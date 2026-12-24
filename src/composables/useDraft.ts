import { computed, reactive, ref, watch } from 'vue'
import {
  addAction,
  createGame,
  getCurrentStep,
  getGlobalUsedIds,
  getSideHeroIds,
  getUnavailableReason,
  isDraftComplete,
  removePeakPick,
  undoLastAction,
} from '../engine/draft'
import { applyLaneDrop, invertLineup, resolveLanes, type LaneLineup } from '../engine/lineup'
import { buildSeriesSave, parseSeriesSave, SERIES_STATE_KEY } from '../engine/series-storage'
import type {
  ActionType,
  AiTurnRecord,
  Game,
  Hero,
  SeriesSettings,
  Side,
} from '../types'

/** laneId -> heroId，由选择结果算出的默认分路 */
type LaneMap = LaneLineup

/** 每场系列赛换一个种子：AI 的思路与同分排序都由它决定，换一场就不是同一份答卷 */
function newSeriesSeed() {
  return Math.random().toString(36).slice(2, 10)
}

/**
 * 第几场系列赛记在本地：刷新页面也不会让 AI 退回第一种打法，
 * 否则每次重开浏览器都从同一个思路开始，看起来还是固定套路。
 */
const SERIES_KEY = 'wzry-bp-series-index'

function readSeriesIndex() {
  try {
    const raw = Number(window.localStorage.getItem(SERIES_KEY))
    return Number.isFinite(raw) && raw > 0 ? raw : 0
  } catch {
    return 0
  }
}

function bumpSeriesIndex() {
  const next = readSeriesIndex() + 1
  try {
    window.localStorage.setItem(SERIES_KEY, String(next))
  } catch {
    // 隐私模式下 localStorage 不可写，退化成内存计数
  }
  return next
}

/** 读本机存档；隐私模式或损坏数据都按「没有存档」处理 */
function readSavedSeries() {
  try {
    return parseSeriesSave(window.localStorage.getItem(SERIES_STATE_KEY))
  } catch {
    return null
  }
}

export function useDraft(heroes: Hero[]) {
  const heroMap = new Map(heroes.map((hero) => [hero.id, hero]))
  const saved = readSavedSeries()
  const settings = reactive<SeriesSettings>(saved?.settings ?? {
    mode: 'global',
    format: 7,
    ruleset: 'kpl2026',
    opponent: 'human',
    humanSide: 'blue',
    blueCoachId: 'builtin',
    redCoachId: 'builtin',
  })
  const previousGames = ref<Game[]>(saved?.previousGames ?? [])
  const seriesSeed = ref(saved?.seriesSeed || newSeriesSeed())
  /** 第几场系列赛：AI 的思路按它轮转，保证每开一场新系列赛就换打法 */
  const seriesIndex = ref(saved?.seriesIndex ?? readSeriesIndex())
  const currentGame = ref<Game>(saved?.currentGame ?? createGame(1, settings.format))
  const blueName = ref(saved?.blueName ?? '蓝色方')
  const redName = ref(saved?.redName ?? '红色方')
  const selectedHeroId = ref<number | null>(null)
  const peakSide = ref<Side>('blue')
  const peakRevealed = ref(false)
  const error = ref('')
  /** 手动排布的分路：heroId -> laneId，只存被拖过的整队结果 */
  const manualLanes = reactive<Record<Side, LaneLineup>>({
    blue: saved?.manualLanes.blue ?? {},
    red: saved?.manualLanes.red ?? {},
  })
  /** AI 每手的候选依据，随系列赛一起落盘，复盘时逐手展开 */
  const aiHistory = ref<AiTurnRecord[]>(saved?.aiHistory ?? [])
  /** 本机存储不可写（隐私模式/配额满）时置 true，界面上提示记录只存在内存里 */
  const storageError = ref(false)

  // 巅峰对决刷新恢复：如果当前操作方已经选满，交还给还缺人的一方。
  // 否则「人类已选 5 人、AI 还没开始」时刷新，peakSide 回到人类，局面会再次卡死。
  if (currentGame.value.isPeak) {
    const blueCount = getSideHeroIds(currentGame.value, 'blue', 'pick').length
    const redCount = getSideHeroIds(currentGame.value, 'red', 'pick').length
    if (blueCount >= 5 && redCount < 5) peakSide.value = 'red'
    else if (redCount >= 5 && blueCount < 5) peakSide.value = 'blue'
  }

  const currentStep = computed(() => getCurrentStep(currentGame.value, settings.ruleset, settings.mode))
  const activeSide = computed<Side>(() => (
    currentGame.value.isPeak ? peakSide.value : currentStep.value?.side ?? 'blue'
  ))
  const activeType = computed<ActionType>(() => (
    currentGame.value.isPeak ? 'pick' : currentStep.value?.type ?? 'pick'
  ))
  const complete = computed(() => isDraftComplete(currentGame.value, settings.ruleset, settings.mode))
  /** 人机对战时模型执掌的一方 */
  const aiSide = computed<Side>(() => (settings.humanSide === 'blue' ? 'red' : 'blue'))
  /** 当前这一步是否轮到模型出手 */
  const aiTurn = computed(() => {
    if (complete.value) return false
    if (settings.opponent === 'ai-vs-ai') {
      if (currentGame.value.isPeak) {
        return getSideHeroIds(currentGame.value, peakSide.value, 'pick').length < 5
      }
      return true
    }
    if (settings.opponent !== 'ai') return false
    if (currentGame.value.isPeak) {
      // 巅峰对决双方各自秘密选满 5 人，模型也需要把自己的阵容选完
      return peakSide.value === aiSide.value && getSideHeroIds(currentGame.value, aiSide.value, 'pick').length < 5
    }
    return activeSide.value === aiSide.value
  })
  /** 当前行动方使用的教练 ID */
  const activeCoachId = computed(() => (
    activeSide.value === 'blue'
      ? (settings.blueCoachId || 'builtin')
      : (settings.redCoachId || 'builtin')
  ))

  // 系列赛任何变化都落盘：刷新页面或关掉标签页后还能接着打。
  // 写失败（隐私模式、配额满）就退化成只存内存，不影响对局。
  watch(
    [settings, blueName, redName, seriesSeed, seriesIndex, previousGames, currentGame, manualLanes, aiHistory],
    () => {
      try {
        window.localStorage.setItem(SERIES_STATE_KEY, JSON.stringify(buildSeriesSave({
          settings: { ...settings },
          blueName: blueName.value,
          redName: redName.value,
          seriesSeed: seriesSeed.value,
          seriesIndex: seriesIndex.value,
          previousGames: previousGames.value,
          currentGame: currentGame.value,
          manualLanes: { blue: { ...manualLanes.blue }, red: { ...manualLanes.red } },
          aiHistory: aiHistory.value,
        })))
        storageError.value = false
      } catch {
        // 本机不可写时不中断对局，只把「没存上」暴露给界面
        storageError.value = true
      }
    },
    { deep: true },
  )

  function clearTransientState() {
    selectedHeroId.value = null
    peakSide.value = 'blue'
    peakRevealed.value = false
    error.value = ''
    manualLanes.blue = {}
    manualLanes.red = {}
  }

  /** 撤销/重开后，被撤掉的 AI 决策记录一并清掉，避免复盘里出现没发生过的选择 */
  function pruneAiHistory(gameNumber: number, keepSteps: number) {
    aiHistory.value = aiHistory.value.filter((record) => (
      record.gameNumber !== gameNumber || record.step < keepSteps
    ))
  }

  function recordAiTurn(record: AiTurnRecord) {
    aiHistory.value.push(record)
  }

  function resetSeries() {
    previousGames.value = []
    seriesSeed.value = newSeriesSeed()
    seriesIndex.value = bumpSeriesIndex()
    currentGame.value = createGame(1, settings.format)
    aiHistory.value = []
    clearTransientState()
  }

  function reasonFor(hero: Hero, side = activeSide.value, type = activeType.value) {
    if (complete.value) return '本局 BP 已完成'
    return getUnavailableReason({
      hero,
      side,
      type,
      game: currentGame.value,
      previousGames: previousGames.value,
      settings,
      heroes,
    })
  }

  function confirmHero(heroId: number) {
    error.value = ''
    try {
      const side = activeSide.value
      addAction(currentGame.value, {
        heroId,
        side,
        type: activeType.value,
      }, previousGames.value, settings, heroes)
      selectedHeroId.value = null
      // 巅峰对决双方各自选满 5 人：先选完的一方交还选择权。
      // 否则人机执蓝时人类选满后 peakSide 仍停在人类，AI 永远轮不到，局面卡死。
      if (currentGame.value.isPeak) {
        const other: Side = side === 'blue' ? 'red' : 'blue'
        const ownCount = getSideHeroIds(currentGame.value, side, 'pick').length
        const otherCount = getSideHeroIds(currentGame.value, other, 'pick').length
        if (ownCount >= 5 && otherCount < 5) peakSide.value = other
      }
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '操作失败，请重试'
    }
  }

  function undo() {
    const actions = currentGame.value.actions
    if (!actions.length) return
    if (settings.opponent === 'ai') {
      // 撤到人类上一手之前：只撤一手会留下 AI 的回合，它会同种子原样补回，撤销等于没撤
      let lastHuman = -1
      for (let index = actions.length - 1; index >= 0; index -= 1) {
        if (actions[index].side === settings.humanSide) {
          lastHuman = index
          break
        }
      }
      if (lastHuman < 0) return
      actions.splice(lastHuman)
      delete currentGame.value.completedAt
      if (currentGame.value.isPeak) peakSide.value = settings.humanSide
    } else {
      const removed = currentGame.value.actions[currentGame.value.actions.length - 1]
      undoLastAction(currentGame.value)
      // 巅峰对决：撤销后把操作权交回被撤那一手的一方，
      // 否则先选满自动交权后撤销，会停在已选满的对面，看起来像轮错了人
      if (currentGame.value.isPeak && removed) peakSide.value = removed.side
    }
    pruneAiHistory(currentGame.value.number, currentGame.value.actions.length)
    selectedHeroId.value = null
    error.value = ''
  }

  /** 返回是否真的清空了：用户点取消或本来就没操作时为 false */
  function resetCurrentGame(skipConfirm = false) {
    if (!currentGame.value.actions.length) return false
    if (!skipConfirm && !window.confirm('仅清空当前小局的 BP 操作，是否继续？')) return false
    const number = currentGame.value.number
    currentGame.value = createGame(number, settings.format)
    pruneAiHistory(number, 0)
    clearTransientState()
    return true
  }

  function nextGame() {
    if (!complete.value || currentGame.value.number >= settings.format) return
    const finishedGame = JSON.parse(JSON.stringify(currentGame.value)) as Game
    previousGames.value.push(finishedGame)
    currentGame.value = createGame(finishedGame.number + 1, settings.format)
    clearTransientState()
  }

  function removePeakHero(side: Side, heroId: number) {
    if (!currentGame.value.isPeak) return
    removePeakPick(currentGame.value, side, heroId)
  }

  function globalUsed(side: Side) {
    return settings.mode === 'global' ? getGlobalUsedIds(previousGames.value, side) : new Set<number>()
  }

  function sidePicks(side: Side) {
    return getSideHeroIds(currentGame.value, side, 'pick')
  }

  function picksOf(side: Side) {
    return sidePicks(side)
      .map((id) => heroMap.get(id))
      .filter((hero): hero is Hero => Boolean(hero))
  }

  /** 当前分路落位：手动结果优先，其余按主路自动分配 */
  function laneMap(side: Side): LaneMap {
    return resolveLanes(picksOf(side), manualLanes[side])
  }

  /** 拖拽换位，整队排布一次固定 */
  function assignLane(side: Side, laneId: number, heroId: number) {
    manualLanes[side] = applyLaneDrop(picksOf(side), manualLanes[side], heroId, laneId)
  }

  /** 回到自动排布 */
  function autoLanes(side: Side) {
    manualLanes[side] = {}
  }

  /** 发给复盘的 heroId -> laneId，双方都带上，服务端不再自己猜 */
  function lineupPayload() {
    return {
      blue: invertLineup(laneMap('blue')),
      red: invertLineup(laneMap('red')),
    }
  }

  function sideBans(side: Side) {
    return getSideHeroIds(currentGame.value, side, 'ban')
  }

  function exportSeries() {
    const payload = {
      exportedAt: new Date().toISOString(),
      settings,
      teams: { blue: blueName.value, red: redName.value },
      previousGames: previousGames.value,
      currentGame: currentGame.value,
      aiHistory: aiHistory.value,
    }
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `kpl-draft-${Date.now()}.json`
    link.click()
    URL.revokeObjectURL(url)
  }

  return {
    settings,
    previousGames,
    seriesSeed,
    seriesIndex,
    currentGame,
    aiHistory,
    recordAiTurn,
    storageError,
    blueName,
    redName,
    selectedHeroId,
    peakSide,
    peakRevealed,
    error,
    currentStep,
    activeSide,
    activeType,
    complete,
    aiSide,
    aiTurn,
    activeCoachId,
    reasonFor,
    confirmHero,
    undo,
    resetCurrentGame,
    resetSeries,
    nextGame,
    removePeakHero,
    globalUsed,
    sidePicks,
    sideBans,
    laneMap,
    assignLane,
    autoLanes,
    lineupPayload,
    exportSeries,
  }
}

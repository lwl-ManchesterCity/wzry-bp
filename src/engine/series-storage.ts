import type { AiDraftCandidate, AiTurnRecord, Game, MatchFormat, SeriesSettings, Side } from '../types'
import type { LaneLineup } from './lineup'

/** 系列赛存档：刷新页面后还能接着打，复盘也能看到当时的 AI 逐手依据 */
export const SERIES_STATE_KEY = 'wzry-bp-series-state'
export const SERIES_STATE_VERSION = 1

export interface SeriesSave {
  version: number
  savedAt: string
  settings: SeriesSettings
  blueName: string
  redName: string
  seriesSeed: string
  seriesIndex: number
  previousGames: Game[]
  currentGame: Game
  manualLanes: Record<Side, LaneLineup>
  aiHistory: AiTurnRecord[]
}

export type SeriesSaveInput = Omit<SeriesSave, 'version' | 'savedAt'>

const FORMATS: MatchFormat[] = [1, 3, 5, 7]

function isObject(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function isSide(value: unknown): value is Side {
  return value === 'blue' || value === 'red'
}

function isAction(value: unknown): boolean {
  if (!isObject(value)) return false
  return isSide(value.side)
    && (value.type === 'ban' || value.type === 'pick')
    && Number.isFinite(Number(value.heroId))
}

function isGame(value: unknown): value is Game {
  if (!isObject(value)) return false
  return Number.isFinite(Number(value.number))
    && typeof value.isPeak === 'boolean'
    && Array.isArray(value.actions)
    && value.actions.every(isAction)
}

function isSettings(value: unknown): value is SeriesSettings {
  if (!isObject(value)) return false
  return (value.mode === 'single' || value.mode === 'global')
    && FORMATS.includes(Number(value.format) as MatchFormat)
    && (value.ruleset === 'kpl2026' || value.ruleset === 'classic')
    && (value.opponent === 'human' || value.opponent === 'ai' || value.opponent === 'ai-vs-ai')
    && isSide(value.humanSide)
}

function isLaneMap(value: unknown): value is LaneLineup {
  if (!isObject(value)) return false
  return Object.entries(value).every(([lane, heroId]) => (
    Number.isFinite(Number(lane)) && Number.isFinite(Number(heroId))
  ))
}

function isCandidate(value: unknown): value is AiDraftCandidate {
  if (!isObject(value)) return false
  return Number.isFinite(Number(value.heroId))
    && typeof value.name === 'string'
    && Number.isFinite(Number(value.score))
    && Array.isArray(value.reasons)
}

function isAiRecord(value: unknown): value is AiTurnRecord {
  if (!isObject(value)) return false
  return Number.isFinite(Number(value.gameNumber))
    && Number.isFinite(Number(value.step))
    && isSide(value.side)
    && (value.type === 'ban' || value.type === 'pick')
    && Number.isFinite(Number(value.heroId))
    && typeof value.heroName === 'string'
    && Array.isArray(value.shortlist)
    && value.shortlist.every(isCandidate)
}

export function buildSeriesSave(input: SeriesSaveInput): SeriesSave {
  return { version: SERIES_STATE_VERSION, savedAt: new Date().toISOString(), ...input }
}

/**
 * 存档解析失败一律返回 null（按新系列赛处理），不让半截数据把对局状态带崩。
 * aiHistory 里单条损坏只丢那一条，其余照常恢复。
 */
export function parseSeriesSave(raw: string | null): SeriesSave | null {
  if (!raw) return null
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isObject(data) || data.version !== SERIES_STATE_VERSION) return null
  if (!isSettings(data.settings)) return null
  if (!isGame(data.currentGame)) return null
  if (!Array.isArray(data.previousGames) || !data.previousGames.every(isGame)) return null
  const manualLanes = data.manualLanes
  if (!isObject(manualLanes) || !isLaneMap(manualLanes.blue) || !isLaneMap(manualLanes.red)) return null

  const current = data.currentGame
  const previous = data.previousGames
  // 局号必须连续：第 N 局前面正好有 N-1 局归档，否则是拼错的存档
  if (current.number !== previous.length + 1) return null
  if (previous.some((item, index) => item.number !== index + 1 || item.isPeak)) return null
  // 巅峰对决只可能出现在 BO7 第 7 局
  if (current.isPeak !== (Number(data.settings.format) === 7 && Number(current.number) === 7)) return null

  return {
    version: SERIES_STATE_VERSION,
    savedAt: typeof data.savedAt === 'string' ? data.savedAt : '',
    // format 统一转回数字：手工改过 localStorage 时也不会把赛制读成字符串
    settings: {
      mode: data.settings.mode,
      format: Number(data.settings.format) as MatchFormat,
      ruleset: data.settings.ruleset,
      opponent: data.settings.opponent,
      humanSide: data.settings.humanSide,
      ...(typeof data.settings.blueCoachId === 'string' ? { blueCoachId: data.settings.blueCoachId } : {}),
      ...(typeof data.settings.redCoachId === 'string' ? { redCoachId: data.settings.redCoachId } : {}),
    },
    blueName: typeof data.blueName === 'string' && data.blueName ? data.blueName : '蓝色方',
    redName: typeof data.redName === 'string' && data.redName ? data.redName : '红色方',
    seriesSeed: typeof data.seriesSeed === 'string' ? data.seriesSeed : '',
    seriesIndex: Number.isFinite(Number(data.seriesIndex)) ? Number(data.seriesIndex) : 0,
    previousGames: data.previousGames,
    currentGame: data.currentGame,
    manualLanes: { blue: manualLanes.blue, red: manualLanes.red },
    aiHistory: Array.isArray(data.aiHistory) ? data.aiHistory.filter(isAiRecord) : [],
  }
}

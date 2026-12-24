import { ref } from 'vue'
import { runLocalCoachTurn } from '../engine/local-ai'
import type { useDraft } from './useDraft'
import type { AiDraftCandidate, Hero, SeriesPlanInfo } from '../types'

type Draft = ReturnType<typeof useDraft>

/** 纯算法落子的轻量节奏停顿（ms），避免瞬间闪现导致玩家看不清 */
const THINK_DELAY_MS = 350

/**
 * AI 回合编排（100% 浏览器本地纯算法运行，零后端依赖）：
 * 取数令牌、轻量节奏过渡、连续两手自走与异常兜底。
 */
export function useAiTurn(heroes: Hero[], draft: Draft) {
  const heroMap = new Map(heroes.map((hero) => [hero.id, hero]))
  const aiThinking = ref(false)
  const aiNote = ref('')
  /** AI 本局思路，由教练算法按系列赛种子与局号决定 */
  const aiStyle = ref<{ key: string; label: string; summary: string } | null>(null)
  /** 系列赛排期：最强体系留在第几局（BO1 不排期时为空） */
  const aiSeriesPlan = ref<SeriesPlanInfo | null>(null)
  /** 上一手的候选池（按规则名次排序，第 1 个是首选），用于「教练透视」展示 */
  const aiShortlist = ref<AiDraftCandidate[]>([])
  const aiChosenId = ref(0)
  // 每次 AI 决策持有一个令牌，局面变化后旧任务自动作废
  let aiToken = 0

  /** 作废进行中的思考并停止思考态（返回设置时用） */
  function cancelAi() {
    aiToken += 1
    aiThinking.value = false
  }

  async function runAiTurn() {
    if (!draft.aiTurn.value || aiThinking.value) return
    const token = (aiToken += 1)
    const expected = draft.currentGame.value.actions.length
    const side = draft.activeSide.value
    const type = draft.activeType.value
    aiThinking.value = true
    draft.selectedHeroId.value = null

    let advanced = false
    try {
      // 给 350ms 轻量过渡，既有自然对弈节奏感又不拖沓
      await new Promise((resolve) => window.setTimeout(resolve, THINK_DELAY_MS))
      if (token !== aiToken) return
      if (draft.currentGame.value.actions.length !== expected) return

      const available = heroes.filter((hero) => !draft.reasonFor(hero)).map((hero) => hero.id)
      const coachId = draft.activeCoachId.value
      const sideSeed = draft.settings.opponent === 'ai-vs-ai'
        ? `${draft.seriesSeed.value}-${side}`
        : draft.seriesSeed.value
      const sideSeriesIndex = draft.settings.opponent === 'ai-vs-ai' && side === 'red'
        ? draft.seriesIndex.value + 2
        : draft.seriesIndex.value
      const result = runLocalCoachTurn({
        settings: { ...draft.settings },
        blueName: draft.blueName.value,
        redName: draft.redName.value,
        currentGame: draft.currentGame.value,
        previousGames: draft.previousGames.value,
        available,
        side,
        type,
        seed: sideSeed,
        seriesIndex: sideSeriesIndex,
      }, coachId)

      if (!result?.heroId) throw new Error('教练算法未返回有效英雄')

      aiNote.value = result.reason || ''
      if (result.style) aiStyle.value = result.style
      aiSeriesPlan.value = result.seriesPlan ?? null
      aiShortlist.value = Array.isArray(result.shortlist) ? result.shortlist : []
      aiChosenId.value = Number(result.heroId)
      draft.confirmHero(Number(result.heroId))
      advanced = draft.currentGame.value.actions.length > expected
      if (advanced) {
        const heroId = Number(result.heroId)
        draft.recordAiTurn({
          gameNumber: draft.currentGame.value.number,
          step: expected,
          side,
          type,
          heroId,
          heroName: result.heroName || heroMap.get(heroId)?.name || String(heroId),
          reason: result.reason || '',
          engine: result.engine || 'rules',
          style: result.style ?? null,
          shortlist: Array.isArray(result.shortlist) ? result.shortlist : [],
        })
      }
      if (draft.currentGame.value.isPeak && draft.sidePicks(side).length >= 5) {
        const otherSide = side === 'blue' ? 'red' : 'blue'
        if (draft.sidePicks(otherSide).length < 5) {
          draft.peakSide.value = otherSide
        } else if (draft.settings.opponent === 'ai-vs-ai') {
          draft.peakRevealed.value = true
        }
      }
    } catch {
      if (token !== aiToken) return
      // 兜底：宁可补位落子也不让对局卡在 AI 回合
      if (draft.currentGame.value.actions.length === expected) {
        aiNote.value = '已按备用补位方案落子'
        aiShortlist.value = []
        aiChosenId.value = 0
        const availableHeroes = heroes.filter((hero) => !draft.reasonFor(hero))
        let pool = availableHeroes
        if (type === 'pick') {
          const aiLanes = new Set(draft.sidePicks(side).map((id) => heroMap.get(id)?.laneIds?.[0]))
          const fillsGap = availableHeroes.filter((hero) => hero.laneIds?.[0] != null && !aiLanes.has(hero.laneIds[0]))
          if (fillsGap.length) pool = fillsGap
        }
        const fallback = pool[Math.floor(Math.random() * pool.length)]
        if (fallback) {
          draft.confirmHero(fallback.id)
          advanced = draft.currentGame.value.actions.length > expected
          if (advanced) {
            draft.recordAiTurn({
              gameNumber: draft.currentGame.value.number,
              step: expected,
              side,
              type,
              heroId: fallback.id,
              heroName: fallback.name,
              reason: aiNote.value,
              engine: 'fallback',
              style: aiStyle.value,
              shortlist: [],
            })
          }
        }
      }
    } finally {
      if (token === aiToken) {
        aiThinking.value = false
        // 对手连续两手时，落子后仍然轮到它，继续走下一手
        if (advanced && draft.aiTurn.value) window.setTimeout(() => void runAiTurn(), 220)
      }
    }
  }

  return { aiThinking, aiNote, aiStyle, aiSeriesPlan, aiShortlist, aiChosenId, runAiTurn, cancelAi }
}

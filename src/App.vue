<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import {
  ArrowRight,
  BrainCircuit,
  ChevronDown,
  ChevronLeft,
  Download,
  Eye,
  FileClock,
  Moon,
  RotateCcw,
  Settings2,
  ShieldBan,
  Sun,
  Swords,
} from 'lucide-vue-next'
import AiCandidatePanel from './components/AiCandidatePanel.vue'
import ConfirmDialog from './components/ConfirmDialog.vue'
import HeroPool from './components/HeroPool.vue'
import LineupBoard from './components/LineupBoard.vue'
import ReviewModal from './components/ReviewModal.vue'
import SetupScreen from './components/SetupScreen.vue'
import TeamPanel from './components/TeamPanel.vue'
import { useAiTurn } from './composables/useAiTurn'
import { useDraft } from './composables/useDraft'
import { useTheme } from './composables/useTheme'
import heroesData from './data/heroes.json'
import { heroLaneLabel } from './data/meta'
import { getCoach, listCoaches } from './engine/local-ai'
import { getSteps } from './engine/draft'
import type { Game, Hero, SeriesSettings, SeriesSnapshot, Side } from './types'

const baseUrl = import.meta.env.BASE_URL
const heroes = (heroesData as Hero[]).map((hero) => ({
  ...hero,
  avatar: hero.avatar.startsWith('/') ? `${baseUrl}${hero.avatar.slice(1)}` : hero.avatar,
}))
const heroMap = new Map(heroes.map((hero) => [hero.id, hero]))
const draft = useDraft(heroes)
const {
  settings,
  previousGames,
  currentGame,
  aiHistory,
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
} = draft
const { aiThinking, aiNote, aiStyle, aiSeriesPlan, aiShortlist, aiChosenId, runAiTurn, cancelAi } = useAiTurn(heroes, draft)

const { theme, toggleTheme } = useTheme()
const screen = ref<'lobby' | 'draft'>('lobby')
const reviewOpen = ref(false)
const historyOpen = ref(false)
const availableCoaches = listCoaches()
const activeCoach = computed(() => {
  const id = settings.opponent === 'ai'
    ? (settings.humanSide === 'blue' ? settings.redCoachId : settings.blueCoachId)
    : settings.blueCoachId
  return getCoach(id || 'builtin')
})
const heroPoolRef = ref<{ focusSearch: () => void } | null>(null)

interface ConfirmRequest {
  title: string
  message: string
  confirmLabel: string
  danger?: boolean
  onConfirm: () => void
}
const confirmDialog = ref<ConfirmRequest | null>(null)

function askConfirm(req: ConfirmRequest) {
  confirmDialog.value = req
}

function runConfirm() {
  const fn = confirmDialog.value?.onConfirm
  confirmDialog.value = null
  fn?.()
}

const isAiGame = computed(() => settings.opponent === 'ai' || settings.opponent === 'ai-vs-ai')
const aiName = computed(() => (
  settings.opponent === 'ai-vs-ai'
    ? (activeSide.value === 'blue' ? blueName.value : redName.value)
    : (settings.humanSide === 'blue' ? redName.value : blueName.value)
))
const modeLabel = computed(() => (settings.mode === 'global' ? 'KPL 全局 BP' : '普通对局'))
const hasBans = computed(() => !currentGame.value.isPeak && settings.mode === 'global')
const poolLocked = computed(() => isAiGame.value && (aiThinking.value || aiTurn.value))
const aiThinkingLabel = computed(() => (aiStyle.value ? `${aiName.value} 正在按「${aiStyle.value.label}」思考` : `${aiName.value} 正在思考`))

const toHeroes = (ids: number[]) => ids.map((id) => heroMap.get(id)).filter((hero): hero is Hero => Boolean(hero))
const bluePicks = computed(() => toHeroes(sidePicks('blue')))
const redPicks = computed(() => toHeroes(sidePicks('red')))
const blueBans = computed(() => toHeroes(sideBans('blue')))
const redBans = computed(() => toHeroes(sideBans('red')))
const blueUsed = computed(() => toHeroes([...globalUsed('blue')]))
const redUsed = computed(() => toHeroes([...globalUsed('red')]))
const selectedHero = computed(() => selectedHeroId.value ? heroMap.get(selectedHeroId.value) ?? null : null)
const banCount = computed(() => settings.ruleset === 'kpl2026' ? 5 : 4)
const blueBanSlots = computed(() => Array.from({ length: banCount.value }, (_, index) => blueBans.value[index] ?? null))
const redBanSlots = computed(() => Array.from({ length: banCount.value }, (_, index) => redBans.value[index] ?? null))
const banSplit = 2
const totalSteps = computed(() => getSteps(settings.ruleset, settings.mode).length)
const isSeriesEnd = computed(() => complete.value && currentGame.value.number >= settings.format)

const unavailableReasons = computed<Record<number, string>>(() => {
  const result: Record<number, string> = {}
  for (const hero of heroes) {
    const reason = reasonFor(hero)
    if (reason) result[hero.id] = reason
  }
  return result
})

const currentOrdinal = computed(() => {
  if (currentGame.value.isPeak) return sidePicks(activeSide.value).length + 1
  return currentGame.value.actions.filter(
    (action) => action.side === currentStep.value?.side && action.type === currentStep.value?.type,
  ).length + 1
})

const statusLabel = computed(() => {
  if (complete.value) {
    return currentGame.value.isPeak
      ? '双方阵容已锁定'
      : `第 ${currentGame.value.number} 局 · 征召结束`
  }
  const side = activeSide.value === 'blue' ? blueName.value : redName.value
  if (currentGame.value.isPeak) return `${side} · 自由选择第 ${Math.min(currentOrdinal.value, 5)} 个英雄`
  return `${side} · ${activeType.value === 'ban' ? '禁用' : '选择'}第 ${currentOrdinal.value} 个英雄`
})

const phaseLabel = computed(() => {
  if (complete.value) return 'DRAFT COMPLETE'
  if (currentGame.value.isPeak) return 'ULTIMATE BATTLE'
  return activeType.value === 'ban' ? 'BAN PHASE' : 'PICK PHASE'
})

const stages = computed(() => {
  if (currentGame.value.isPeak) return [{ label: '巅峰对决 · 自由征召', start: 0, end: totalSteps.value }]
  if (settings.mode === 'single') return [{ label: '普通对局 · 自由选人', start: 0, end: totalSteps.value }]
  const steps = getSteps(settings.ruleset, settings.mode)
  const groups: { type: 'ban' | 'pick'; start: number; end: number }[] = []
  steps.forEach((step, index) => {
    const last = groups[groups.length - 1]
    if (last && last.type === step.type) last.end = index + 1
    else groups.push({ type: step.type, start: index, end: index + 1 })
  })
  let banPhase = 0
  let pickPhase = 0
  return groups.map((group) => {
    const ordinal = group.type === 'ban' ? ++banPhase : ++pickPhase
    return {
      label: `${ordinal === 1 ? '第一' : '第二'}阶段 ${group.type === 'ban' ? 'BAN' : 'PICK'}`,
      start: group.start,
      end: group.end,
    }
  })
})

const progress = computed(() => {
  if (currentGame.value.isPeak) return (bluePicks.value.length + redPicks.value.length) * 10
  return Math.round((currentGame.value.actions.length / totalSteps.value) * 100)
})

const snapshot = computed<SeriesSnapshot>(() => ({
  settings: { ...settings },
  blueName: blueName.value,
  redName: redName.value,
  previousGames: previousGames.value,
  currentGame: currentGame.value,
  lineups: lineupPayload(),
}))

const blueLanes = computed(() => laneMap('blue'))
const redLanes = computed(() => laneMap('red'))

const recordedGames = computed(() => [...previousGames.value, currentGame.value])

function lineupSlots(game: Game, side: Side) {
  const picks = game.actions.filter((action) => action.side === side && action.type === 'pick')
  return Array.from({ length: 5 }, (_, index) => {
    const action = picks[index]
    return action ? heroMap.get(action.heroId) ?? null : null
  })
}

function hasAnyProgress() {
  return previousGames.value.length > 0 || currentGame.value.actions.length > 0
}

/** 清掉上一手的 AI 结论；本局思路（style）还成立时保留 */
function clearAiDecision() {
  aiNote.value = ''
  aiShortlist.value = []
  aiChosenId.value = 0
}

/** 换局/重开/换系列赛后，上一局的思路与排期也已失效，连 style 一起清 */
function clearAiPanel() {
  clearAiDecision()
  aiStyle.value = null
  aiSeriesPlan.value = null
}

// 开场页改任何设置都意味着换一局，已有进度需要确认
function handleSetupChange(patch: Partial<SeriesSettings>) {
  const apply = () => {
    Object.assign(settings, patch)
    resetSeries()
    clearAiPanel()
  }
  if (!hasAnyProgress()) return apply()
  askConfirm({
    title: '修改对局设置？',
    message: '修改对局设置会清空当前系列赛记录，是否继续？',
    confirmLabel: '确认修改',
    danger: true,
    onConfirm: apply,
  })
}

function startDraft() {
  if (settings.opponent === 'ai') {
    const oppCoachId = settings.humanSide === 'blue' ? settings.redCoachId : settings.blueCoachId
    const label = getCoach(oppCoachId || 'builtin').name
    if (settings.humanSide === 'blue') {
      blueName.value = '我方'
      redName.value = label
    } else {
      blueName.value = label
      redName.value = '我方'
    }
  } else if (settings.opponent === 'ai-vs-ai') {
    const bName = getCoach(settings.blueCoachId || 'builtin').name
    const rName = getCoach(settings.redCoachId || 'builtin').name
    blueName.value = bName === rName ? `${bName} (蓝)` : bName
    redName.value = bName === rName ? `${rName} (红)` : rName
  } else {
    blueName.value = '蓝色方'
    redName.value = '红色方'
  }
  resetSeries()
  clearAiPanel()
  screen.value = 'draft'
}

function backToSetup() {
  const apply = () => {
    cancelAi()
    resetSeries()
    clearAiPanel()
    screen.value = 'lobby'
  }
  if (!hasAnyProgress()) return apply()
  askConfirm({
    title: '返回对局设置？',
    message: '返回设置将清空当前系列赛进度，是否继续？',
    confirmLabel: '确认返回',
    danger: true,
    onConfirm: apply,
  })
}

function handleUndo() {
  undo()
  clearAiDecision()
}

// 进入下一局后上一局的 AI 依据已失效，留着会误导成这局的决策
function handleNextGame() {
  nextGame()
  clearAiPanel()
}

// 重开本局通过统一主题弹窗确认
function handleResetCurrentGame() {
  if (!currentGame.value.actions.length) return
  askConfirm({
    title: '重开当前小局？',
    message: '仅清空当前小局的 BP 操作，已归档小局不受影响。',
    confirmLabel: '确认重开',
    danger: true,
    onConfirm: () => {
      if (resetCurrentGame(true)) clearAiPanel()
    },
  })
}

watch(
  () => [screen.value, aiTurn.value, currentGame.value.actions.length, peakSide.value] as const,
  () => {
    if (screen.value !== 'draft') return
    if (aiTurn.value && !aiThinking.value) void runAiTurn()
  },
  { flush: 'post' },
)

function requestResetSeries() {
  const apply = () => {
    resetSeries()
    clearAiPanel()
  }
  if (!hasAnyProgress()) return apply()
  askConfirm({
    title: '新建系列赛？',
    message: '将清空全部小局记录并开始新一轮系列赛，是否继续？',
    confirmLabel: '确认新建',
    danger: true,
    onConfirm: apply,
  })
}

function handleGlobalKeydown(event: KeyboardEvent) {
  if (screen.value !== 'draft' || reviewOpen.value || confirmDialog.value) return
  const target = event.target as HTMLElement | null
  const inInput = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')

  // Cmd/Ctrl + Z 撤销
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z' && !event.shiftKey && !inInput) {
    if (currentGame.value.actions.length) {
      event.preventDefault()
      handleUndo()
    }
    return
  }
  // '/' 快速聚焦搜索框
  if (event.key === '/' && !inInput && !complete.value) {
    event.preventDefault()
    heroPoolRef.value?.focusSearch()
    return
  }
  // Enter 确认当前已选英雄
  if (event.key === 'Enter' && !inInput && !complete.value && selectedHero.value && !poolLocked.value) {
    event.preventDefault()
    confirmHero(selectedHero.value.id)
  }
}

function openReview() {
  peakRevealed.value = true
  reviewOpen.value = true
}

function sideName(side: Side) {
  return side === 'blue' ? blueName.value : redName.value
}

function handleLaneAssign(side: Side, laneId: number, heroId: number) {
  assignLane(side, laneId, heroId)
}

watch(peakSide, () => {
  selectedHeroId.value = null
})

onMounted(() => {
  document.addEventListener('keydown', handleGlobalKeydown)
  // 本机有存档就直接回到对局，刷新页面不丢系列赛
  if (hasAnyProgress()) screen.value = 'draft'
})

onUnmounted(() => {
  document.removeEventListener('keydown', handleGlobalKeydown)
})
</script>

<template>
  <SetupScreen
    v-if="screen === 'lobby'"
    :settings="settings"
    :coaches="availableCoaches"
    :coach-name="activeCoach.name"
    @change="handleSetupChange"
    @start="startDraft"
  />

  <div v-else class="app-shell" :class="[`action-${activeType}`, `side-${activeSide}`, { 'is-complete': complete, 'is-peak': currentGame.isPeak, 'is-ai': isAiGame }]">
    <header class="topbar">
      <div class="brand">
        <span class="brand-mark"><Swords :size="18" /></span>
        <div class="brand-text">
          <strong><span class="brand-lower">lwl</span> BP</strong>
          <span>Draft Lab</span>
        </div>
      </div>

      <div class="topbar-center">
        <button
          type="button"
          class="series-pill match-ribbon"
          :class="{ open: historyOpen }"
          title="查看系列赛记录"
          @click="historyOpen = !historyOpen"
        >
          <strong>第 {{ currentGame.number }} 局 <i>/</i> BO{{ settings.format }}</strong>
          <span class="pill-sep">·</span>
          <span>{{ modeLabel }}</span>
          <span v-if="currentGame.isPeak" class="peak-ribbon">巅峰对决</span>
          <ChevronDown :size="13" class="pill-chevron" />
        </button>

        <transition name="select-pop">
          <div v-if="historyOpen" class="series-popover" @click.stop>
            <header>
              <span><FileClock :size="14" />系列赛记录（BO{{ settings.format }}）</span>
              <b>{{ previousGames.length }} 局已归档 · 当前第 {{ currentGame.number }} 局</b>
            </header>
            <div class="history-games">
              <article v-for="game in recordedGames" :key="game.number" :class="{ current: game.number === currentGame.number }">
                <div class="history-game-number"><span>GAME</span><strong>0{{ game.number }}</strong></div>
                <div class="history-lineup blue">
                  <template v-for="(hero, index) in lineupSlots(game, 'blue')" :key="`${game.number}-b-${index}`">
                    <img v-if="hero" :src="hero.avatar" :alt="hero.name" :title="hero.name">
                    <span v-else class="lineup-empty" />
                  </template>
                </div>
                <span class="history-vs">VS</span>
                <div class="history-lineup red">
                  <template v-for="(hero, index) in lineupSlots(game, 'red')" :key="`${game.number}-r-${index}`">
                    <img v-if="hero" :src="hero.avatar" :alt="hero.name" :title="hero.name">
                    <span v-else class="lineup-empty" />
                  </template>
                </div>
                <span class="history-state">{{ game.completedAt ? '已完成' : '进行中' }}</span>
              </article>
            </div>
          </div>
        </transition>
      </div>

      <div class="topbar-actions">
        <span v-if="storageError" class="storage-warn" title="浏览器存储不可用，刷新会丢失当前系列赛；请用右侧导出 JSON 留存"><i />记录未保存</span>
        <span class="ai-status configured" :title="activeCoach.tagline"><i />{{ activeCoach.name }}</span>
        <button
          class="icon-button theme-toggle"
          :title="theme === 'dark' ? '切换浅色主题' : '切换深色主题'"
          :aria-label="theme === 'dark' ? '切换浅色主题' : '切换深色主题'"
          @click="toggleTheme"
        >
          <Sun v-if="theme === 'dark'" :size="17" />
          <Moon v-else :size="17" />
        </button>
        <button class="icon-button" title="导出 BP 记录" @click="exportSeries"><Download :size="17" /></button>
        <button class="setup-back" title="返回对局设置" @click="backToSetup"><Settings2 :size="15" />设置</button>
        <button class="new-series" @click="requestResetSeries"><RotateCcw :size="15" />新建系列赛</button>
      </div>
    </header>

    <!-- KPL 赛事直播台记分牌：两侧 Ban 条 + 中央当前手数与进度 -->
    <section class="broadcast-bar">
      <div v-if="hasBans" class="broadcast-bans blue" data-ban-side="blue">
        <span class="broadcast-ban-label">蓝 BAN</span>
        <div class="ban-grid">
          <template v-for="(hero, index) in blueBanSlots" :key="`bb-${index}`">
            <span v-if="index === banSplit" class="ban-divider" />
            <div
              class="ban-slot"
              :class="{ next: !complete && activeSide === 'blue' && activeType === 'ban' && index === blueBans.length }"
              :title="hero?.name || `蓝方第 ${index + 1} 禁`"
            >
              <template v-if="hero">
                <img :src="hero.avatar" :alt="hero.name">
                <span class="ban-slash" />
              </template>
              <span v-else>{{ index + 1 }}</span>
            </div>
          </template>
        </div>
      </div>
      <div v-else class="broadcast-peak-tag blue">
        {{ currentGame.isPeak ? '巅峰对决 · 无 Ban' : '普通对局 · 无 Ban 位' }}
      </div>

      <div class="broadcast-center">
        <div class="broadcast-status">
          <span class="broadcast-phase-badge" :class="complete ? 'complete' : activeType">
            <ShieldBan v-if="activeType === 'ban' && !complete" :size="13" />
            <Swords v-else :size="13" />
            {{ phaseLabel }}
            <em v-if="!complete && !currentGame.isPeak">· {{ Math.min(currentGame.actions.length + 1, totalSteps) }}/{{ totalSteps }}</em>
          </span>
          <h1 class="broadcast-title">{{ statusLabel }}</h1>
          <div class="broadcast-actions">
            <button :disabled="!currentGame.actions.length" title="撤销上一步" @click="handleUndo"><ChevronLeft :size="14" />撤销</button>
            <button :disabled="!currentGame.actions.length" title="重置当前小局" @click="handleResetCurrentGame"><RotateCcw :size="13" />重开</button>
          </div>
        </div>
        <div class="stage-track">
          <div
            v-for="stage in stages"
            :key="stage.label"
            class="stage-item"
            :style="{ flexGrow: stage.end - stage.start, flexBasis: 0 }"
            :class="{
              done: currentGame.isPeak ? complete : currentGame.actions.length >= stage.end,
              active: currentGame.isPeak ? !complete : currentGame.actions.length >= stage.start && currentGame.actions.length < stage.end,
            }"
          >
            <i :title="stage.label" />
          </div>
          <b>{{ progress }}%</b>
        </div>
      </div>

      <div v-if="hasBans" class="broadcast-bans red" data-ban-side="red">
        <div class="ban-grid">
          <template v-for="(hero, index) in redBanSlots" :key="`rb-${index}`">
            <span v-if="index === banSplit" class="ban-divider" />
            <div
              class="ban-slot"
              :class="{ next: !complete && activeSide === 'red' && activeType === 'ban' && index === redBans.length }"
              :title="hero?.name || `红方第 ${index + 1} 禁`"
            >
              <template v-if="hero">
                <img :src="hero.avatar" :alt="hero.name">
                <span class="ban-slash" />
              </template>
              <span v-else>{{ index + 1 }}</span>
            </div>
          </template>
        </div>
        <span class="broadcast-ban-label">红 BAN</span>
      </div>
      <div v-else class="broadcast-peak-tag red">
        {{ currentGame.isPeak ? '秘密选人 · 同时揭晓' : '10 手轮流选人' }}
      </div>
    </section>

    <main class="draft-layout" @click="historyOpen = false">
      <TeamPanel
        side="blue"
        :name="blueName"
        :picks="bluePicks"
        :bans="blueBans"
        :global-used="blueUsed"
        :ban-count="banCount"
        :active="!complete && activeSide === 'blue'"
        :action-type="activeType"
        :is-peak="currentGame.isPeak"
        :hidden="currentGame.isPeak && !peakRevealed && peakSide !== 'blue'"
        :reveal-pending="currentGame.isPeak && !peakRevealed"
        @update-name="blueName = $event"
        @remove="removePeakHero('blue', $event)"
      />

      <section class="draft-center">
        <div v-if="currentGame.isPeak" class="peak-selector">
          <div class="peak-tabs">
            <button :class="{ active: peakSide === 'blue' }" @click="peakSide = 'blue'">
              <span class="blue-dot" />{{ blueName }}<b>{{ bluePicks.length }}/5</b>
            </button>
            <button :class="{ active: peakSide === 'red' }" @click="peakSide = 'red'">
              <span class="red-dot" />{{ redName }}<b>{{ redPicks.length }}/5</b>
            </button>
          </div>
          <span v-if="!peakRevealed"><Eye :size="14" />仅显示当前操作方阵容</span>
          <span v-else><Eye :size="14" />双方阵容已揭晓</span>
        </div>

        <AiCandidatePanel
          v-if="isAiGame && (!currentGame.isPeak || peakRevealed)"
          :note="aiNote"
          :ai-style="aiStyle"
          :series-plan="aiSeriesPlan"
          :shortlist="aiShortlist"
          :chosen-id="aiChosenId"
          :side="aiSide"
          :name="aiName"
          :heroes="heroes"
        />

        <HeroPool
          v-if="!complete"
          ref="heroPoolRef"
          :heroes="heroes"
          :unavailable-reasons="unavailableReasons"
          :selected-id="selectedHeroId"
          :action-type="activeType"
          :side-name="sideName(activeSide)"
          :complete="complete"
          :blue-bans="blueBans"
          :red-bans="redBans"
          :has-next-game="!isSeriesEnd"
          :locked="poolLocked"
          :locked-label="aiThinkingLabel"
          @select="selectedHeroId = $event"
          @confirm="confirmHero($event)"
        />

        <LineupBoard
          v-else
          :blue-name="blueName"
          :red-name="redName"
          :blue-picks="bluePicks"
          :red-picks="redPicks"
          :blue-lanes="blueLanes"
          :red-lanes="redLanes"
          :blue-hidden="currentGame.isPeak && !peakRevealed && peakSide !== 'blue'"
          :red-hidden="currentGame.isPeak && !peakRevealed && peakSide !== 'red'"
          @assign="handleLaneAssign"
          @auto="autoLanes"
        />

        <div v-if="error" class="draft-error">{{ error }}</div>

        <footer class="action-dock" :class="[activeSide, { complete }]">
          <template v-if="!complete">
            <div v-if="selectedHero" class="selected-summary">
              <img :src="selectedHero.avatar" :alt="selectedHero.name">
              <div>
                <span>当前{{ activeType === 'ban' ? '禁用' : '选择' }} · {{ sideName(activeSide) }}</span>
                <strong>{{ selectedHero.name }}</strong>
              </div>
              <em class="selected-tag">{{ heroLaneLabel(selectedHero) }}</em>
            </div>
            <div v-else class="selection-placeholder">
              <span class="mouse-icon" />
              <div v-if="poolLocked">
                <strong>{{ aiName }} 正在禁选</strong><span>对手决策完成后会自动落子，无需操作</span>
              </div>
              <div v-else>
                <strong>从上方选择一名英雄</strong>
                <span class="hotkey-hint">双击直选 · <kbd>Enter</kbd> 确认 · <kbd>/</kbd> 搜索 · <kbd>⌘Z</kbd> 撤销</span>
              </div>
            </div>
            <button class="confirm-action" :disabled="!selectedHero || poolLocked" @click="selectedHero && confirmHero(selectedHero.id)">
              <ShieldBan v-if="activeType === 'ban'" :size="18" />
              <Swords v-else :size="18" />
              {{ activeSide === 'blue' ? '蓝方' : '红方' }}确认{{ activeType === 'ban' ? '禁用' : '选择' }}
            </button>
          </template>
          <template v-else>
            <div class="complete-summary">
              <span class="complete-icon"><Swords :size="20" /></span>
              <div><strong>双方阵容已确定</strong><span>可进入下一局，或即刻查看七维算法阵容复盘</span></div>
            </div>
            <div class="complete-actions">
              <button v-if="currentGame.isPeak && !peakRevealed" class="reveal-button" @click="peakRevealed = true"><Eye :size="17" />揭晓阵容</button>
              <button v-if="!isSeriesEnd" class="next-game" @click="handleNextGame">进入第 {{ currentGame.number + 1 }} 局<ArrowRight :size="17" /></button>
              <button class="review-button" @click="openReview"><BrainCircuit :size="18" />阵容复盘</button>
            </div>
          </template>
        </footer>
      </section>

      <TeamPanel
        side="red"
        :name="redName"
        :picks="redPicks"
        :bans="redBans"
        :global-used="redUsed"
        :ban-count="banCount"
        :active="!complete && activeSide === 'red'"
        :action-type="activeType"
        :is-peak="currentGame.isPeak"
        :hidden="currentGame.isPeak && !peakRevealed && peakSide !== 'red'"
        :reveal-pending="currentGame.isPeak && !peakRevealed"
        @update-name="redName = $event"
        @remove="removePeakHero('red', $event)"
      />
    </main>

    <footer class="app-footer">
      <span>英雄数据与头像来源：王者荣耀官方网站 · 133 名英雄本地缓存</span>
      <span>BP 记录自动保存在本机浏览器，可通过右上角导出 JSON</span>
    </footer>

    <ReviewModal
      v-if="reviewOpen"
      :snapshot="snapshot"
      :ai-history="aiHistory"
      @close="reviewOpen = false"
    />

    <ConfirmDialog
      v-if="confirmDialog"
      :title="confirmDialog.title"
      :message="confirmDialog.message"
      :confirm-label="confirmDialog.confirmLabel"
      :danger="confirmDialog.danger"
      @confirm="runConfirm"
      @cancel="confirmDialog = null"
    />
  </div>
</template>

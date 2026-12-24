<script setup lang="ts">
import { computed } from 'vue'
import { Bot, ChevronRight, Cpu, Moon, Sun, Swords, Users } from 'lucide-vue-next'
import { useTheme } from '../composables/useTheme'
import type { MatchFormat, Opponent, SeriesSettings, Side } from '../types'

interface CoachOption {
  id: string
  name: string
  tagline: string
}

const props = defineProps<{
  settings: SeriesSettings
  coachName: string
  coaches?: CoachOption[]
}>()

const emit = defineEmits<{
  change: [patch: Partial<SeriesSettings>]
  start: []
}>()

const { theme, setTheme } = useTheme()

const formatList: MatchFormat[] = [1, 3, 5, 7]

const isAi = computed(() => props.settings.opponent === 'ai')
const isArena = computed(() => props.settings.opponent === 'ai-vs-ai')
const coachList = computed<CoachOption[]>(() => (
  props.coaches?.length
    ? props.coaches
    : [{ id: 'builtin', name: props.coachName || 'KPL 基准教练', tagline: '整队束搜索 · 顺位博弈' }]
))

function coachNameById(id?: string) {
  return coachList.value.find((c) => c.id === id)?.name || coachList.value[0]?.name || 'KPL 基准教练'
}

function setOpponent(opponent: Opponent) {
  if (opponent === props.settings.opponent) return
  emit('change', { opponent })
}

function setHumanSide(humanSide: Side) {
  if (humanSide === props.settings.humanSide) return
  emit('change', { humanSide })
}

function setAiCoach(coachId: string) {
  if (props.settings.humanSide === 'blue') emit('change', { redCoachId: coachId })
  else emit('change', { blueCoachId: coachId })
}

function setSideCoach(side: Side, coachId: string) {
  if (side === 'blue') emit('change', { blueCoachId: coachId })
  else emit('change', { redCoachId: coachId })
}

const activeOppCoachId = computed(() => (
  props.settings.humanSide === 'blue'
    ? (props.settings.redCoachId || 'builtin')
    : (props.settings.blueCoachId || 'builtin')
))

function setMode(mode: SeriesSettings['mode']) {
  if (mode === props.settings.mode) return
  emit('change', mode === 'global' ? { mode, ruleset: 'kpl2026' } : { mode })
}

function setFormat(format: MatchFormat) {
  if (format === props.settings.format) return
  emit('change', { format })
}

const aiDisplayName = computed(() => props.coachName || 'KPL 基准教练')

const blueLabel = computed(() => {
  if (isArena.value) return coachNameById(props.settings.blueCoachId)
  if (!isAi.value) return '蓝色方（玩家 1）'
  return props.settings.humanSide === 'blue' ? '我方（你）' : coachNameById(props.settings.blueCoachId)
})

const redLabel = computed(() => {
  if (isArena.value) return coachNameById(props.settings.redCoachId)
  if (!isAi.value) return '红色方（玩家 2）'
  return props.settings.humanSide === 'red' ? '我方（你）' : coachNameById(props.settings.redCoachId)
})

const formatHint = computed(() => {
  if (props.settings.format === 7) return '第 7 局自动开启巅峰对决'
  if (props.settings.format === 1) return '一局定胜负'
  return isAi.value || isArena.value
    ? `共 ${props.settings.format} 局 · 决胜局 AI 亮藏招`
    : `共 ${props.settings.format} 局系列赛`
})

const poolSpec = computed(() =>
  props.settings.mode === 'global' ? 'KPL 全局 BP（各队独立）' : '普通对局（无历史限制）',
)

const ruleSpec = computed(() =>
  props.settings.mode === 'global' ? '每方 5 Ban (2+3) · 20 手' : '无 Ban 位 · 10 手轮流选人',
)
</script>

<template>
  <div class="setup-screen">
    <div class="setup-glow" aria-hidden="true" />

    <header class="setup-top">
      <div class="brand">
        <span class="brand-mark"><Swords :size="20" /></span>
        <div class="brand-text">
          <strong><span class="brand-lower">lwl</span> BP</strong>
          <span>Draft Lab</span>
        </div>
      </div>

      <div class="setup-top-actions">
        <div class="theme-switch" role="group" aria-label="界面主题">
          <button type="button" :class="{ active: theme === 'dark' }" title="深色主题" @click="setTheme('dark')">
            <Moon :size="13" /><span>深色</span>
          </button>
          <button type="button" :class="{ active: theme === 'light' }" title="浅色主题" @click="setTheme('light')">
            <Sun :size="13" /><span>浅色</span>
          </button>
        </div>
        <span class="ai-status configured" title="纯前端算法引擎，零后端零密钥即时运行">
          <i />{{ aiDisplayName }} · 纯算法就绪
        </span>
      </div>
    </header>

    <main class="setup-lobby">
      <!-- 左侧：分步配置区 -->
      <section class="setup-config">
        <div class="setup-heading">
          <h1>王者荣耀 KPL 征召模拟</h1>
          <p>支持全局 BP、BO7 巅峰对决与 AI 执教推演</p>
        </div>

        <div class="setup-section">
          <div class="setup-step-label">
            <i>1</i>
            <span>对战方式</span>
          </div>

          <div class="opponent-grid cols-3">
            <button
              type="button"
              class="opponent-card"
              :class="{ active: settings.opponent === 'human' }"
              @click="setOpponent('human')"
            >
              <div class="opponent-head">
                <span class="opponent-icon"><Users :size="19" /></span>
                <em class="opponent-tag">本地同屏</em>
              </div>
              <div class="opponent-copy">
                <strong>双人对战</strong>
                <span>两人轮流禁选，一人执蓝一人执红。</span>
              </div>
            </button>

            <button
              type="button"
              class="opponent-card ai"
              :class="{ active: settings.opponent === 'ai' }"
              @click="setOpponent('ai')"
            >
              <div class="opponent-head">
                <span class="opponent-icon"><Bot :size="19" /></span>
                <em class="opponent-tag">{{ coachList.length }} 位教练</em>
              </div>
              <div class="opponent-copy">
                <strong>挑战 AI</strong>
                <span>纯算法教练接管对面整套思路与藏招。</span>
              </div>
            </button>

            <button
              type="button"
              class="opponent-card arena"
              :class="{ active: settings.opponent === 'ai-vs-ai' }"
              @click="setOpponent('ai-vs-ai')"
            >
              <div class="opponent-head">
                <span class="opponent-icon"><Cpu :size="19" /></span>
                <em class="opponent-tag">竞技场观战</em>
              </div>
              <div class="opponent-copy">
                <strong>AI 教练对决</strong>
                <span>蓝红双方由 AI 教练自动博弈，实时观战复盘。</span>
              </div>
            </button>
          </div>

          <transition name="setup-reveal">
            <div v-if="isAi" class="coach-config-stack">
              <div class="side-picker">
                <span class="field-label">我的阵营</span>
                <div class="side-toggle">
                  <button type="button" :class="{ active: settings.humanSide === 'blue' }" @click="setHumanSide('blue')">
                    <span class="side-dot blue" />执蓝 · 先手一抢
                  </button>
                  <button type="button" :class="{ active: settings.humanSide === 'red' }" @click="setHumanSide('red')">
                    <span class="side-dot red" />执红 · 后手反制
                  </button>
                </div>
              </div>
              <div class="side-picker">
                <span class="field-label">对手教练</span>
                <div class="coach-pills">
                  <button
                    v-for="c in coachList"
                    :key="c.id"
                    type="button"
                    class="coach-pill"
                    :class="{ active: activeOppCoachId === c.id }"
                    :title="c.tagline"
                    @click="setAiCoach(c.id)"
                  >
                    {{ c.name }}
                  </button>
                </div>
              </div>
            </div>
          </transition>

          <transition name="setup-reveal">
            <div v-if="isArena" class="coach-config-stack">
              <div class="side-picker">
                <span class="field-label"><span class="side-dot blue" />蓝方教练</span>
                <div class="coach-pills">
                  <button
                    v-for="c in coachList"
                    :key="c.id"
                    type="button"
                    class="coach-pill"
                    :class="{ active: (settings.blueCoachId || 'builtin') === c.id }"
                    :title="c.tagline"
                    @click="setSideCoach('blue', c.id)"
                  >
                    {{ c.name }}
                  </button>
                </div>
              </div>
              <div class="side-picker">
                <span class="field-label"><span class="side-dot red" />红方教练</span>
                <div class="coach-pills">
                  <button
                    v-for="c in coachList"
                    :key="c.id"
                    type="button"
                    class="coach-pill"
                    :class="{ active: (settings.redCoachId || 'builtin') === c.id }"
                    :title="c.tagline"
                    @click="setSideCoach('red', c.id)"
                  >
                    {{ c.name }}
                  </button>
                </div>
              </div>
            </div>
          </transition>
        </div>

        <div class="setup-section">
          <div class="setup-step-label">
            <i>2</i>
            <span>模式与赛制</span>
          </div>

          <div class="rule-panel">
            <div class="rule-field">
              <div class="rule-field-head">
                <span class="field-label">对局模式</span>
                <span class="rule-hint">{{ settings.mode === 'global' ? '默认 KPL 2026 · 每方 5 Ban' : '无 Ban 位 · 直接轮流选人' }}</span>
              </div>
              <div class="seg-group cols-2">
                <button type="button" :class="{ active: settings.mode === 'single' }" @click="setMode('single')">
                  普通对局
                </button>
                <button type="button" :class="{ active: settings.mode === 'global' }" @click="setMode('global')">
                  KPL 全局 BP
                </button>
              </div>
            </div>

            <div class="rule-field">
              <div class="rule-field-head">
                <span class="field-label">系列赛制</span>
                <span class="rule-hint">{{ formatHint }}</span>
              </div>
              <div class="seg-group cols-4">
                <button
                  v-for="fmt in formatList"
                  :key="fmt"
                  type="button"
                  :class="{ active: settings.format === fmt }"
                  @click="setFormat(fmt)"
                >
                  BO{{ fmt }}
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- 右侧：实时对局准备卡 -->
      <aside class="match-ticket">
        <div class="ticket-body">
          <header class="ticket-head">
            <div>
              <span class="ticket-eyebrow">MATCH PREVIEW</span>
              <h2>对局准备就绪</h2>
            </div>
            <span class="ticket-bo">BO{{ settings.format }}</span>
          </header>

          <div class="ticket-matchup">
            <div class="ticket-side blue">
              <span class="ticket-side-kicker">BLUE · 先手</span>
              <strong :title="blueLabel">{{ blueLabel }}</strong>
              <small>首抢权</small>
            </div>
            <span class="ticket-vs">VS</span>
            <div class="ticket-side red">
              <span class="ticket-side-kicker">RED · 后手</span>
              <strong :title="redLabel">{{ redLabel }}</strong>
              <small>Counter 位</small>
            </div>
          </div>

          <dl class="ticket-specs">
            <div>
              <dt>英雄池机制</dt>
              <dd>{{ poolSpec }}</dd>
            </div>
            <div>
              <dt>禁选流程</dt>
              <dd>{{ ruleSpec }}</dd>
            </div>
            <div>
              <dt>赛后复盘</dt>
              <dd class="ok">七维硬指标 · 本地秒出复盘</dd>
            </div>
            <div v-if="settings.format === 7">
              <dt>BO7 特殊规则</dt>
              <dd class="gold">第 7 局巅峰对决（盲选）</dd>
            </div>
          </dl>
        </div>

        <div class="ticket-footer">
          <button type="button" class="start-draft" @click="emit('start')">
            进入 BP 界面<ChevronRight :size="18" />
          </button>
          <p class="ticket-note">本地已缓存 133 名英雄 · 系列赛进度自动保存</p>
        </div>
      </aside>
    </main>
  </div>
</template>

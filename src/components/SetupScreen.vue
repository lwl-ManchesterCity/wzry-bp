<script setup lang="ts">
import { computed } from 'vue'
import { Bot, ChevronRight, Moon, Sun, Swords, Users } from 'lucide-vue-next'
import { useTheme } from '../composables/useTheme'
import type { MatchFormat, Opponent, SeriesSettings, Side } from '../types'

const props = defineProps<{
  settings: SeriesSettings
  aiConfigured: boolean
  model: string
}>()

const emit = defineEmits<{
  change: [patch: Partial<SeriesSettings>]
  start: []
}>()

const { theme, setTheme } = useTheme()

const formatList: MatchFormat[] = [1, 3, 5, 7]

const isAi = computed(() => props.settings.opponent === 'ai')

function setOpponent(opponent: Opponent) {
  if (opponent === props.settings.opponent) return
  emit('change', { opponent })
}

function setHumanSide(humanSide: Side) {
  if (humanSide === props.settings.humanSide) return
  emit('change', { humanSide })
}

function setMode(mode: SeriesSettings['mode']) {
  if (mode === props.settings.mode) return
  emit('change', mode === 'global' ? { mode, ruleset: 'kpl2026' } : { mode })
}

function setFormat(format: MatchFormat) {
  if (format === props.settings.format) return
  emit('change', { format })
}

const aiDisplayName = computed(() => (props.aiConfigured ? props.model || 'DeepSeek AI' : '规则引擎 AI'))

const blueLabel = computed(() => {
  if (!isAi.value) return '蓝色方（玩家 1）'
  return props.settings.humanSide === 'blue' ? '我方（你）' : aiDisplayName.value
})

const redLabel = computed(() => {
  if (!isAi.value) return '红色方（玩家 2）'
  return props.settings.humanSide === 'red' ? '我方（你）' : aiDisplayName.value
})

const formatHint = computed(() => {
  if (props.settings.format === 7) return '第 7 局自动开启巅峰对决'
  if (props.settings.format === 1) return '一局定胜负'
  return isAi.value
    ? `共 ${props.settings.format} 局 · 决胜局 AI 亮藏招`
    : `共 ${props.settings.format} 局系列赛`
})

const poolSpec = computed(() =>
  props.settings.mode === 'global' ? 'KPL 全局 BP（各队独立）' : '普通单局（每局重置）',
)

const ruleSpec = computed(() => '每方 5 Ban (2+3) · 20 手')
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
        <span class="ai-status" :class="{ configured: aiConfigured }" :title="model">
          <i />{{ model || 'DeepSeek' }} {{ aiConfigured ? '已配置' : '待配置' }}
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

          <div class="opponent-grid">
            <button
              type="button"
              class="opponent-card"
              :class="{ active: settings.opponent === 'human' }"
              @click="setOpponent('human')"
            >
              <div class="opponent-head">
                <span class="opponent-icon"><Users :size="20" /></span>
                <em class="opponent-tag">本地同屏</em>
              </div>
              <div class="opponent-copy">
                <strong>双人对战</strong>
                <span>两人共用设备轮流禁选，一人执蓝一人执红。</span>
              </div>
            </button>

            <button
              type="button"
              class="opponent-card ai"
              :class="{ active: settings.opponent === 'ai' }"
              @click="setOpponent('ai')"
            >
              <div class="opponent-head">
                <span class="opponent-icon"><Bot :size="20" /></span>
                <em class="opponent-tag">{{ aiConfigured ? 'DeepSeek 执教' : '规则引擎代打' }}</em>
              </div>
              <div class="opponent-copy">
                <strong>挑战 AI</strong>
                <span>AI 接管对面整套思路与藏招，你只操作己方。</span>
              </div>
            </button>
          </div>

          <transition name="setup-reveal">
            <div v-if="isAi" class="side-picker">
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
                <span v-if="settings.mode === 'global'" class="rule-hint">默认 KPL 2026 · 每方 5 Ban</span>
              </div>
              <div class="seg-group cols-2">
                <button type="button" :class="{ active: settings.mode === 'single' }" @click="setMode('single')">
                  普通单局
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
              <dd :class="{ ok: aiConfigured }">
                {{ aiConfigured ? '五轴模型 + DeepSeek 解读' : '五轴与体系分析（未配密钥）' }}
              </dd>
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

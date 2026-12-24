<script setup lang="ts">
import { computed } from 'vue'
import { EyeOff, History, X } from 'lucide-vue-next'
import synergyData from '../data/hero-synergy.json'
import { LANES, heroLaneLabel } from '../data/meta'
import { setHeroDrag } from '../engine/dragPayload'
import type { ActionType, Hero, Side } from '../types'

type TraitTuple = [number, number, number, number, number, number, number, number, string, string]
const traitMap = synergyData.traits as unknown as Record<string, TraitTuple>

const props = defineProps<{
  side: Side
  name: string
  picks: Hero[]
  bans: Hero[]
  globalUsed: Hero[]
  banCount: number
  active: boolean
  actionType: ActionType
  isPeak: boolean
  hidden: boolean
  revealPending: boolean
}>()

const emit = defineEmits<{
  updateName: [name: string]
  remove: [heroId: number]
}>()

const pickSlots = computed(() => Array.from({ length: 5 }, (_, index) => props.picks[index] ?? null))
const sideLabel = computed(() => props.side === 'blue' ? 'BLUE SIDE' : 'RED SIDE')
const laneCoverage = computed(() => {
  const covered = new Set(props.picks.flatMap((hero) => hero.laneIds))
  return LANES.filter((lane) => lane.id !== 0).map((lane) => ({ ...lane, covered: covered.has(lane.id) }))
})

/** 实时阵容体检：选人阶段即时反馈前排、开团、保人与伤害结构 */
const healthChips = computed(() => {
  if (props.hidden || props.picks.length === 0) return []
  const traits = props.picks.map((h) => traitMap[String(h.id)]).filter((t): t is TraitTuple => Boolean(t))
  if (!traits.length) return []

  const frontSum = traits.reduce((sum, t) => sum + t[0], 0)
  const hasEngage = traits.some((t) => t[1] >= 2)
  const hasPeel = traits.some((t) => t[2] >= 2)
  const hasPhys = traits.some((t) => t[9] === 'phys' || t[9] === 'mixed' || t[9] === 'true')
  const hasMagic = traits.some((t) => t[9] === 'magic' || t[9] === 'mixed' || t[9] === 'true')
  const count = props.picks.length

  const chips: { key: string; label: string; ok: boolean }[] = []
  if (frontSum >= 3) chips.push({ key: 'front', label: '前排承伤', ok: true })
  else if (count >= 3) chips.push({ key: 'front', label: '缺前排', ok: false })

  if (hasEngage) chips.push({ key: 'engage', label: '先手开团', ok: true })
  else if (count >= 3) chips.push({ key: 'engage', label: '缺开团', ok: false })

  if (hasPeel) chips.push({ key: 'peel', label: '保护链', ok: true })
  else if (count >= 4) chips.push({ key: 'peel', label: '缺保护', ok: false })

  if (count >= 3) {
    if (hasPhys && hasMagic) chips.push({ key: 'dmg', label: '混伤齐全', ok: true })
    else if (!hasMagic) chips.push({ key: 'dmg', label: '缺法伤', ok: false })
    else if (!hasPhys) chips.push({ key: 'dmg', label: '缺物伤', ok: false })
  }
  return chips
})

function onNameInput(event: Event) {
  emit('updateName', (event.target as HTMLInputElement).value)
}

/** 侧栏英雄也能拖到分路面板上，避免只能从面板内部拖 */
function onDragStart(event: DragEvent, hero: Hero) {
  if (event.dataTransfer) setHeroDrag(event.dataTransfer, props.side, hero.id)
}
</script>

<template>
  <aside class="team-panel" :class="[side, { active, concealed: hidden }]">
    <div class="team-accent" />
    <header class="team-header">
      <div class="team-identity">
        <span class="team-side-label">{{ sideLabel }}</span>
        <span v-if="active" class="active-tag" :class="actionType"><i />{{ actionType === 'ban' ? '正在禁用' : '正在选择' }}</span>
      </div>
      <input
        class="team-name"
        :value="name"
        :aria-label="`${side === 'blue' ? '蓝方' : '红方'}队伍名称`"
        maxlength="16"
        @input="onNameInput"
      >
      <div class="team-caption">
        <span>{{ isPeak ? '巅峰对决' : '征召阵容' }}</span>
        <span>{{ picks.length }} / 5</span>
      </div>
    </header>

    <div v-if="hidden" class="privacy-notice">
      <EyeOff :size="14" />
      对方阵容保密中
    </div>

    <div class="pick-list">
      <div
        v-for="(hero, index) in pickSlots"
        :key="index"
        class="pick-slot"
        :class="{ filled: hero && !hidden, placeholder: !hero || hidden, next: active && actionType === 'pick' && !hero && index === picks.length }"
        :draggable="Boolean(hero) && !hidden"
        @dragstart="hero && !hidden && onDragStart($event, hero)"
      >
        <template v-if="hero && !hidden">
          <img :src="hero.avatar" :alt="hero.name" class="pick-avatar">
          <div class="pick-gradient" />
          <div class="pick-meta">
            <span class="pick-index">0{{ index + 1 }}</span>
            <strong>{{ hero.name }}</strong>
            <span>{{ heroLaneLabel(hero) }}</span>
          </div>
          <button
            v-if="isPeak && revealPending"
            class="remove-pick"
            title="移除该英雄"
            @click="emit('remove', hero.id)"
          >
            <X :size="14" />
          </button>
        </template>
        <template v-else>
          <span class="slot-number">{{ String(index + 1).padStart(2, '0') }}</span>
          <span v-if="hidden" class="slot-secret">?</span>
          <span v-else class="slot-empty">
            <i class="slot-plus">+</i>
            <em>待选英雄</em>
          </span>
        </template>
      </div>
    </div>

    <div v-if="healthChips.length" class="team-health" aria-label="实时阵容体检">
      <span
        v-for="chip in healthChips"
        :key="chip.key"
        class="health-chip"
        :class="chip.ok ? 'ok' : 'warn'"
      >{{ chip.ok ? '✓' : '⚠' }} {{ chip.label }}</span>
    </div>

    <div v-if="!isPeak" class="lane-coverage">
      <span
        v-for="lane in laneCoverage"
        :key="lane.id"
        class="lane-chip"
        :class="{ covered: lane.covered }"
      >{{ lane.label }}</span>
    </div>

    <section v-if="isPeak" class="peak-note">
      <span>自由征召</span>
      <p>无 Ban · 无历史限制 · 允许双方同英雄</p>
    </section>

    <section v-if="globalUsed.length" class="used-section">
      <div class="section-label">
        <span><History :size="13" />本队全局已用</span>
        <b>{{ globalUsed.length }}</b>
      </div>
      <div class="used-avatars">
        <img
          v-for="hero in globalUsed"
          :key="hero.id"
          :src="hero.avatar"
          :alt="hero.name"
          :title="hero.name"
        >
      </div>
    </section>
  </aside>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import {
  Activity,
  AlertCircle,
  Bot,
  BrainCircuit,
  Check,
  ChevronDown,
  Clock3,
  Copy,
  Database,
  Layers,
  LoaderCircle,
  Radar,
  RefreshCw,
  Route,
  Shield,
  Sparkles,
  Swords,
  TrendingUp,
  X,
} from 'lucide-vue-next'
import heroesData from '../data/heroes.json'
import { runLocalReview } from '../engine/local-ai'
import type { AiDraftCandidate, AiTurnRecord, DraftReview, Hero, SeriesSnapshot, StatsBasis, StructureFinding, SynergyBasis } from '../types'
import RadarChart from './RadarChart.vue'

const props = defineProps<{
  snapshot: SeriesSnapshot
  aiHistory: AiTurnRecord[]
}>()

const baseUrl = import.meta.env.BASE_URL
const heroMap = new Map((heroesData as Hero[]).map((hero) => [
  hero.id,
  { ...hero, avatar: hero.avatar.startsWith('/') ? `${baseUrl}${hero.avatar.slice(1)}` : hero.avatar },
]))

const emit = defineEmits<{ close: [] }>()
const review = ref<DraftReview | null>(null)
const statsBasis = ref<StatsBasis | null>(null)
const synergyBasis = ref<SynergyBasis | null>(null)
const loading = ref(false)
const error = ref('')
const responseModel = ref('')
const activeTab = ref<'verdict' | 'matchup' | 'evidence'>('verdict')
const copied = ref(false)
let copyTimer: ReturnType<typeof setTimeout> | null = null

function rateClass(rate: number | null) {
  if (rate === null) return ''
  if (rate >= 55) return 'high'
  if (rate <= 45) return 'low'
  return ''
}

const favoredText = computed(() => {
  if (!review.value) return ''
  if (review.value.verdict.favoredSide === 'even') return '双方均势'
  return review.value.verdict.favoredSide === 'blue'
    ? `${props.snapshot.blueName}阵容占优`
    : `${props.snapshot.redName}阵容占优`
})

const phaseCurve = computed(() => synergyBasis.value?.phaseCurve ?? [])
const phaseNotes = computed(() => synergyBasis.value?.phaseNotes ?? [])
const counterAnalysis = computed(() => synergyBasis.value?.counters ?? null)
const hasCounters = computed(() => Boolean(counterAnalysis.value && (counterAnalysis.value.blueHits.length || counterAnalysis.value.redHits.length)))
const chemistryAnalysis = computed(() => synergyBasis.value?.chemistry ?? null)
const bpStrategyAnalysis = computed(() => synergyBasis.value?.bpStrategy ?? null)
const bpKeyTurns = computed(() => bpStrategyAnalysis.value?.keyTurns ?? [])
const hasBpStrategy = computed(() => Boolean(bpStrategyAnalysis.value && (bpStrategyAnalysis.value.hasBans || bpStrategyAnalysis.value.isGlobalSeries || bpKeyTurns.value.length > 0)))
const ECONOMY_STATUS_LABEL: Record<string, string> = {
  smooth: '分配顺畅',
  balanced: '分配均衡',
  tight: '资源偏紧',
  conflict: '抢钱冲突',
}

// AI 逐手历史按局分组，同一局内按落子顺序排；序号是这一方在本局的第几手禁/选
const aiHistoryGames = computed(() => {
  const groups = new Map<number, AiTurnRecord[]>()
  for (const record of props.aiHistory) {
    const list = groups.get(record.gameNumber) ?? []
    list.push(record)
    groups.set(record.gameNumber, list)
  }
  return [...groups.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([gameNumber, records]) => {
      let picks = 0
      let bans = 0
      const turns = records
        .slice()
        .sort((a, b) => a.step - b.step)
        .map((record) => {
          if (record.type === 'ban') bans += 1
          else picks += 1
          return { ...record, ordinal: record.type === 'ban' ? bans : picks }
        })
      return { gameNumber, turns }
    })
})

/** 模型选中的是候选里的第几名；不在候选里（兜底落子）返回 0 */
function chosenRank(record: AiTurnRecord) {
  const index = record.shortlist.findIndex((cand) => cand.heroId === record.heroId)
  return index < 0 ? 0 : index + 1
}

/** 选中项比规则首选（候选第 1 个）高多少：正数高、负数低，按显示用的四舍五入分计算 */
function scoreGap(record: AiTurnRecord) {
  const top = record.shortlist[0]
  const chosen = record.shortlist.find((cand) => cand.heroId === record.heroId)
  return top && chosen ? Math.round(chosen.score) - Math.round(top.score) : 0
}

/** 候选的关键依据：选人给「凑成哪五人」，禁人给「禁后对手损失」 */
function planText(cand: AiDraftCandidate) {
  if (cand.banImpact !== null) {
    const target = cand.banTarget?.length ? `，对手原本能凑成 ${cand.banTarget.join('、')}` : ''
    return `禁后对手整队 −${cand.banImpact}${target}`
  }
  if (cand.lineup?.length) return `凑成 ${cand.lineup.join('、')}`
  return ''
}

const teamSections = computed(() => {
  if (!review.value) return []
  return [
    { side: 'blue', name: props.snapshot.blueName, data: review.value.blue },
    { side: 'red', name: props.snapshot.redName, data: review.value.red },
  ]
})

const basisSections = computed(() => {
  if (!statsBasis.value) return []
  return [
    { side: 'blue', name: props.snapshot.blueName, data: statsBasis.value.blue },
    { side: 'red', name: props.snapshot.redName, data: statsBasis.value.red },
  ]
})

// 客观协同结论优先展示，模型的解释挂到对应组合下；两者都来自服务端校验过的数据
const synergySections = computed(() => {
  if (!synergyBasis.value) return []
  const notes = review.value?.synergyNotes ?? []
  const build = (side: 'blue' | 'red', name: string) => {
    const data = synergyBasis.value![side]
    const cards = data.combos.map((combo) => ({
      ...combo,
      note: notes.find((note) => note.side === side && combo.heroes.every((hero) => note.combo.includes(hero))),
    }))
    const priority = (finding: StructureFinding) => {
      if (finding.title.includes('保护')) return 0
      return finding.level === 'weak' ? 1 : 2
    }
    const topFindings = [...data.findings].sort((a, b) => priority(a) - priority(b)).slice(0, 4)
    return { side, name, cards, broken: data.broken, structure: data.structure, topFindings }
  }
  return [build('blue', props.snapshot.blueName), build('red', props.snapshot.redName)]
})

const crossNotes = computed(() => synergyBasis.value?.crossNotes ?? [])

const AXIS_LABEL: Record<string, string> = {
  lane: '线上优势',
  skirmish: '小规模团战',
  rotate: '支援能力',
  teamfight: '团战优势',
  siege: '推进能力',
}

const axisRows = computed(() => {
  const axes = synergyBasis.value?.axes
  if (!axes) return []
  return Object.entries(AXIS_LABEL).map(([key, label]) => ({ key, label, ...axes[key as keyof typeof axes] }))
})

const laneRows = computed(() => synergyBasis.value?.lanes ?? [])
const axisNotes = computed(() => synergyBasis.value?.axisNotes ?? [])

// 八维雷达：底层量与 structure 同口径，百分位归一，蓝红叠加看整体形状差
const radarAxes = computed(() => synergyBasis.value?.radar?.axes ?? [])

// 体系闭环度与胜利路径：环节是硬条件，缺口比分数更能说明问题
const closureBasis = computed(() => synergyBasis.value?.closure ?? null)
const closureSections = computed(() => {
  const closure = closureBasis.value
  if (!closure) return []
  return [
    { side: 'blue' as const, name: props.snapshot.blueName, data: closure.blue },
    { side: 'red' as const, name: props.snapshot.redName, data: closure.red },
  ]
})

// 版本强度：与闭环度并列展示，用量（诊断 / 裁决）由服务端策略给出
const metaPolicy = computed(() => synergyBasis.value?.meta?.policy ?? null)
const metaSections = computed(() => {
  const meta = synergyBasis.value?.meta
  if (!meta) return []
  return [
    { side: 'blue' as const, name: props.snapshot.blueName, data: meta.blue },
    { side: 'red' as const, name: props.snapshot.redName, data: meta.red },
  ]
})

// 第二层只在有对位内容时出现；第三层只在有事实块时出现，避免空标题
const hasMatchup = computed(() => Boolean(review.value?.matchups.length) || axisRows.value.length > 0 || radarAxes.value.length > 0)
const hasEvidence = computed(
  () => closureSections.value.length > 0 || metaSections.value.length > 0 || synergySections.value.length > 0 || Boolean(statsBasis.value) || aiHistoryGames.value.length > 0,
)

async function copySummary() {
  if (!review.value) return
  const r = review.value
  const lines = [
    `【wzry-bp 阵容复盘 · 第 ${props.snapshot.currentGame.number} 局 / BO${props.snapshot.settings.format}】`,
    `${props.snapshot.blueName} ${r.verdict.blueWinRate}% vs ${props.snapshot.redName} ${r.verdict.redWinRate}%（${favoredText.value}）`,
    `综合判断：${r.verdict.summary}`,
    '',
    '本场获胜条件：',
    ...r.keyFactors.map((f, i) => `${i + 1}. ${f}`),
  ]
  try {
    await navigator.clipboard.writeText(lines.join('\n'))
    copied.value = true
    if (copyTimer) clearTimeout(copyTimer)
    copyTimer = setTimeout(() => { copied.value = false }, 1800)
  } catch {
    // 剪贴板不可用时静默忽略
  }
}

function requestReview() {
  loading.value = true
  error.value = ''
  activeTab.value = 'verdict'
  try {
    const result = runLocalReview(props.snapshot)
    review.value = result.review
    statsBasis.value = result.statsBasis
    synergyBasis.value = result.synergyBasis
    responseModel.value = result.model
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '复盘计算异常'
  } finally {
    loading.value = false
  }
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && !loading.value) emit('close')
}

onMounted(() => {
  document.addEventListener('keydown', onKeydown)
  document.body.style.overflow = 'hidden'
  // 纯前端算法复盘，打开弹窗即刻出结果
  requestReview()
})

onUnmounted(() => {
  document.removeEventListener('keydown', onKeydown)
  document.body.style.overflow = ''
  if (copyTimer) clearTimeout(copyTimer)
})
</script>

<template>
  <div class="modal-backdrop" @click.self="!loading && emit('close')">
    <section class="review-modal" role="dialog" aria-modal="true" aria-label="AI 阵容复盘">
      <header class="review-header">
        <div class="review-title">
          <span class="review-logo"><BrainCircuit :size="23" /></span>
          <div>
            <span>KPL ALGORITHM REVIEW</span>
            <h2>阵容复盘分析</h2>
          </div>
        </div>
        <div class="review-header-meta">
          <span>第 {{ snapshot.currentGame.number }} 局 · BO{{ snapshot.settings.format }}</span>
          <button :disabled="loading" title="关闭" @click="emit('close')"><X :size="20" /></button>
        </div>
      </header>

      <div class="review-body">
        <div v-if="!review && !loading" class="review-intro">
          <div class="intro-orb"><Sparkles :size="34" /></div>
          <span class="eyebrow">CURRENT DRAFT ANALYSIS</span>
          <h3>从阵容组合到对局策略</h3>
          <p>将基于本局完整 Ban/Pick 顺序、双方阵容及全局 BP 历史生成七维算法复盘。</p>
          <div class="analysis-scope">
            <span>阵容强弱期</span>
            <span>分路与联动</span>
            <span>胜负倾向</span>
            <span>分阶段打法</span>
          </div>
          <div class="review-disclaimer">
            胜率百分比仅表示模型对阵容的主观判断，不代表真实统计胜率。
          </div>
          <div v-if="error" class="review-error"><AlertCircle :size="18" /><span>{{ error }}</span></div>
          <button class="generate-review" @click="requestReview">
            <Sparkles :size="18" />
            {{ error ? '重新计算复盘' : '生成阵容复盘' }}
          </button>
        </div>

        <div v-else-if="loading" class="review-loading">
          <LoaderCircle :size="40" class="spin" />
          <h3>正在分析双方阵容</h3>
          <p>评估对线、阵容联动、强势期与获胜条件…</p>
        </div>

        <template v-else-if="review">
          <!-- 顶部 3-Tab 分层切换 + 复制战报 -->
          <nav class="review-tabs" role="tablist" aria-label="复盘模块">
            <div class="review-tab-group">
              <button
                type="button"
                role="tab"
                data-review-tab="verdict"
                :aria-selected="activeTab === 'verdict'"
                :class="{ active: activeTab === 'verdict' }"
                @click="activeTab = 'verdict'"
              >
                核心结论
              </button>
              <button
                v-if="hasMatchup"
                type="button"
                role="tab"
                data-review-tab="matchup"
                :aria-selected="activeTab === 'matchup'"
                :class="{ active: activeTab === 'matchup' }"
                @click="activeTab = 'matchup'"
              >
                五轴与对位
              </button>
              <button
                v-if="hasEvidence"
                type="button"
                role="tab"
                data-review-tab="evidence"
                :aria-selected="activeTab === 'evidence'"
                :class="{ active: activeTab === 'evidence' }"
                @click="activeTab = 'evidence'"
              >
                依据 &amp; AI 历史
              </button>
            </div>
            <div class="review-tab-actions">
              <button type="button" class="review-copy-btn" :class="{ copied }" @click="copySummary">
                <Check v-if="copied" :size="13" />
                <Copy v-else :size="13" />
                {{ copied ? '已复制战报' : '复制复盘摘要' }}
              </button>
              <button type="button" class="review-copy-btn" :disabled="loading" @click="requestReview">
                <RefreshCw :size="13" />重新分析
              </button>
            </div>
          </nav>

          <!-- Tab 1 · 核心结论：谁占优、获胜条件、双方怎么打 -->
          <section v-show="activeTab === 'verdict'" class="review-layer">

            <section class="verdict-card">
              <div class="verdict-topline">
                <span><Swords :size="15" />综合阵容判断</span>
                <span>置信度：{{ review.verdict.confidence }}<template v-if="responseModel"> · {{ responseModel }}</template></span>
              </div>
              <div class="verdict-main">
                <div class="win-team blue">
                  <span>{{ snapshot.blueName }}</span>
                  <strong>{{ review.verdict.blueWinRate }}<small>%</small></strong>
                </div>
                <div class="verdict-center">
                  <span>阵容倾向</span>
                  <b>{{ favoredText }}</b>
                </div>
                <div class="win-team red">
                  <span>{{ snapshot.redName }}</span>
                  <strong>{{ review.verdict.redWinRate }}<small>%</small></strong>
                </div>
              </div>
              <div class="win-rate-track">
                <i :style="{ width: `${review.verdict.blueWinRate}%` }" />
              </div>
              <p>{{ review.verdict.summary }}</p>

              <!-- 前 / 中 / 后期三段节奏曲线 -->
              <div v-if="phaseCurve.length" class="phase-curve">
                <div class="phase-curve-head">
                  <span><Clock3 :size="13" />前 / 中 / 后期节奏倾向</span>
                  <small>对比各时间段双方发力窗口</small>
                </div>
                <div class="phase-curve-grid">
                  <div v-for="pt in phaseCurve" :key="pt.key" class="phase-point">
                    <div class="phase-point-top">
                      <span>{{ pt.label }}</span>
                      <b><em class="blue">{{ pt.blue }}%</em> / <em class="red">{{ pt.red }}%</em></b>
                    </div>
                    <div class="phase-point-bar">
                      <i :style="{ width: `${pt.blue}%` }" />
                    </div>
                  </div>
                </div>
                <ul v-if="phaseNotes.length" class="phase-notes">
                  <li v-for="note in phaseNotes" :key="note">{{ note }}</li>
                </ul>
              </div>
            </section>

            <section v-if="review.keyFactors.length" class="key-factors">
              <h3>本场获胜条件</h3>
              <ul><li v-for="(item, index) in review.keyFactors" :key="item"><span>0{{ index + 1 }}</span>{{ item }}</li></ul>
            </section>

            <div class="team-review-grid">
              <section v-for="team in teamSections" :key="team.side" class="team-review" :class="team.side">
                <h3><Shield :size="18" />{{ team.name }}</h3>
                <div class="review-columns">
                  <div>
                    <h4>阵容优势</h4>
                    <ul class="strengths"><li v-for="item in team.data.strengths" :key="item">{{ item }}</li></ul>
                  </div>
                  <div>
                    <h4>潜在短板</h4>
                    <ul class="weaknesses"><li v-for="item in team.data.weaknesses" :key="item">{{ item }}</li></ul>
                  </div>
                </div>
                <div class="timing"><Clock3 :size="15" /><div><b>关键节奏</b><p>{{ team.data.keyTiming }}</p></div></div>
                <div class="gameplan">
                  <h4>推荐打法</h4>
                  <ol><li v-for="item in team.data.gameplan" :key="item">{{ item }}</li></ol>
                </div>
              </section>
            </div>
          </section>

          <!-- Tab 2 · 五轴与对位：八维画像 + 关键对位联动 + 五轴对局模型 -->
          <section v-if="hasMatchup" v-show="activeTab === 'matchup'" class="review-layer">

            <section v-if="radarAxes.length" class="radar-basis">
              <header class="synergy-head">
                <h3><Radar :size="16" />八维阵容画像</h3>
                <span>蓝红叠加 · 0-100 能力值</span>
              </header>
              <RadarChart :axes="radarAxes" :blue-name="snapshot.blueName" :red-name="snapshot.redName" />
            </section>

            <section v-if="hasCounters && counterAnalysis" class="counter-basis">
              <header class="synergy-head">
                <h3><Shield :size="16" />机制硬克制关系</h3>
                <span>{{ snapshot.blueName }} {{ counterAnalysis.blueScore }} vs {{ snapshot.redName }} {{ counterAnalysis.redScore }}</span>
              </header>
              <div class="counter-grid">
                <div class="counter-col blue">
                  <h4>{{ snapshot.blueName }}克制点</h4>
                  <ul v-if="counterAnalysis.blueHits.length">
                    <li v-for="hit in counterAnalysis.blueHits" :key="`bc-${hit.byId}-${hit.tag}`" :class="hit.tier">
                      <div class="counter-hit-top">
                        <span class="counter-tier">{{ hit.tier === 'hard' ? '天克' : '克制' }}</span>
                        <b>{{ hit.by }} → {{ hit.against.join('、') }}</b>
                        <em>{{ hit.tag }}</em>
                      </div>
                      <p>{{ hit.reason }}</p>
                    </li>
                  </ul>
                  <p v-else class="counter-empty">未触发明显机制硬克制</p>
                </div>
                <div class="counter-col red">
                  <h4>{{ snapshot.redName }}克制点</h4>
                  <ul v-if="counterAnalysis.redHits.length">
                    <li v-for="hit in counterAnalysis.redHits" :key="`rc-${hit.byId}-${hit.tag}`" :class="hit.tier">
                      <div class="counter-hit-top">
                        <span class="counter-tier">{{ hit.tier === 'hard' ? '天克' : '克制' }}</span>
                        <b>{{ hit.by }} → {{ hit.against.join('、') }}</b>
                        <em>{{ hit.tag }}</em>
                      </div>
                      <p>{{ hit.reason }}</p>
                    </li>
                  </ul>
                  <p v-else class="counter-empty">未触发明显机制硬克制</p>
                </div>
              </div>
            </section>

            <section v-if="review.matchups.length" class="matchup-section">
              <h3><Swords :size="18" />关键对位与联动</h3>
              <div class="matchup-grid">
                <article v-for="item in review.matchups" :key="item.title">
                  <h4>{{ item.title }}</h4>
                  <p>{{ item.analysis }}</p>
                </article>
              </div>
            </section>

            <section v-if="axisRows.length" class="axis-basis">
              <header class="synergy-head">
                <h3><Activity :size="16" />五轴对局模型</h3>
                <span>0-100 为相对五人上限 · 两侧独立计分</span>
              </header>

              <div class="axis-list">
                <div v-for="row in axisRows" :key="row.key" class="axis-row">
                  <span class="axis-label">{{ row.label }}</span>
                  <div class="axis-bars">
                    <span class="bar-track"><i class="blue" :style="{ width: `${row.blue}%` }" /></span>
                    <span class="bar-track"><i class="red" :style="{ width: `${row.red}%` }" /></span>
                  </div>
                  <span class="axis-num"><b class="blue">{{ row.blue }}</b><em>/</em><b class="red">{{ row.red }}</b></span>
                  <span class="axis-lead" :class="Math.abs(row.diff) < 6 ? 'even' : row.diff > 0 ? 'blue' : 'red'">
                    {{ Math.abs(row.diff) < 6 ? '接近' : `${row.diff > 0 ? '蓝 +' : '红 +'}${Math.abs(row.diff)}` }}
                  </span>
                </div>
              </div>

              <div class="lane-grid">
                <div v-for="(lane, index) in laneRows" :key="index" class="lane-row">
                  <span class="lane-name">{{ lane.lane }}</span>
                  <span class="lane-side blue" :class="{ vacant: !lane.blue }" :title="lane.blue?.reasons.join('、')">
                    {{ lane.blue ? `${lane.blue.name} ${lane.blue.score}` : '无人' }}<i v-if="lane.blue && !lane.blue.natural" class="lane-off">补位</i>
                  </span>
                  <span class="lane-vs">vs</span>
                  <span class="lane-side red" :class="{ vacant: !lane.red }" :title="lane.red?.reasons.join('、')">
                    {{ lane.red ? `${lane.red.name} ${lane.red.score}` : '无人' }}<i v-if="lane.red && !lane.red.natural" class="lane-off">补位</i>
                  </span>
                  <span class="lane-edge" :class="lane.vacant ? 'vacant' : lane.leader">
                    {{ lane.vacant ? '无对位' : lane.leader === 'even' ? '持平' : `${lane.leader === 'blue' ? '蓝 +' : '红 +'}${Math.abs(lane.edge)}` }}
                  </span>
                </div>
              </div>

              <ul v-if="axisNotes.length" class="axis-notes">
                <li v-for="note in axisNotes" :key="note">{{ note }}</li>
              </ul>
            </section>
          </section>

          <!-- Tab 3 · 数据依据 & AI 历史 -->
          <section v-if="hasEvidence" v-show="activeTab === 'evidence'" class="review-layer">
            <div class="evidence-body flat">
              <section v-if="closureSections.length" class="closure-basis">
                <header class="synergy-head">
                  <h3><Route :size="16" />体系闭环度与胜利路径</h3>
                  <span>七项硬环节 · 有或没有，不做加权</span>
                </header>

                <div class="closure-rows">
                  <div v-for="team in closureSections" :key="team.side" class="closure-row" :class="team.side">
                    <div class="closure-line">
                      <span class="closure-team">{{ team.name }}</span>
                      <b class="closure-count">{{ team.data.passed }}<em>/{{ team.data.total }}</em></b>
                      <span class="closure-tier" :class="team.data.tier">{{ team.data.tierLabel }}</span>
                      <span v-if="team.data.missing.length" class="closure-missing">缺 {{ team.data.missing.join('、') }}</span>
                      <span v-else class="closure-full">无缺口</span>
                    </div>
                    <div class="closure-checks">
                      <span
                        v-for="check in team.data.checks"
                        :key="check.key"
                        class="closure-chip"
                        :class="{ ok: check.ok }"
                        :title="check.detail"
                      >
                        <i>{{ check.ok ? '✓' : '✗' }}</i>{{ check.label }}
                      </span>
                    </div>
                    <div v-if="team.data.paths" class="path-list">
                      <div v-for="item in team.data.paths.paths" :key="item.key" class="path-row" :class="item.status">
                        <span class="path-label">{{ item.label }}</span>
                        <span class="path-status">{{ item.statusLabel }}</span>
                        <span class="path-detail">{{ item.detail }}</span>
                      </div>
                    </div>
                  </div>
                </div>

                <div class="closure-hint" :class="{ active: closureBasis?.hint?.active }">
                  {{ closureBasis?.hint?.text }}
                  <em v-if="closureBasis?.paths">{{ closureBasis.paths.text }}</em>
                </div>
              </section>

              <section v-if="metaSections.length" class="meta-basis">
                <header class="synergy-head">
                  <h3><TrendingUp :size="16" />版本强度</h3>
                  <span>{{ synergyBasis?.meta?.fused ? 'KPL 职业数据 × 巅峰赛/大众与社区梯度融合（0–100）' : '赛季出场 × 胜率合成 0-100 · 未登场不计低分' }}</span>
                </header>

                <div class="meta-rows">
                  <div v-for="team in metaSections" :key="team.side" class="meta-row" :class="team.side">
                    <div class="meta-line">
                      <span class="meta-team">{{ team.name }}</span>
                      <b class="meta-avg">{{ team.data.avg ?? '—' }}</b>
                      <span class="meta-samples">有效样本 {{ team.data.knownCount }}/5</span>
                    </div>
                    <div class="meta-members">
                      <span
                        v-for="hero in team.data.members"
                        :key="hero.id"
                        class="meta-chip"
                        :class="{ none: hero.score === null }"
                        :title="[hero.communityTag, hero.note].filter(Boolean).join(' · ')"
                      >
                        <b>{{ hero.name }}</b>
                        <template v-if="hero.score !== null">
                          <em class="meta-tier" :class="hero.tier">{{ hero.tier }}</em>
                          <span class="meta-score">{{ hero.score }}</span>
                          <i>{{ hero.games > 0 ? `${hero.games} 场 · ${hero.winRate}%` : 'KPL 未登场' }}{{ hero.communityTier ? ` · 巅峰${hero.communityTier}` : '' }}</i>
                        </template>
                        <i v-else>未登场</i>
                      </span>
                    </div>
                  </div>
                </div>

                <p v-if="metaPolicy" class="meta-policy-line">
                  <span class="meta-policy" :class="{ diag: metaPolicy.diagnosticOnly }">
                    {{ metaPolicy.sampleReady === false ? '样本不足·仅作诊断' : metaPolicy.diagnosticOnly ? '本轮仅作诊断' : '可作平手裁决' }}
                  </span>
                  {{ metaPolicy.text }}
                </p>
              </section>

              <section v-if="chemistryAnalysis" class="chemistry-basis">
                <header class="synergy-head">
                  <h3><Sparkles :size="16" />阵容化学反应</h3>
                  <span>经济分配冲突与射程风筝压制 · 自动覆盖 133 英雄</span>
                </header>
                <div class="chemistry-grid">
                  <div class="chemistry-side blue">
                    <div class="chemistry-line">
                      <span class="meta-team">{{ snapshot.blueName }}</span>
                      <span class="chem-badge" :class="chemistryAnalysis.blue.economyStatus">
                        {{ ECONOMY_STATUS_LABEL[chemistryAnalysis.blue.economyStatus] || '均衡' }}
                      </span>
                    </div>
                    <div class="chem-stats">
                      <span>吃钱大核 <b>{{ chemistryAnalysis.blue.highGoldCount }}</b></span>
                      <span>蓝领/工具 <b>{{ chemistryAnalysis.blue.lowGoldCount }}</b></span>
                      <span>长手 <b>{{ chemistryAnalysis.blue.longRangeCount }}</b></span>
                      <span>近战 <b>{{ chemistryAnalysis.blue.meleeCount }}</b></span>
                    </div>
                    <p v-if="chemistryAnalysis.blue.economyNote" class="chem-note">{{ chemistryAnalysis.blue.economyNote }}</p>
                  </div>
                  <div class="chemistry-side red">
                    <div class="chemistry-line">
                      <span class="meta-team">{{ snapshot.redName }}</span>
                      <span class="chem-badge" :class="chemistryAnalysis.red.economyStatus">
                        {{ ECONOMY_STATUS_LABEL[chemistryAnalysis.red.economyStatus] || '均衡' }}
                      </span>
                    </div>
                    <div class="chem-stats">
                      <span>吃钱大核 <b>{{ chemistryAnalysis.red.highGoldCount }}</b></span>
                      <span>蓝领/工具 <b>{{ chemistryAnalysis.red.lowGoldCount }}</b></span>
                      <span>长手 <b>{{ chemistryAnalysis.red.longRangeCount }}</b></span>
                      <span>近战 <b>{{ chemistryAnalysis.red.meleeCount }}</b></span>
                    </div>
                    <p v-if="chemistryAnalysis.red.economyNote" class="chem-note">{{ chemistryAnalysis.red.economyNote }}</p>
                  </div>
                </div>
                <p v-if="chemistryAnalysis.kiteNote" class="chem-kite-note">
                  <b>{{ chemistryAnalysis.kiteWinner === 'blue' ? snapshot.blueName : snapshot.redName }}手长风筝：</b>
                  {{ chemistryAnalysis.kiteNote }}
                </p>
              </section>

              <section v-if="hasBpStrategy && bpStrategyAnalysis" class="chemistry-basis bp-strategy-basis">
                <header class="synergy-head">
                  <h3><Shield :size="16" />BP 博弈与英雄池消耗</h3>
                  <span>Ban 位针对效率与全局 BP 王牌消耗比</span>
                </header>
                <div class="chemistry-grid">
                  <div class="chemistry-side blue">
                    <div class="chemistry-line">
                      <span class="meta-team">{{ snapshot.blueName }}</span>
                      <span v-if="bpStrategyAnalysis.hasBans" class="chem-badge smooth">
                        Ban 有效率 {{ bpStrategyAnalysis.blue.bans.rate }}%
                      </span>
                    </div>
                    <div class="chem-stats">
                      <span v-if="bpStrategyAnalysis.hasBans">拆组合 <b>{{ bpStrategyAnalysis.blue.bans.brokeComboCount }}</b></span>
                      <span v-if="bpStrategyAnalysis.hasBans">保护禁 <b>{{ bpStrategyAnalysis.blue.bans.protectiveCount }}</b></span>
                      <span v-if="bpStrategyAnalysis.isGlobalSeries">本局王牌 <b>{{ bpStrategyAnalysis.blue.pool.scarceCount }}</b></span>
                      <span v-if="bpStrategyAnalysis.isGlobalSeries">系列赛累计 <b>{{ bpStrategyAnalysis.blue.pool.scarceSeries }}</b></span>
                    </div>
                    <div v-if="bpStrategyAnalysis.blue.bans.highlights.length" class="bp-ban-tags">
                      <span v-for="h in bpStrategyAnalysis.blue.bans.highlights" :key="h.heroId" class="bp-ban-chip">
                        禁{{ h.name }} · {{ h.tags[0] }}
                      </span>
                    </div>
                  </div>
                  <div class="chemistry-side red">
                    <div class="chemistry-line">
                      <span class="meta-team">{{ snapshot.redName }}</span>
                      <span v-if="bpStrategyAnalysis.hasBans" class="chem-badge smooth">
                        Ban 有效率 {{ bpStrategyAnalysis.red.bans.rate }}%
                      </span>
                    </div>
                    <div class="chem-stats">
                      <span v-if="bpStrategyAnalysis.hasBans">拆组合 <b>{{ bpStrategyAnalysis.red.bans.brokeComboCount }}</b></span>
                      <span v-if="bpStrategyAnalysis.hasBans">保护禁 <b>{{ bpStrategyAnalysis.red.bans.protectiveCount }}</b></span>
                      <span v-if="bpStrategyAnalysis.isGlobalSeries">本局王牌 <b>{{ bpStrategyAnalysis.red.pool.scarceCount }}</b></span>
                      <span v-if="bpStrategyAnalysis.isGlobalSeries">系列赛累计 <b>{{ bpStrategyAnalysis.red.pool.scarceSeries }}</b></span>
                    </div>
                    <div v-if="bpStrategyAnalysis.red.bans.highlights.length" class="bp-ban-tags">
                      <span v-for="h in bpStrategyAnalysis.red.bans.highlights" :key="h.heroId" class="bp-ban-chip">
                        禁{{ h.name }} · {{ h.tags[0] }}
                      </span>
                    </div>
                  </div>
                </div>
                <p v-if="bpStrategyAnalysis.banNote" class="chem-note">{{ bpStrategyAnalysis.banNote }}</p>
                <p v-if="bpStrategyAnalysis.poolNote" class="chem-kite-note">{{ bpStrategyAnalysis.poolNote }}</p>
                <div v-if="bpKeyTurns.length" class="bp-turns">
                  <div class="bp-turns-title">逐手关键转折点评</div>
                  <div v-for="(turn, idx) in bpKeyTurns" :key="`${turn.step}-${idx}`" class="bp-turn-item" :class="turn.verdict">
                    <span class="bp-turn-step" :class="turn.side">{{ turn.step }}</span>
                    <span class="bp-turn-tag" :class="turn.verdict">{{ turn.title }}</span>
                    <span class="bp-turn-detail">{{ turn.detail }}</span>
                  </div>
                </div>
              </section>

              <section v-if="synergySections.length" class="synergy-basis">
                <header class="synergy-head">
                  <h3><Layers :size="16" />组合协同与结构</h3>
                  <span>按英雄功能标签计算 · 不依赖模型判断</span>
                </header>
                <div class="synergy-rows">
                  <div v-for="team in synergySections" :key="team.side" class="synergy-row" :class="team.side">
                    <span class="synergy-side">{{ team.name }}</span>
                    <div class="synergy-main">
                      <div
                        v-for="combo in team.cards"
                        :key="`${combo.name}-${combo.heroes.join()}`"
                        class="combo-card"
                        :class="combo.tier"
                      >
                        <div class="combo-top">
                          <span class="combo-tier">{{ combo.tier === 'strong' ? '强协同' : '条件协同' }}</span>
                          <b>{{ combo.heroes.join(' + ') }}</b>
                          <span class="combo-name">{{ combo.name }}</span>
                          <span v-if="combo.source === 'derived'" class="combo-src">机制推导</span>
                        </div>
                        <p v-if="combo.note?.impact" class="combo-impact">{{ combo.note.impact }}</p>
                        <p v-else class="combo-impact">{{ combo.mechanism }}</p>
                        <p v-if="combo.note?.counter" class="combo-counter">对手应对：{{ combo.note.counter }}</p>
                      </div>

                      <div v-for="item in team.broken" :key="`${item.held}-${item.missing}`" class="combo-broken">
                        <span>被拆</span>
                        <p><b>{{ item.held }}</b> 的「{{ item.name }}」因 <b>{{ item.missing }}</b> 被禁用而无法成立</p>
                      </div>

                      <p v-if="!team.cards.length && !team.broken.length" class="combo-empty">未形成记录在案的成型搭配</p>

                      <div class="struct-metrics">
                        <span>前排 <b>{{ team.structure.front }}</b>/15</span>
                        <span>硬开团 <b>{{ team.structure.engageCount }}</b></span>
                        <span>保人 <b>{{ team.structure.peelCount }}</b></span>
                        <span>消耗 <b>{{ team.structure.pokeScore }}</b></span>
                        <span>控制 <b>{{ team.structure.controlScore }}</b></span>
                        <span>机动 <b>{{ team.structure.mobilityAvg }}</b></span>
                      </div>

                      <ul class="struct-findings">
                        <li v-for="finding in team.topFindings" :key="finding.title" :class="finding.level">
                          <b>{{ finding.title }}</b>
                          <em>{{ finding.detail }}</em>
                        </li>
                      </ul>
                    </div>
                  </div>
                </div>
                <ul v-if="crossNotes.length" class="synergy-cross">
                  <li v-for="note in crossNotes" :key="note">{{ note }}</li>
                </ul>
              </section>

              <section v-if="statsBasis" class="stats-basis">
                <header class="stats-head">
                  <h3><Database :size="16" />分析依据</h3>
                  <span>{{ statsBasis.seasonName }} · {{ statsBasis.seasonRange }} · 数据截至 {{ statsBasis.fetchedAt }}</span>
                </header>
                <div class="stats-rows">
                  <div v-for="team in basisSections" :key="team.side" class="stats-row" :class="team.side">
                    <span class="stats-side">{{ team.name }}</span>
                    <div class="stats-chips">
                      <div
                        v-for="hero in team.data.picks"
                        :key="hero.heroId"
                        class="stat-chip"
                        :class="{ thin: hero.games > 0 && hero.games < 15 }"
                        :title="hero.lane ? `${hero.job} · ${hero.lane}` : hero.job"
                      >
                        <b>{{ hero.name }}</b>
                        <span v-if="hero.games" :class="rateClass(hero.winRate)">{{ hero.games }} 场 · {{ hero.winRate }}%</span>
                        <span v-else class="stat-none">未登场</span>
                      </div>
                    </div>
                  </div>
                </div>
                <p class="stats-note">
                  数据来自 {{ statsBasis.source }}，为职业赛事样本；虚线框表示出场不足 15 场。胜率同时受队伍实力影响，不等同于英雄强度。
                </p>
              </section>
            </div>

            <!-- AI 选人历史放在依据 Tab 内，有复盘时免滚动直接看 -->
            <details v-if="aiHistoryGames.length" class="ai-history-fold" open>
              <summary class="layer-head">
                <span class="layer-index"><Bot :size="16" /></span>
                <div class="layer-title">
                  <h3>AI 选人历史</h3>
                  <span>逐手候选与理由 · 刷新页面后仍保留</span>
                </div>
                <span class="fold-hint"><ChevronDown :size="18" /></span>
              </summary>
              <div class="ai-history-body">
                <section v-for="game in aiHistoryGames" :key="game.gameNumber" class="ai-history-game">
                  <header><b>第 {{ game.gameNumber }} 局</b><span>{{ game.turns.length }} 手</span></header>
                  <details v-for="turn in game.turns" :key="`${turn.gameNumber}-${turn.step}`" class="ai-history-turn">
                    <summary>
                      <span class="ai-history-step" :class="turn.type">{{ turn.type === 'ban' ? '禁' : '选' }}{{ turn.ordinal }}</span>
                      <img v-if="heroMap.get(turn.heroId)" :src="heroMap.get(turn.heroId)!.avatar" :alt="turn.heroName">
                      <b>{{ turn.heroName }}</b>
                      <span class="ai-history-reason">{{ turn.reason }}</span>
                      <span class="ai-history-engine">{{ turn.engine === 'deepseek' ? '模型' : turn.engine === 'fallback' ? '兜底' : '规则' }}</span>
                      <span class="ai-history-cands">{{ turn.shortlist.length }} 候选</span>
                    </summary>
                    <div v-if="turn.shortlist.length" class="ai-history-candidates">
                      <div class="ai-history-caption">
                        共 {{ turn.shortlist.length }} 个候选
                        <template v-if="chosenRank(turn)">
                          · AI 选中第 {{ chosenRank(turn) }}<template v-if="scoreGap(turn) < 0">，比规则首选低 {{ -scoreGap(turn) }}</template><template v-else-if="scoreGap(turn) > 0">，比规则首选高 {{ scoreGap(turn) }}</template>
                        </template>
                      </div>
                      <div
                        v-for="(cand, index) in turn.shortlist"
                        :key="cand.heroId"
                        class="ai-history-cand"
                        :class="{ chosen: cand.heroId === turn.heroId }"
                      >
                        <span class="ai-history-rank">{{ index + 1 }}</span>
                        <img :src="heroMap.get(cand.heroId)?.avatar" :alt="cand.name" loading="lazy">
                        <b>{{ cand.name }}</b>
                        <span class="ai-history-lane">{{ cand.lane }}</span>
                        <span class="ai-history-score">{{ cand.score }}</span>
                        <div class="ai-history-cand-body">
                          <span v-if="planText(cand)" class="ai-history-plan" :title="planText(cand)">{{ planText(cand) }}</span>
                          <span v-if="cand.reasons.length" class="ai-history-reasons" :title="cand.reasons.join('；')">{{ cand.reasons.join('；') }}</span>
                        </div>
                      </div>
                    </div>
                    <p v-else class="ai-history-empty">这一手没有候选依据（规则兜底或超时落子）</p>
                  </details>
                </section>
              </div>
            </details>
          </section>

          <div class="review-footer">
            <span>以上复盘由本地七维算法引擎即时计算，仅供阵容讨论参考。</span>
          </div>
        </template>

        <!-- 未配密钥时，依然在引导页下方保留 AI 选人历史查看入口 -->
        <details v-if="!review && aiHistoryGames.length" class="ai-history-fold">
          <summary class="layer-head">
            <span class="layer-index"><Bot :size="16" /></span>
            <div class="layer-title">
              <h3>AI 选人历史</h3>
              <span>逐手候选与理由 · 刷新页面后仍保留</span>
            </div>
            <span class="fold-hint"><ChevronDown :size="18" /></span>
          </summary>
          <div class="ai-history-body">
            <section v-for="game in aiHistoryGames" :key="game.gameNumber" class="ai-history-game">
              <header><b>第 {{ game.gameNumber }} 局</b><span>{{ game.turns.length }} 手</span></header>
              <details v-for="turn in game.turns" :key="`${turn.gameNumber}-${turn.step}`" class="ai-history-turn">
                <summary>
                  <span class="ai-history-step" :class="turn.type">{{ turn.type === 'ban' ? '禁' : '选' }}{{ turn.ordinal }}</span>
                  <img v-if="heroMap.get(turn.heroId)" :src="heroMap.get(turn.heroId)!.avatar" :alt="turn.heroName">
                  <b>{{ turn.heroName }}</b>
                  <span class="ai-history-reason">{{ turn.reason }}</span>
                  <span class="ai-history-engine">{{ turn.engine === 'deepseek' ? '模型' : turn.engine === 'fallback' ? '兜底' : '规则' }}</span>
                  <span class="ai-history-cands">{{ turn.shortlist.length }} 候选</span>
                </summary>
                <div v-if="turn.shortlist.length" class="ai-history-candidates">
                  <div class="ai-history-caption">
                    共 {{ turn.shortlist.length }} 个候选
                    <template v-if="chosenRank(turn)">
                      · AI 选中第 {{ chosenRank(turn) }}<template v-if="scoreGap(turn) < 0">，比规则首选低 {{ -scoreGap(turn) }}</template><template v-else-if="scoreGap(turn) > 0">，比规则首选高 {{ scoreGap(turn) }}</template>
                    </template>
                  </div>
                  <div
                    v-for="(cand, index) in turn.shortlist"
                    :key="cand.heroId"
                    class="ai-history-cand"
                    :class="{ chosen: cand.heroId === turn.heroId }"
                  >
                    <span class="ai-history-rank">{{ index + 1 }}</span>
                    <img :src="heroMap.get(cand.heroId)?.avatar" :alt="cand.name" loading="lazy">
                    <b>{{ cand.name }}</b>
                    <span class="ai-history-lane">{{ cand.lane }}</span>
                    <span class="ai-history-score">{{ cand.score }}</span>
                    <div class="ai-history-cand-body">
                      <span v-if="planText(cand)" class="ai-history-plan" :title="planText(cand)">{{ planText(cand) }}</span>
                      <span v-if="cand.reasons.length" class="ai-history-reasons" :title="cand.reasons.join('；')">{{ cand.reasons.join('；') }}</span>
                    </div>
                  </div>
                </div>
                <p v-else class="ai-history-empty">这一手没有候选依据（规则兜底或超时落子）</p>
              </details>
            </section>
          </div>
        </details>
      </div>
    </section>
  </div>
</template>

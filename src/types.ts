export type Side = 'blue' | 'red'
export type DraftMode = 'single' | 'global'
export type MatchFormat = 1 | 3 | 5 | 7
export type RuleSet = 'kpl2026' | 'classic'
export type ActionType = 'ban' | 'pick'
export type Opponent = 'human' | 'ai' | 'ai-vs-ai'

export interface Hero {
  id: number
  name: string
  title: string
  avatar: string
  classId: number
  laneIds: number[]
  pickGroup: string
}

export interface DraftStep {
  side: Side
  type: ActionType
}

export interface DraftAction extends DraftStep {
  heroId: number
}

export interface Game {
  number: number
  isPeak: boolean
  actions: DraftAction[]
  completedAt?: string
}

export interface SeriesSettings {
  mode: DraftMode
  format: MatchFormat
  ruleset: RuleSet
  /** human: 双方都由人操作；ai: 由模型接管 humanSide 的对面一方；ai-vs-ai: 双教练自动博弈观战 */
  opponent: Opponent
  /** 人机对战时玩家执掌的一方 */
  humanSide: Side
  /** 蓝方教练 ID（默认 builtin） */
  blueCoachId?: string
  /** 红方教练 ID（默认 builtin） */
  redCoachId?: string
}

export interface SeriesSnapshot {
  settings: SeriesSettings
  blueName: string
  redName: string
  previousGames: Game[]
  currentGame: Game
  /** heroId -> laneId，复盘按这份排布计算逐路对位 */
  lineups?: { blue: Record<number, number>; red: Record<number, number> }
}

export interface ReviewVerdict {
  favoredSide: Side | 'even'
  blueWinRate: number
  redWinRate: number
  confidence: string
  summary: string
}

export interface TeamReview {
  strengths: string[]
  weaknesses: string[]
  gameplan: string[]
  keyTiming: string
}

export interface MatchupReview {
  title: string
  analysis: string
  /** 该条结论引用的实时事实编号，服务端已校验存在 */
  factKeys?: string[]
  /** 没有任何有效事实引用时置 true，前端应标注为推断 */
  unverified?: boolean
  droppedKeys?: number
}

export interface SynergyNote {
  side: Side
  combo: string
  name: string
  tier: 'strong' | 'conditional'
  impact: string
  counter: string
}

export interface DraftReview {
  verdict: ReviewVerdict
  blue: TeamReview
  red: TeamReview
  synergyNotes: SynergyNote[]
  matchups: MatchupReview[]
  keyFactors: string[]
  /** 硬约束被模型违反时按程序事实自动纠正的记录 */
  repairs?: string[]
  /** 纠正后仍与程序结论有出入的软标记 */
  consistency?: { ok: boolean; issues: string[] }
}

export interface ComboHit {
  name: string
  tier: 'strong' | 'conditional'
  heroes: string[]
  mechanism: string
  need: string
  /** explicit: 人工收录的经典搭配；derived: 按英雄功能标签运行时推导 */
  source?: 'explicit' | 'derived'
  kind?: string
  strength?: number
}

export interface BrokenCombo {
  name: string
  tier: string
  held: string
  missing: string
  mechanism: string
}

export interface TeamStructure {
  sample: number
  unknown: string[]
  front: number
  engageScore: number
  engageCount: number
  hardEngage: string[]
  fragileCarry: string[]
  protectors: string[]
  peelCount: number
  /** peel>=3 的强保护人数，单抓路径据此区分「单人保」与「保得住」 */
  strongPeelCount: number
  peelScore: number
  pokeScore: number
  pokeCount: number
  burstCount: number
  sustainScore: number
  mobilityAvg: number
  controlScore: number
  damageMix: { phys: number; magic: number; true: number; mixed: number }
  phaseCount: { early: number; mid: number; late: number }
  /** 以下七项来自 macro 标注，缺失时为 null（不能拿 0 当真实值） */
  waveclear?: number | null
  siege?: number | null
  lanePressure?: number | null
  controlResist?: number | null
  splitters?: string[]
  splitCount?: number
}

export type PathStatus = 'open' | 'contested' | 'blocked' | 'unknown'

export interface WinPath {
  key: 'teamfight' | 'siege' | 'pick'
  label: string
  status: PathStatus
  statusLabel: string
  detail: string
}

export interface WinPathSummary {
  /** 三条路：可执行 2 分、受制 1 分、被封死 0 分 */
  score: number
  paths: WinPath[]
  open: number
  contested: number
  blocked: number
  usable: number
}

export interface CompositionCheck {
  key: string
  label: string
  ok: boolean
  detail: string
}

export interface CompositionJudge {
  passed: number
  total: number
  tier: 'S' | 'A' | 'B' | 'C'
  tierLabel: string
  checks: CompositionCheck[]
  missing: string[]
  paths?: WinPathSummary | null
}

export interface CompositionCompare {
  blue: CompositionJudge
  red: CompositionJudge
  gap: number
  paths?: { blue: WinPathSummary; red: WinPathSummary; gap: number; side: Side | null; text: string } | null
  hint: { active: boolean; side: Side | null; text: string }
}

export interface MetaHeroScore {
  id: number
  name: string
  score: number | null
  tier: string
  games: number
  winRate: number | null
  kplScore?: number | null
  communityTier?: string | null
  communityTag?: string
  note: string
}

export interface MetaTeam {
  avg: number | null
  knownCount: number
  noSample: string[]
  members: MetaHeroScore[]
}
export interface MetaCompare {
  blue: MetaTeam
  red: MetaTeam
  diff: number | null
  leader: Side | 'even' | null
  evenNoSample: boolean
  /** 双方有效样本是否都达到 minSample；不足时版本层只作诊断，不参与裁决 */
  sampleReady: boolean
  minSample: number
  fused?: boolean
  tierSource?: string
  policy?: { diagnosticOnly: boolean; closureGap: number; sampleReady: boolean; text: string }
}

export interface StructureFinding {
  level: 'strong' | 'weak'
  title: string
  detail: string
}

export interface TeamSynergy {
  combos: ComboHit[]
  broken: BrokenCombo[]
  structure: TeamStructure
  findings: StructureFinding[]
}

export interface AxisScore {
  blue: number
  red: number
  diff: number
  blueRaw: number
  redRaw: number
  blueDrivers: string[]
  redDrivers: string[]
}

export interface LaneMatchup {
  lane: string
  blue: { name: string; score: number; reasons: string[]; natural?: boolean } | null
  red: { name: string; score: number; reasons: string[]; natural?: boolean } | null
  edge: number
  leader: Side | 'even'
  vacant: boolean
  driver: string[]
}

export interface RadarAxis {
  key: string
  blueRaw: number
  redRaw: number
  bluePct: number
  redPct: number
}

export interface RadarBasis {
  corpusSize: number
  axes: RadarAxis[]
}

export interface CounterHit {
  byId: number
  by: string
  againstIds: number[]
  against: string[]
  tier: 'hard' | 'soft'
  tag: string
  reason: string
  weight: number
}

export interface CounterAnalysis {
  blueHits: CounterHit[]
  redHits: CounterHit[]
  blueScore: number
  redScore: number
  diff: number
}

export interface PhasePoint {
  key: 'early' | 'mid' | 'late'
  label: string
  blue: number
  red: number
}

export interface ChemistryMember {
  id: number
  name: string
  goldNeed: number
  reach: number
}

export interface ChemistrySide {
  members: ChemistryMember[]
  highGoldCount: number
  lowGoldCount: number
  longRangeCount: number
  meleeCount: number
  economyScore: number
  economyStatus: 'conflict' | 'tight' | 'balanced' | 'smooth'
  economyNote: string
}

export interface ChemistryAnalysis {
  blue: ChemistrySide
  red: ChemistrySide
  economyDiff: number
  kiteEdge: number
  kiteWinner: Side | null
  kiteNote: string
  totalDiff: number
}

export interface BpBanHighlight {
  heroId: number
  name: string
  tags: string[]
}

export interface BpSideStrategy {
  bans: {
    total: number
    effectiveCount: number
    rate: number
    brokeComboCount: number
    protectiveCount: number
    highMetaCount: number
    highlights: BpBanHighlight[]
  }
  pool: {
    scarceNow: string[]
    scarceCount: number
    scarceSeries: number
    totalCost: number
  }
}

export interface BpKeyTurn {
  step: string
  side: 'blue' | 'red'
  heroName: string
  verdict: 'good' | 'bad' | 'turning'
  title: string
  detail: string
}

export interface BpStrategyAnalysis {
  hasBans: boolean
  isGlobalSeries: boolean
  blue: BpSideStrategy
  red: BpSideStrategy
  banNote: string
  poolNote: string
  keyTurns?: BpKeyTurn[]
}

export interface SynergyBasis {
  blue: TeamSynergy
  red: TeamSynergy
  crossNotes: string[]
  axes?: Record<'lane' | 'skirmish' | 'rotate' | 'teamfight' | 'siege', AxisScore> | null
  lanes?: LaneMatchup[] | null
  axisNotes?: string[]
  meta?: MetaCompare | null
  closure?: CompositionCompare | null
  radar?: RadarBasis | null
  counters?: CounterAnalysis | null
  chemistry?: ChemistryAnalysis | null
  bpStrategy?: BpStrategyAnalysis | null
  phaseCurve?: PhasePoint[] | null
  phaseNotes?: string[]
}

export interface HeroStatLine {
  heroId: number
  name: string
  job: string
  lane: string
  games: number
  winRate: number | null
}

export interface StatsBasis {
  season: string
  seasonName: string
  seasonRange: string
  source: string
  sourceUrl: string
  fetchedAt: string
  blue: { picks: HeroStatLine[]; bans: HeroStatLine[] }
  red: { picks: HeroStatLine[]; bans: HeroStatLine[] }
}

export interface DraftStyleInfo {
  key: string
  label: string
  summary: string
}

/** AI 一手的决策存档：刷新后仍能在复盘里逐手展开当时为什么这么选 */
export interface AiTurnRecord {
  gameNumber: number
  /** 落子前的操作数，用来还原这是本局第几手 */
  step: number
  side: Side
  type: ActionType
  heroId: number
  heroName: string
  reason: string
  engine: string
  style: DraftStyleInfo | null
  shortlist: AiDraftCandidate[]
}

/** AI 一手的候选之一，服务端已按规则引擎名次排序：第 1 个是规则首选 */
export interface AiDraftCandidate {
  heroId: number
  name: string
  lane: string
  score: number
  reasons: string[]
  /** 选人时：这一手能凑成的五人阵容 */
  lineup: string[] | null
  /** 禁人时：禁掉之后对手最佳整队评分的下降值 */
  banImpact: number | null
  /** 禁人时：对手本来能凑成的五人阵容 */
  banTarget: string[] | null
}

/** 系列赛排期：最强体系留在第几局（BO1 不排期时为空） */
export interface SeriesPlanInfo {
  gameNumber: number
  lastGame: number
  strongestLabel: string
}

export interface AiDraftResult {
  heroId: number
  heroName: string
  reason: string
  engine: 'deepseek' | 'rules'
  style: DraftStyleInfo | null
  seriesPlan?: SeriesPlanInfo | null
  shortlist?: AiDraftCandidate[]
  error?: string
}

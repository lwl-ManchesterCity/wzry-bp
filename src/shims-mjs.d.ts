declare module '*.mjs' {
  const anyExport: Record<string, any>
  export const createSynergyEngine: (...args: any[]) => any
  export const createMatchupModel: (...args: any[]) => any
  export const createDraftAdvisor: (...args: any[]) => any
  export const createMetaModel: (...args: any[]) => any
  export const createCounterEngine: (...args: any[]) => any
  export const createChemistryEngine: (...args: any[]) => any
  export const createLocalReviewEngine: (...args: any[]) => any
  export const normalizeCoachDecision: (raw: any, availableSet: Set<number>, heroMap: Map<number, any>) => any
  export const createCoachRegistry: (context: any) => {
    list: () => { id: string; name: string; tagline: string }[]
    get: (id?: string) => {
      id: string
      name: string
      tagline: string
      decide: (state: any) => any
    }
  }
  export default anyExport
}

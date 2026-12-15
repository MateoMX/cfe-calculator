import type {
  DacMonthRates,
  DomesticTariffRates,
  RatePriceKey,
  RatesFileV1,
  RateTariffCode,
} from '../../src/data/rates/schema.ts'

export type SyncResult = 'changed' | 'no_changes' | 'unable_to_check'

/**
 * error: blocks the sync (exit 1, nothing written).
 * warning: reported in the summary for a human, never auto-applied.
 * info: context only.
 */
export type FindingSeverity = 'error' | 'warning' | 'info'

export interface Finding {
  severity: FindingSeverity
  code: string
  summary: string
  year?: number
  sourceUrl?: string
}

export interface PageFetchResult {
  url: string
  ok: boolean
  status?: number
  error?: string
  html?: string
}

export interface OficioLink {
  title: string
  href: string
  id?: string
  year?: number
}

export interface DacLimitRow {
  tariffCode: string
  limitKwhMonth: number
}

export interface ParsedAgreementsPage {
  years: number[]
  yearSelectName: string | null
  oficios: OficioLink[]
}

export interface ParsedDacPage {
  years: number[]
  yearSelectName: string | null
  monthSelectName: string | null
  publishedMonths: number[]
  dacLimits: DacLimitRow[]
}

/** Block allowances (kWh) as printed by CFE ("primeros N" / "siguientes N"). */
export type BlockAllowances = Partial<Record<Exclude<RatePriceKey, 'excedente'>, number>>

/** Allowances seen for one tariff and season, with the month they were read from. */
export interface AllowanceObservation {
  season: 'verano' | 'fuera'
  month: number
  allowances: BlockAllowances
}

export interface ScrapedYear {
  year: number
  /** Only months with non-empty tables. */
  dac: DacMonthRates[]
  domestic: Partial<Record<RateTariffCode, DomesticTariffRates>>
  allowances: Partial<Record<RateTariffCode, AllowanceObservation[]>>
}

export interface ScrapeResult {
  /** Years offered by the portal's year select (DAC page). */
  portalYears: number[]
  years: ScrapedYear[]
  /** DAC high-consumption limits read from the DAC page, kWh/month. */
  dacLimits: DacLimitRow[]
  /** Agreements (oficios) list, null when the page could not be read. */
  agreements: ParsedAgreementsPage | null
  /** Non-fatal scrape findings (warnings/info) and fatal ones (errors). */
  findings: Finding[]
  requestCount: number
}

/** What the app hard-codes and the scrape is checked against (never edited). */
export interface AppStructure {
  blocks: Record<RateTariffCode, Record<'verano' | 'fuera', Array<{ key: string; allowanceKwh: number }>>>
  dacLimits: Record<string, number>
}

export interface ValueChange {
  year: number
  path: string
  from: number | null
  to: number | null
}

export interface SyncReport {
  result: SyncResult
  changed: boolean
  checkedAt: string
  outDir: string
  dryRun: boolean
  years: Array<{
    year: number
    status: 'new' | 'changed' | 'unchanged' | 'skipped'
    file?: string
    asOf?: string
    dacMonths: number[]
    newDacMonths: number[]
    preservedDacMonths: number[]
  }>
  changes: ValueChange[]
  filesWritten: string[]
  findings: Finding[]
}

export type { RatesFileV1 }

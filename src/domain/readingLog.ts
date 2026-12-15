import { calendarDaysBetween } from './dates'
import type { BillingCycle, CalculatorInput, FullEstimate } from './types'

/** One meter reading taken inside a billing period. */
export interface ReadingEntry {
  /** ISO date (YYYY-MM-DD) of the reading. */
  date: string
  /** Cumulative meter reading (kWh). */
  reading: number
}

/** Readings recorded within one billing period, identified by its previous cutoff. */
export interface ReadingLog {
  periodKey: string
  previousCutoffDate: string
  previousReading: number
  billingCycle: BillingCycle
  /** Sorted by date, ascending; one entry per date. */
  entries: ReadingEntry[]
}

export type PeriodKeyInput = Pick<
  CalculatorInput,
  'previousCutoffDate' | 'previousReading' | 'billingCycle'
>

export function periodKeyFor(input: PeriodKeyInput): string {
  return `${input.previousCutoffDate}|${input.previousReading}|${input.billingCycle}`
}

export function createReadingLog(input: PeriodKeyInput): ReadingLog {
  return {
    periodKey: periodKeyFor(input),
    previousCutoffDate: input.previousCutoffDate,
    previousReading: input.previousReading,
    billingCycle: input.billingCycle,
    entries: [],
  }
}

/**
 * Insert or replace the reading for `entry.date`, keeping entries sorted by date.
 * Returns the log unchanged (same object) when the reading would make the meter
 * run backwards: below the period's previous reading or an earlier entry, or
 * above a later entry.
 */
export function upsertReading(log: ReadingLog, entry: ReadingEntry): ReadingLog {
  if (!Number.isFinite(entry.reading) || entry.reading < log.previousReading) return log

  const others = log.entries.filter((item) => item.date !== entry.date)
  for (const other of others) {
    if (other.date < entry.date && other.reading > entry.reading) return log
    if (other.date > entry.date && other.reading < entry.reading) return log
  }

  const existing = log.entries.find((item) => item.date === entry.date)
  if (existing && existing.reading === entry.reading) return log

  const entries = [...others, { date: entry.date, reading: entry.reading }].sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 : 0,
  )
  return { ...log, entries }
}

export function removeReading(log: ReadingLog, date: string): ReadingLog {
  if (!log.entries.some((item) => item.date === date)) return log
  return { ...log, entries: log.entries.filter((item) => item.date !== date) }
}

/** Why a manually entered or edited reading cannot be saved. */
export type ReadingEditError =
  | 'invalidDate'
  | 'dateOutOfRange'
  | 'duplicateDate'
  | 'invalidReading'
  | 'belowPrevious'
  | 'outOfOrder'

export interface ReadingEditOptions {
  /** Date of the entry being edited (it may move to a new date); omit when adding. */
  replacingDate?: string
  /** Latest date a reading may have (inclusive), normally the estimate's reading date. */
  maxDate: string
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/**
 * Check a reading the user typed into the progress table. Dates must fall after
 * the period's cutoff and no later than `maxDate`, and the meter may never run
 * backwards relative to the cutoff reading or the other entries.
 */
export function checkReadingEdit(
  log: ReadingLog,
  entry: ReadingEntry,
  options: ReadingEditOptions,
): ReadingEditError | null {
  if (!ISO_DATE.test(entry.date)) return 'invalidDate'
  if (entry.date <= log.previousCutoffDate || entry.date > options.maxDate) return 'dateOutOfRange'
  const others = log.entries.filter((item) => item.date !== options.replacingDate)
  if (others.some((item) => item.date === entry.date)) return 'duplicateDate'
  if (!Number.isFinite(entry.reading) || entry.reading < 0) return 'invalidReading'
  if (entry.reading < log.previousReading) return 'belowPrevious'
  for (const other of others) {
    if (other.date < entry.date && other.reading > entry.reading) return 'outOfOrder'
    if (other.date > entry.date && other.reading < entry.reading) return 'outOfOrder'
  }
  return null
}

/**
 * Replace the entry at `oldDate` with `entry` (possibly on a different date).
 * Returns the log unchanged when the result would make the meter run backwards.
 */
export function replaceReading(log: ReadingLog, oldDate: string, entry: ReadingEntry): ReadingLog {
  const existing = log.entries.find((item) => item.date === oldDate)
  if (existing && existing.date === entry.date && existing.reading === entry.reading) return log
  const base = removeReading(log, oldDate)
  const next = upsertReading(base, entry)
  return next === base ? log : next
}

export interface PeriodProgressPoint {
  date: string
  /** Days since the previous cutoff (0 for the cutoff itself). */
  dayIndex: number
  reading: number
  /** kWh consumed since the previous cutoff. */
  cumulativeKwh: number
  /** kWh since the previous point (0 for the cutoff point). */
  intervalKwh: number
  /** Days since the previous point (0 for the cutoff point). */
  intervalDays: number
  /** kWh/day over the interval; null for the cutoff point. */
  intervalDailyKwh: number | null
}

export type PeriodTrend = 'rising' | 'falling' | 'steady'

export interface PeriodThreshold {
  /** block: a tariff block ceiling; subsidized: combined mixto ceiling; dac: DAC limit reference. */
  kind: 'block' | 'subsidized' | 'dac'
  key: string
  /** Localized block label from the estimate; empty for subsidized/dac (the UI labels those). */
  label: string
  /** Cumulative kWh for the whole period. */
  kwh: number
}

export interface ProjectedBand {
  /** within: projection lands inside `label`; above: projection exceeds the last block (`label`). */
  kind: 'within' | 'above'
  label: string
  thresholdKind: PeriodThreshold['kind']
}

export interface PeriodProgress {
  points: PeriodProgressPoint[]
  billingDays: number
  /** Day index of the latest reading used (0 when no readings). */
  elapsedDays: number
  /** kWh/day from the cutoff to the latest reading (0 when no readings). */
  overallDailyKwh: number
  /** kWh/day over the latest interval (null when no readings). */
  latestIntervalDailyKwh: number | null
  /** Day-weighted kWh/day across all intervals before the latest one (null with < 2 intervals). */
  earlierDailyKwh: number | null
  trend: PeriodTrend | null
  /** Relative change of the latest interval vs earlierDailyKwh (e.g. 0.18 for +18%). */
  trendChange: number | null
  /** Period total at the overall pace (kWh). */
  projectedKwh: number
  /** Latest cumulative plus the remaining days at the latest interval's pace (null when no readings). */
  projectedKwhAtRecentPace: number | null
  /** Sorted ascending by kwh. */
  thresholds: PeriodThreshold[]
  /** Where projectedKwh lands among the block thresholds (null for DAC or no readings). */
  projectedBand: ProjectedBand | null
}

/** Relative difference within which the recent pace counts as steady. */
export const STEADY_TOLERANCE = 0.1

function round(value: number, digits = 2): number {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

/**
 * Period-level cumulative block ceilings.
 *
 * Single-season profiles carry official monthly allowances, so we scale them by the
 * billing cycle (×1 mensual, ×2 bimestral) — the same factor `estimateDomesticBill`
 * applies to the blocks (`monthFactor`), not billingDays/30.
 *
 * Mixto profiles are already period totals per season (prorated by season days), so
 * the period ceiling for each band is the sum across the two seasons. When both
 * seasons share the same band keys we emit one line per band; otherwise we emit only
 * the combined subsidized ceiling.
 *
 * The DAC reference is the monthly DAC limit scaled by the same cycle factor.
 */
export function periodThresholds(estimate: FullEstimate): PeriodThreshold[] {
  const { dailyAllowance, input } = estimate
  const cycleFactor = input.billingCycle === 'mensual' ? 1 : 2
  const thresholds: PeriodThreshold[] = []

  if (dailyAllowance.mode !== 'dac' && dailyAllowance.profiles.length > 0) {
    if (dailyAllowance.mode === 'mixto') {
      const [first, ...rest] = dailyAllowance.profiles
      const keysMatch = rest.every(
        (profile) =>
          profile.bands.length === first!.bands.length &&
          profile.bands.every((band, index) => band.key === first!.bands[index]!.key),
      )
      if (keysMatch) {
        first!.bands.forEach((band, index) => {
          const kwh = dailyAllowance.profiles.reduce(
            (sum, profile) => sum + profile.bands[index]!.cumulativeMonthlyKwh,
            0,
          )
          if (kwh > 0) thresholds.push({ kind: 'block', key: band.key, label: band.label, kwh: round(kwh) })
        })
      } else {
        const kwh = dailyAllowance.profiles.reduce(
          (sum, profile) => sum + profile.subsidizedCeilingMonthlyKwh,
          0,
        )
        if (kwh > 0) thresholds.push({ kind: 'subsidized', key: 'subsidized', label: '', kwh: round(kwh) })
      }
    } else {
      const profile = dailyAllowance.profiles[0]!
      for (const band of profile.bands) {
        thresholds.push({
          kind: 'block',
          key: band.key,
          label: band.label,
          kwh: round(band.cumulativeMonthlyKwh * cycleFactor),
        })
      }
    }
  }

  if (dailyAllowance.dacLimitKwhMonth != null) {
    thresholds.push({
      kind: 'dac',
      key: 'dac',
      label: '',
      kwh: round(dailyAllowance.dacLimitKwhMonth * cycleFactor),
    })
  }

  return thresholds.sort((a, b) => a.kwh - b.kwh)
}

function classifyTrend(latest: number, earlier: number): PeriodTrend {
  if (earlier <= 0) return latest > 0 ? 'rising' : 'steady'
  const change = (latest - earlier) / earlier
  if (change > STEADY_TOLERANCE) return 'rising'
  if (change < -STEADY_TOLERANCE) return 'falling'
  return 'steady'
}

export function buildPeriodProgress(estimate: FullEstimate, log: ReadingLog): PeriodProgress {
  const { input, projection } = estimate
  const billingDays = projection.billingDays
  const cutoffDate = input.previousCutoffDate
  const baseReading = log.previousReading

  const usable = log.entries.filter(
    (entry) => entry.date > cutoffDate && entry.date <= input.currentReadingDate,
  )

  const points: PeriodProgressPoint[] = [
    {
      date: cutoffDate,
      dayIndex: 0,
      reading: baseReading,
      cumulativeKwh: 0,
      intervalKwh: 0,
      intervalDays: 0,
      intervalDailyKwh: null,
    },
  ]

  for (const entry of usable) {
    const previous = points[points.length - 1]!
    const dayIndex = calendarDaysBetween(cutoffDate, entry.date)
    const intervalDays = dayIndex - previous.dayIndex
    const intervalKwh = entry.reading - previous.reading
    points.push({
      date: entry.date,
      dayIndex,
      reading: entry.reading,
      cumulativeKwh: round(entry.reading - baseReading),
      intervalKwh: round(intervalKwh),
      intervalDays,
      intervalDailyKwh: intervalDays > 0 ? round(intervalKwh / intervalDays) : null,
    })
  }

  const last = points[points.length - 1]!
  const intervals = points.slice(1)
  const elapsedDays = last.dayIndex
  const overallDailyKwh = elapsedDays > 0 ? last.cumulativeKwh / elapsedDays : 0
  const latest = intervals[intervals.length - 1]
  const latestIntervalDailyKwh = latest?.intervalDailyKwh ?? null

  let earlierDailyKwh: number | null = null
  let trend: PeriodTrend | null = null
  let trendChange: number | null = null
  if (intervals.length >= 2 && latestIntervalDailyKwh != null) {
    const earlier = intervals.slice(0, -1)
    const earlierDays = earlier.reduce((sum, point) => sum + point.intervalDays, 0)
    const earlierKwh = earlier.reduce((sum, point) => sum + point.intervalKwh, 0)
    if (earlierDays > 0) {
      earlierDailyKwh = earlierKwh / earlierDays
      trend = classifyTrend(latestIntervalDailyKwh, earlierDailyKwh)
      trendChange =
        earlierDailyKwh > 0 ? (latestIntervalDailyKwh - earlierDailyKwh) / earlierDailyKwh : null
    }
  }

  const projectedKwh = Math.round(overallDailyKwh * billingDays)
  const remainingDays = Math.max(0, billingDays - elapsedDays)
  const projectedKwhAtRecentPace =
    latestIntervalDailyKwh != null
      ? Math.round(last.cumulativeKwh + latestIntervalDailyKwh * remainingDays)
      : null

  const thresholds = periodThresholds(estimate)
  const blockThresholds = thresholds.filter((item) => item.kind !== 'dac')
  let projectedBand: ProjectedBand | null = null
  if (intervals.length > 0 && blockThresholds.length > 0) {
    const within = blockThresholds.find((item) => projectedKwh <= item.kwh)
    const target = within ?? blockThresholds[blockThresholds.length - 1]!
    projectedBand = {
      kind: within ? 'within' : 'above',
      label: target.label,
      thresholdKind: target.kind,
    }
  }

  return {
    points,
    billingDays,
    elapsedDays,
    overallDailyKwh: round(overallDailyKwh),
    latestIntervalDailyKwh,
    earlierDailyKwh: earlierDailyKwh == null ? null : round(earlierDailyKwh),
    trend,
    trendChange,
    projectedKwh,
    projectedKwhAtRecentPace,
    thresholds,
    projectedBand,
  }
}

/** Keep at most `max` logs, dropping the oldest by previous cutoff date. */
export function pruneReadingLogs(
  logs: Record<string, ReadingLog>,
  max: number,
): Record<string, ReadingLog> {
  const sorted = Object.values(logs).sort((a, b) =>
    a.previousCutoffDate < b.previousCutoffDate ? 1 : a.previousCutoffDate > b.previousCutoffDate ? -1 : 0,
  )
  if (sorted.length <= max) return logs
  return Object.fromEntries(sorted.slice(0, max).map((log) => [log.periodKey, log]))
}

/** Validate a value parsed from storage. */
export function isReadingLog(value: unknown): value is ReadingLog {
  if (!value || typeof value !== 'object') return false
  const log = value as Record<string, unknown>
  return (
    typeof log.periodKey === 'string' &&
    typeof log.previousCutoffDate === 'string' &&
    typeof log.previousReading === 'number' &&
    (log.billingCycle === 'mensual' || log.billingCycle === 'bimestral') &&
    Array.isArray(log.entries) &&
    log.entries.every(
      (entry) =>
        !!entry &&
        typeof (entry as ReadingEntry).date === 'string' &&
        typeof (entry as ReadingEntry).reading === 'number',
    )
  )
}

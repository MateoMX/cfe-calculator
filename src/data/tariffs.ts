import type { DacMonthSchedule, MonthNumber } from '../domain/types'
import { buildTariffSnapshots, type TariffSnapshot } from './buildSnapshot'
import { RATE_FILES } from './rates'

export type { TariffSnapshot }

/** One snapshot per generated rate file (src/data/rates); new years need no hand edits. */
const SNAPSHOTS: Record<number, TariffSnapshot> = buildTariffSnapshots(RATE_FILES)

/** Years with a registered snapshot, newest first. */
export function getAvailableTariffYears(): number[] {
  return Object.keys(SNAPSHOTS)
    .map(Number)
    .sort((a, b) => b - a)
}

export function getTariffSnapshot(year: number): TariffSnapshot | undefined {
  return SNAPSHOTS[year]
}

/**
 * Prefer the current calendar year when it is registered — even if a future
 * year's data was published early — otherwise fall back to the newest snapshot.
 */
export function resolveDefaultTariffYear(
  availableYears: number[] = getAvailableTariffYears(),
  today: Date = new Date(),
): number {
  if (availableYears.length === 0) {
    throw new Error('No tariff snapshots are registered')
  }
  const currentYear = today.getFullYear()
  if (availableYears.includes(currentYear)) return currentYear
  return Math.max(...availableYears)
}

export function getDefaultTariffSnapshot(
  today: Date = new Date(),
): TariffSnapshot {
  const year = resolveDefaultTariffYear(getAvailableTariffYears(), today)
  const snapshot = getTariffSnapshot(year)
  if (!snapshot) {
    throw new Error(`Missing tariff snapshot for year ${year}`)
  }
  return snapshot
}

/**
 * Domestic tariffs for a billing year: that year's snapshot when registered,
 * otherwise the nearest registered year (the earlier one on a tie).
 */
export function getDomesticTariffsForYear(year: number): {
  tariffs: TariffSnapshot['domesticTariffs']
  year: number
  exact: boolean
} {
  const exact = getTariffSnapshot(year)
  if (exact) return { tariffs: exact.domesticTariffs, year, exact: true }
  const available = getAvailableTariffYears()
  if (available.length === 0) {
    throw new Error('No tariff snapshots are registered')
  }
  const nearest = available.reduce((best, candidate) => {
    const distance = Math.abs(candidate - year)
    const bestDistance = Math.abs(best - year)
    if (distance < bestDistance) return candidate
    if (distance === bestDistance && candidate < best) return candidate
    return best
  })
  return { tariffs: SNAPSHOTS[nearest]!.domesticTariffs, year: nearest, exact: false }
}

/** Every published DAC month across registered years, oldest first. */
function allDacSchedules(): DacMonthSchedule[] {
  return getAvailableTariffYears()
    .sort((a, b) => a - b)
    .flatMap((year) => SNAPSHOTS[year]!.dacMonthlySchedules)
}

function monthIndex(year: number, month: number): number {
  return year * 12 + (month - 1)
}

/**
 * DAC charges in force for a rate month: that month when published; otherwise
 * the latest published month before it (across years); otherwise the earliest.
 */
export function getDacScheduleFor(
  year: number,
  month: MonthNumber,
): { schedule: DacMonthSchedule; exact: boolean } {
  const schedules = allDacSchedules()
  if (schedules.length === 0) {
    throw new Error('No DAC schedules are registered')
  }
  const target = monthIndex(year, month)
  const exact = schedules.find((item) => monthIndex(item.year, item.month) === target)
  if (exact) return { schedule: exact, exact: true }
  const before = schedules.filter((item) => monthIndex(item.year, item.month) < target).at(-1)
  return { schedule: before ?? schedules[0]!, exact: false }
}

/** Calculator and shared UI continue to use the default (current) snapshot. */
const CURRENT = getDefaultTariffSnapshot()

export const TARIFF_SNAPSHOT_META = CURRENT.meta
export const DOMESTIC_TARIFFS = CURRENT.domesticTariffs
export const DAC_REGIONS = CURRENT.dacRegions
export const IVA_RATE = CURRENT.ivaRate
export const MONTHLY_MINIMUM_KWH = CURRENT.monthlyMinimumKwh
export const TARIFF_OPTIONS = CURRENT.tariffOptions

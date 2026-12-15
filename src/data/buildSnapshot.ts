import type {
  DacMonthSchedule,
  DacRegionRates,
  DomesticTariffDefinition,
  MonthNumber,
  MonthlyRates,
  TariffSnapshotMeta,
} from '../domain/types'
import type { RateMonthKey, RatePrices, RatesFileV1 } from './rates/schema'
import { buildSnapshotMeta } from './snapshotMeta'
import {
  DOMESTIC_CODES,
  DOMESTIC_TARIFF_STRUCTURE,
  IVA_RATE,
  MONTHLY_MINIMUM_KWH,
  MONTHS,
  TARIFF_OPTIONS,
  type DomesticCode,
} from './tariffStructure'

export interface TariffSnapshot {
  meta: TariffSnapshotMeta
  domesticTariffs: Record<DomesticCode, DomesticTariffDefinition>
  /** Official DAC schedules by calendar month (published months only). */
  dacMonthlySchedules: DacMonthSchedule[]
  /**
   * Latest published DAC regional rates for the calculator and shared UI.
   * Prefer month-specific lookups on the tariff reference page.
   */
  dacRegions: DacRegionRates[]
  ivaRate: number
  monthlyMinimumKwh: number
  tariffOptions: typeof TARIFF_OPTIONS
}

/** Months CFE can publish as summer (official summer starts Feb–May, six months long). */
const SUMMER_CAPABLE_MONTHS: readonly MonthNumber[] = [2, 3, 4, 5, 6, 7, 8, 9, 10]

export function toMonthNumber(value: number): MonthNumber {
  if (!Number.isInteger(value) || value < 1 || value > 12) {
    throw new Error(`Mes inválido en datos de tarifas: ${value}`)
  }
  return value as MonthNumber
}

export function monthKey(month: MonthNumber): RateMonthKey {
  return String(month) as RateMonthKey
}

type FilesByYear = ReadonlyMap<number, RatesFileV1>
type MonthPicker = (file: RatesFileV1, month: MonthNumber) => RatePrices | undefined

/**
 * Search order for a month that a file does not publish: the same month, then
 * the nearest earlier month of that year; then the same search in each earlier
 * year (newest first); then later months of that year; then later years.
 */
function resolveMonth(
  files: FilesByYear,
  year: number,
  month: MonthNumber,
  pick: MonthPicker,
): RatePrices | undefined {
  const years = [...files.keys()].sort((a, b) => a - b)
  const earlierOrSame = years.filter((item) => item <= year).reverse()
  const later = years.filter((item) => item > year)
  const upTo = MONTHS.filter((item) => item <= month).reverse()
  const after = MONTHS.filter((item) => item > month)

  const search = (candidateYear: number, months: readonly MonthNumber[]) => {
    const file = files.get(candidateYear)
    if (!file) return undefined
    for (const candidate of months) {
      const prices = pick(file, candidate)
      if (prices) return prices
    }
    return undefined
  }

  for (const candidateYear of earlierOrSame) {
    const prices = search(candidateYear, upTo)
    if (prices) return prices
  }
  const sameYearLater = search(year, after)
  if (sameYearLater) return sameYearLater
  for (const candidateYear of later) {
    const prices = search(candidateYear, [...upTo, ...after])
    if (prices) return prices
  }
  return undefined
}

/** Non-summer prices; 1A–1F fall back to Tarifa 1 when CFE does not publish the month (May–July). */
function resolveNonSummer(
  files: FilesByYear,
  year: number,
  code: DomesticCode,
  month: MonthNumber,
): RatePrices {
  const prices = resolveMonth(files, year, month, (file, candidate) => {
    const key = monthKey(candidate)
    return file.domestic[code].fuera[key] ?? file.domestic['1'].fuera[key]
  })
  if (!prices) {
    throw new Error(`Sin cuotas fuera de verano para ${code} ${month}/${year}`)
  }
  return prices
}

/**
 * Summer prices. Jan/Nov/Dec are never published as summer: like the original
 * hand-written tables, reuse the non-summer Básico/Intermedio (Bajo) and
 * Excedente, with the high intermediate block at 0 (not applicable).
 */
function resolveSummer(
  files: FilesByYear,
  year: number,
  code: DomesticCode,
  month: MonthNumber,
  nonSummer: RatePrices,
): RatePrices {
  const published = files.get(year)?.domestic[code].verano[monthKey(month)]
  if (published) return published
  if (SUMMER_CAPABLE_MONTHS.includes(month)) {
    const fallback = resolveMonth(files, year, month, (file, candidate) =>
      SUMMER_CAPABLE_MONTHS.includes(candidate)
        ? file.domestic[code].verano[monthKey(candidate)]
        : undefined,
    )
    if (fallback) return fallback
  }

  const derived: RatePrices = {}
  for (const block of DOMESTIC_TARIFF_STRUCTURE[code].blocksBySeason.verano) {
    switch (block.key) {
      case 'basico':
        derived.basico = nonSummer.basico
        break
      case 'intermedio':
        derived.intermedio = nonSummer.intermedio
        break
      case 'intermedioBajo':
        derived.intermedioBajo = nonSummer.intermedio
        break
      case 'intermedioAlto':
        derived.intermedioAlto = 0
        break
      case 'excedente':
        derived.excedente = nonSummer.excedente
        break
    }
  }
  return derived
}

function buildDomesticTariff(
  files: FilesByYear,
  year: number,
  code: DomesticCode,
): DomesticTariffDefinition {
  const monthlyRates: MonthlyRates[] = MONTHS.flatMap((month) => {
    const nonSummer = resolveNonSummer(files, year, code, month)
    const fuera: MonthlyRates = { year, month, season: 'fuera', prices: { ...nonSummer } }
    // Tarifa 1 has no summer: only non-summer rows are stored.
    if (code === '1') return [fuera]
    const verano: MonthlyRates = {
      year,
      month,
      season: 'verano',
      prices: { ...resolveSummer(files, year, code, month, nonSummer) },
    }
    // Store both season price tables for every month so the engine can pick by user season.
    return [verano, fuera]
  })
  return { ...DOMESTIC_TARIFF_STRUCTURE[code], monthlyRates }
}

function buildDacSchedules(rates: RatesFileV1): DacMonthSchedule[] {
  return [...rates.dac]
    .sort((a, b) => a.month - b.month)
    .map((row) => ({
      year: rates.year,
      month: toMonthNumber(row.month),
      regions: row.regions.map((region) => ({
        regionId: region.regionId,
        regionName: region.regionName,
        fixedCharge: row.fixedCharge,
        energySummer: region.energySummer,
        energyNonSummer: region.energyNonSummer,
      })),
    }))
}

function indexFiles(files: readonly RatesFileV1[]): Map<number, RatesFileV1> {
  const byYear = new Map<number, RatesFileV1>()
  for (const file of files) {
    if (byYear.has(file.year)) {
      throw new Error(`Archivo de tarifas duplicado para ${file.year}`)
    }
    byYear.set(file.year, file)
  }
  return byYear
}

/**
 * Turn one year's raw rate file into the app's TariffSnapshot. `allFiles` lets
 * months missing from a brand-new year fall back to earlier years.
 */
export function buildTariffSnapshot(
  rates: RatesFileV1,
  allFiles: readonly RatesFileV1[] = [rates],
): TariffSnapshot {
  const files = indexFiles(
    allFiles.some((file) => file.year === rates.year) ? allFiles : [...allFiles, rates],
  )
  const domesticTariffs = Object.fromEntries(
    DOMESTIC_CODES.map((code) => [code, buildDomesticTariff(files, rates.year, code)]),
  ) as Record<DomesticCode, DomesticTariffDefinition>
  const dacMonthlySchedules = buildDacSchedules(rates)

  // Latest published month of this year; else the newest published month of an earlier year.
  const latestDac =
    dacMonthlySchedules.at(-1) ??
    [...files.values()]
      .filter((file) => file.year < rates.year)
      .sort((a, b) => b.year - a.year)
      .map((file) => buildDacSchedules(file).at(-1))
      .find((schedule) => schedule != null)

  return {
    meta: buildSnapshotMeta(rates),
    domesticTariffs,
    dacMonthlySchedules,
    dacRegions: latestDac?.regions ?? [],
    ivaRate: IVA_RATE,
    monthlyMinimumKwh: MONTHLY_MINIMUM_KWH,
    tariffOptions: TARIFF_OPTIONS,
  }
}

/** Snapshots keyed by year for every registered rate file. */
export function buildTariffSnapshots(
  files: readonly RatesFileV1[],
): Record<number, TariffSnapshot> {
  indexFiles(files)
  return Object.fromEntries(
    files.map((file) => [file.year, buildTariffSnapshot(file, files)]),
  )
}

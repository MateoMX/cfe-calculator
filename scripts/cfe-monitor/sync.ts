/**
 * Turns a scrape into generated rate files: guards, merge with existing
 * files, drift checks against the app's structure, deterministic writes and
 * the report/summary. No network here: the scrape result is injected.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type {
  DacMonthRates,
  DomesticTariffRates,
  RateMonthKey,
  RatePrices,
  RatesFileV1,
  RateTariffCode,
} from '../../src/data/rates/schema.ts'
import { parseTfsbYear } from './parsePages.ts'
import {
  canonicalRatesFile,
  flattenRates,
  listRateFileYears,
  rateFileName,
  readRatesFile,
  serializeIndex,
  serializeRatesFile,
} from './ratesFile.ts'
import { DAC_URL, TARIFF_CODES } from './scrapeRates.ts'
import { formatSummaryMarkdown } from './summary.ts'
import type { AppStructure, Finding, ScrapeResult, ScrapedYear, SyncReport, ValueChange } from './types.ts'

export const DEFAULT_FIRST_YEAR = 2026
export const MAX_ENERGY_PRICE = 50
export const MAX_FIXED_CHARGE = 1000

/** Portal years ≥ the newest year already generated (or 2026 when none). */
export function chooseYearsToScrape(
  portalYears: number[],
  existingYears: number[],
  override?: number,
): number[] {
  if (override != null) return [override]
  const floor = existingYears.length > 0 ? Math.max(...existingYears) : DEFAULT_FIRST_YEAR
  return [...new Set(portalYears)].filter((year) => year >= floor).sort((a, b) => a - b)
}

function monthList(months: Partial<Record<RateMonthKey, RatePrices>>): number[] {
  return Object.keys(months)
    .map(Number)
    .sort((a, b) => a - b)
}

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_v, i) => from + i)

/** Sanity guards: any error means nothing is written. */
export function validateScrapedYear(scraped: ScrapedYear, app: AppStructure): Finding[] {
  const findings: Finding[] = []
  const { year } = scraped
  const error = (code: string, summary: string) => findings.push({ severity: 'error', code, summary, year })

  const checkPrice = (where: string, value: number | null | undefined) => {
    if (value == null) return
    if (!Number.isFinite(value) || value <= 0 || value > MAX_ENERGY_PRICE) {
      error('price_out_of_range', `${where}: ${value} $/kWh is outside (0, ${MAX_ENERGY_PRICE}].`)
    }
  }

  for (const month of scraped.dac) {
    if (month.regions.length < 6) {
      error('dac_regions_missing', `DAC ${year}-${month.month} has ${month.regions.length} regions, expected 6.`)
    }
    if (!(month.fixedCharge > 0 && month.fixedCharge <= MAX_FIXED_CHARGE)) {
      error('dac_fixed_charge_out_of_range', `DAC ${year}-${month.month} fixed charge ${month.fixedCharge} $/mes is outside (0, ${MAX_FIXED_CHARGE}].`)
    }
    for (const region of month.regions) {
      checkPrice(`DAC ${year}-${month.month} ${region.regionName} summer`, region.energySummer)
      checkPrice(`DAC ${year}-${month.month} ${region.regionName} non-summer`, region.energyNonSummer)
    }
  }

  for (const code of TARIFF_CODES) {
    const tariff = scraped.domestic[code]
    if (!tariff) {
      error('domestic_tariff_missing', `Tarifa ${code} ${year} was not scraped.`)
      continue
    }
    for (const season of ['verano', 'fuera'] as const) {
      const expectedKeys = (app.blocks[code]?.[season] ?? []).map((block) => block.key).sort().join(',')
      for (const [month, prices] of Object.entries(tariff[season])) {
        for (const [key, value] of Object.entries(prices ?? {})) {
          checkPrice(`Tarifa ${code} ${year} ${season} month ${month} ${key}`, value)
        }
        const keys = Object.keys(prices ?? {}).sort().join(',')
        if (expectedKeys && keys !== expectedKeys) {
          error(
            'domestic_blocks_changed',
            `Tarifa ${code} ${year} ${season} month ${month} publishes blocks [${keys}] but the app expects [${expectedKeys}].`,
          )
        }
      }
    }
    if (code === '1') {
      const missing = range(1, 12).filter((m) => !monthList(tariff.fuera).includes(m))
      if (missing.length > 0) error('domestic_months_missing', `Tarifa 1 ${year} lacks months ${missing.join(', ')}.`)
      if (Object.keys(tariff.verano).length > 0) error('domestic_tarifa1_summer', `Tarifa 1 ${year} has summer prices.`)
    } else {
      const summer = monthList(tariff.verano)
      const missingSummer = range(2, 10).filter((m) => !summer.includes(m))
      if (missingSummer.length > 0) {
        error('domestic_months_missing', `Tarifa ${code} ${year} summer lacks months ${missingSummer.join(', ')} (need 2–10).`)
      }
      const fuera = monthList(tariff.fuera)
      const missingFuera = [...range(1, 4), ...range(8, 12)].filter((m) => !fuera.includes(m))
      if (missingFuera.length > 0) {
        error('domestic_months_missing', `Tarifa ${code} ${year} non-summer lacks months ${missingFuera.join(', ')} (need 1–4, 8–12).`)
      }
    }
  }
  return findings
}

/** Allowance ("primeros N" / "siguientes N") drift versus src/data blocks. */
export function checkAllowances(scraped: ScrapedYear, app: AppStructure): Finding[] {
  const findings: Finding[] = []
  for (const code of TARIFF_CODES) {
    for (const observation of scraped.allowances[code] ?? []) {
      const blocks = app.blocks[code]?.[observation.season] ?? []
      for (const block of blocks) {
        if (block.key === 'excedente') continue
        const live = observation.allowances[block.key as keyof typeof observation.allowances]
        if (live !== block.allowanceKwh) {
          findings.push({
            severity: 'warning',
            code: 'allowance_drift',
            summary: `Tarifa ${code} ${scraped.year} ${observation.season}: CFE prints ${live ?? 'nothing'} kWh for "${block.key}" (month ${observation.month}) but src/data has ${block.allowanceKwh}. Update blocksBySeason by hand after checking.`,
            year: scraped.year,
          })
        }
      }
    }
  }
  return findings
}

export function checkDacLimits(scrape: ScrapeResult, app: AppStructure): Finding[] {
  const findings: Finding[] = []
  const live = new Map(scrape.dacLimits.map((row) => [row.tariffCode, row.limitKwhMonth]))
  for (const [code, expected] of Object.entries(app.dacLimits)) {
    const value = live.get(code)
    if (value == null) {
      findings.push({
        severity: 'warning',
        code: 'dac_limit_missing',
        summary: `DAC high-consumption limit for Tarifa ${code} was not found on the DAC page.`,
        sourceUrl: DAC_URL,
      })
    } else if (value !== expected) {
      findings.push({
        severity: 'warning',
        code: 'dac_limit_drift',
        summary: `DAC high-consumption limit for Tarifa ${code} is ${value} kWh/mes on CFE, but src/data has ${expected}. Update dacLimitKwhMonth by hand after checking.`,
        sourceUrl: DAC_URL,
      })
    }
  }
  return findings
}

function mergeSeason(
  existing: Partial<Record<RateMonthKey, RatePrices>> | undefined,
  scraped: Partial<Record<RateMonthKey, RatePrices>> | undefined,
): { merged: Partial<Record<RateMonthKey, RatePrices>>; preserved: number[] } {
  const merged = { ...(existing ?? {}), ...(scraped ?? {}) }
  const preserved = Object.keys(existing ?? {})
    .filter((key) => !(key in (scraped ?? {})))
    .map(Number)
  return { merged, preserved }
}

/** Scraped data wins; months only in the existing file are kept. */
export function mergeYear(
  scraped: ScrapedYear,
  existing: RatesFileV1 | null,
): { file: RatesFileV1; preservedDac: number[]; preservedDomestic: string[] } {
  const domestic = {} as Record<RateTariffCode, DomesticTariffRates>
  const preservedDomestic: string[] = []
  for (const code of TARIFF_CODES) {
    const verano = mergeSeason(existing?.domestic[code]?.verano, scraped.domestic[code]?.verano)
    const fuera = mergeSeason(existing?.domestic[code]?.fuera, scraped.domestic[code]?.fuera)
    domestic[code] = { verano: verano.merged, fuera: fuera.merged }
    for (const month of verano.preserved) preservedDomestic.push(`${code} verano ${month}`)
    for (const month of fuera.preserved) preservedDomestic.push(`${code} fuera ${month}`)
  }
  const scrapedMonths = new Set(scraped.dac.map((m) => m.month))
  const preserved: DacMonthRates[] = (existing?.dac ?? []).filter((m) => !scrapedMonths.has(m.month))
  return {
    file: {
      schemaVersion: 1,
      year: scraped.year,
      asOf: existing?.asOf ?? '',
      domestic,
      dac: [...scraped.dac, ...preserved].sort((a, b) => a.month - b.month),
    },
    preservedDac: preserved.map((m) => m.month).sort((a, b) => a - b),
    preservedDomestic,
  }
}

function sameData(a: RatesFileV1, b: RatesFileV1): boolean {
  return (
    JSON.stringify(canonicalRatesFile({ ...a, asOf: '' })) ===
    JSON.stringify(canonicalRatesFile({ ...b, asOf: '' }))
  )
}

export function diffRates(year: number, before: RatesFileV1 | null, after: RatesFileV1): ValueChange[] {
  const old = before ? flattenRates(before) : new Map<string, number | null>()
  const next = flattenRates(after)
  const changes: ValueChange[] = []
  for (const key of new Set([...old.keys(), ...next.keys()])) {
    const from = old.has(key) ? old.get(key)! : null
    const to = next.has(key) ? next.get(key)! : null
    if (from !== to) changes.push({ year, path: key, from, to })
  }
  return changes
}

function tfsbFindings(scrape: ScrapeResult, knownYears: number[]): Finding[] {
  const findings: Finding[] = []
  const newest = Math.max(DEFAULT_FIRST_YEAR, ...knownYears)
  for (const oficio of scrape.agreements?.oficios ?? []) {
    const year = parseTfsbYear(oficio.title)
    if (year == null || year <= newest || knownYears.includes(year)) continue
    findings.push({
      severity: 'warning',
      code: 'domestic_tfsb_new_year',
      summary: `TFSB agreement for ${year} is published ("${oficio.title}") but the portal's rate pages do not show ${year} yet. The sync picks it up automatically once they do.`,
      year,
      sourceUrl: oficio.href,
    })
  }
  return findings
}

async function writeIfChanged(filePath: string, content: string, dryRun: boolean): Promise<boolean> {
  let current: string | null = null
  try {
    current = await readFile(filePath, 'utf8')
  } catch {
    current = null
  }
  if (current === content) return false
  if (!dryRun) {
    await mkdir(path.dirname(filePath), { recursive: true })
    await writeFile(filePath, content, 'utf8')
  }
  return true
}

export async function writeReport(report: SyncReport, reportDir: string): Promise<void> {
  await mkdir(reportDir, { recursive: true })
  await writeFile(path.join(reportDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  await writeFile(path.join(reportDir, 'summary.md'), formatSummaryMarkdown(report), 'utf8')
}

export function failureReport(
  error: unknown,
  options: { outDir: string; dryRun: boolean; checkedAt?: string },
  findings: Finding[] = [],
): SyncReport {
  return {
    result: 'unable_to_check',
    changed: false,
    checkedAt: options.checkedAt ?? new Date().toISOString(),
    outDir: options.outDir,
    dryRun: options.dryRun,
    years: [],
    changes: [],
    filesWritten: [],
    findings: [
      ...findings,
      {
        severity: 'error',
        code: 'sync_crash',
        summary: `Sync could not complete: ${error instanceof Error ? error.message : String(error)}`,
      },
    ],
  }
}

export async function runSync(options: {
  scrape: ScrapeResult
  app: AppStructure
  outDir: string
  reportDir?: string
  dryRun?: boolean
  /** YYYY-MM-DD used as asOf for changed/new files. */
  today: string
  checkedAt?: string
}): Promise<SyncReport> {
  const dryRun = options.dryRun ?? false
  const { scrape, app, outDir } = options
  const findings: Finding[] = [...scrape.findings]
  const report: SyncReport = {
    result: 'no_changes',
    changed: false,
    checkedAt: options.checkedAt ?? new Date().toISOString(),
    outDir,
    dryRun,
    years: [],
    changes: [],
    filesWritten: [],
    findings,
  }

  for (const year of scrape.years) {
    findings.push(...validateScrapedYear(year, app), ...checkAllowances(year, app))
  }
  findings.push(...checkDacLimits(scrape, app))

  const existingYears = await listRateFileYears(outDir)
  findings.push(...tfsbFindings(scrape, [...existingYears, ...scrape.years.map((y) => y.year)]))

  if (findings.some((finding) => finding.severity === 'error')) {
    report.result = 'unable_to_check'
    if (options.reportDir) await writeReport(report, options.reportDir)
    return report
  }

  const writtenYears: number[] = []
  for (const scraped of scrape.years) {
    const existing = await readRatesFile(outDir, scraped.year)
    const { file, preservedDac, preservedDomestic } = mergeYear(scraped, existing?.data ?? null)
    const fileName = rateFileName(scraped.year)
    const entry: SyncReport['years'][number] = {
      year: scraped.year,
      status: 'unchanged',
      file: path.join(outDir, fileName),
      asOf: existing?.data.asOf,
      dacMonths: file.dac.map((m) => m.month),
      newDacMonths: file.dac
        .map((m) => m.month)
        .filter((m) => !(existing?.data.dac ?? []).some((old) => old.month === m)),
      preservedDacMonths: preservedDac,
    }
    report.years.push(entry)
    writtenYears.push(scraped.year)
    if (preservedDac.length > 0) {
      findings.push({
        severity: 'info',
        code: 'dac_months_preserved',
        summary: `DAC ${scraped.year} months ${preservedDac.join(', ')} are in the existing file but no longer shown by the portal; kept as they were.`,
        year: scraped.year,
      })
    }
    if (preservedDomestic.length > 0) {
      findings.push({
        severity: 'info',
        code: 'domestic_months_preserved',
        summary: `Domestic ${scraped.year} entries kept from the existing file (not shown by the portal): ${preservedDomestic.join('; ')}.`,
        year: scraped.year,
      })
    }

    if (existing && sameData(existing.data, file)) continue

    entry.status = existing ? 'changed' : 'new'
    entry.asOf = options.today
    const next = { ...file, asOf: options.today }
    report.changes.push(...diffRates(scraped.year, existing?.data ?? null, next))
    const filePath = path.join(outDir, fileName)
    if (await writeIfChanged(filePath, serializeRatesFile(next), dryRun)) report.filesWritten.push(filePath)
  }

  const indexYears = [...new Set([...existingYears, ...writtenYears])]
  if (indexYears.length > 0) {
    const indexPath = path.join(outDir, 'index.ts')
    if (await writeIfChanged(indexPath, serializeIndex(indexYears), dryRun)) report.filesWritten.push(indexPath)
  }

  report.changed = report.filesWritten.length > 0
  report.result = report.changed ? 'changed' : 'no_changes'
  if (options.reportDir) await writeReport(report, options.reportDir)
  return report
}

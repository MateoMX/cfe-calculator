/**
 * Scrapes CFE household rates from the portal and writes the generated files
 * src/data/rates/rates-YYYY.ts and src/data/rates/index.ts.
 *
 *   npm run sync:cfe-rates -- [--out <dir>] [--dry-run] [--year <n>]
 *
 * Exit 0: checked (changed or not); prints changed=true|false.
 * Exit 1: unable to check (fetch, parse, structure or sanity-guard failure).
 */
import { appendFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { DOMESTIC_TARIFFS } from '../src/data/tariffs-2026.ts'
import type { RateTariffCode } from '../src/data/rates/schema.ts'
import { listRateFileYears } from './cfe-monitor/ratesFile.ts'
import { scrapeAll, TARIFF_CODES } from './cfe-monitor/scrapeRates.ts'
import { chooseYearsToScrape, failureReport, runSync, writeReport } from './cfe-monitor/sync.ts'
import type { AppStructure, SyncReport } from './cfe-monitor/types.ts'

const REPORT_DIR = process.env.CFE_MONITOR_OUT ?? 'artifacts/cfe-monitor'

/** Structural facts the scrape is validated against (read-only). */
function appStructure(): AppStructure {
  const blocks = {} as AppStructure['blocks']
  const dacLimits: Record<string, number> = {}
  for (const code of TARIFF_CODES) {
    const tariff = DOMESTIC_TARIFFS[code as RateTariffCode & keyof typeof DOMESTIC_TARIFFS]
    blocks[code] = {
      verano: tariff.blocksBySeason.verano.map((b) => ({ key: b.key, allowanceKwh: b.allowanceKwh })),
      fuera: tariff.blocksBySeason.fuera.map((b) => ({ key: b.key, allowanceKwh: b.allowanceKwh })),
    }
    dacLimits[code] = tariff.dacLimitKwhMonth
  }
  return { blocks, dacLimits }
}

function todayInMexico(): string {
  // CFE publishes on Mexico City time; en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(new Date())
}

async function writeGithubOutput(report: SyncReport): Promise<void> {
  const file = process.env.GITHUB_OUTPUT
  if (!file) return
  await appendFile(file, `changed=${report.changed}\nresult=${report.result}\n`, 'utf8')
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      out: { type: 'string', default: 'src/data/rates' },
      'dry-run': { type: 'boolean', default: false },
      year: { type: 'string' },
    },
    strict: true,
  })
  const outDir = values.out!
  const dryRun = values['dry-run'] ?? false
  const yearOverride = values.year != null ? Number(values.year) : undefined
  if (yearOverride != null && !(Number.isInteger(yearOverride) && yearOverride >= 2017)) {
    throw new Error(`--year must be a year ≥ 2017, got ${values.year}`)
  }

  let report: SyncReport
  try {
    const existingYears = await listRateFileYears(outDir)
    const started = Date.now()
    const scrape = await scrapeAll({
      chooseYears: (portalYears) => {
        const years = chooseYearsToScrape(portalYears, existingYears, yearOverride)
        console.log(`Portal years: ${portalYears.join(', ')}; existing files: ${existingYears.join(', ') || 'none'}; scraping: ${years.join(', ') || 'none'}`)
        return years
      },
      log: (message) => console.log(message),
    })
    console.log(`Scrape done: ${scrape.requestCount} requests in ${Math.round((Date.now() - started) / 1000)} s`)
    report = await runSync({
      scrape,
      app: appStructure(),
      outDir,
      reportDir: REPORT_DIR,
      dryRun,
      today: todayInMexico(),
    })
  } catch (error) {
    console.error(error)
    report = failureReport(error, { outDir, dryRun })
    await writeReport(report, REPORT_DIR)
  }

  await writeGithubOutput(report)
  console.log(`result=${report.result}`)
  console.log(`changed=${report.changed}`)
  for (const finding of report.findings) {
    console.log(`- [${finding.severity}] ${finding.code}: ${finding.summary}`)
  }
  for (const file of report.filesWritten) console.log(`${dryRun ? 'would write' : 'wrote'} ${file}`)
  console.log(`Report: ${REPORT_DIR}/report.json, ${REPORT_DIR}/summary.md`)
  return report.result === 'unable_to_check' ? 1 : 0
}

main().then(
  (code) => {
    process.exitCode = code
  },
  (error) => {
    console.error(error)
    process.exitCode = 1
  },
)

/**
 * Scrapes published rate numbers from the CFE "Tarifas Hogar" portal with
 * ASP.NET postbacks. Thin network layer over the pure parsers in
 * parseRates.ts / postback.ts.
 */
import type {
  DacMonthRates,
  DomesticTariffRates,
  RateMonthKey,
  RatePrices,
  RateTariffCode,
} from '../../src/data/rates/schema.ts'
import { POLITENESS_DELAY_MS } from './expectedSchema.ts'
import { fetchPage, sleep, type HttpTransport } from './http.ts'
import { parseDacRates, parseDomesticRates } from './parseRates.ts'
import { parseAgreementsPage, parseDacPage } from './parsePages.ts'
import { buildPostbackForm, extractSelects, type SelectState } from './postback.ts'
import type { AllowanceObservation, Finding, ScrapeResult, ScrapedYear } from './types.ts'

export const PORTAL_BASE = 'https://app.cfe.mx/Aplicaciones/CCFE/Tarifas/TarifasCRECasa/'
export const DAC_URL = `${PORTAL_BASE}Tarifas/TarifaDAC.aspx`
export const AGREEMENTS_URL = `${PORTAL_BASE}Acuerdos/AcuerdosCasa.aspx`
export const TARIFF_CODES: RateTariffCode[] = ['1', '1A', '1B', '1C', '1D', '1E', '1F']
export const WARM_CODES: RateTariffCode[] = ['1A', '1B', '1C', '1D', '1E', '1F']

export function domesticUrl(code: RateTariffCode): string {
  return `${PORTAL_BASE}Tarifas/Tarifa${code}.aspx`
}

/** Official summer start months offered by the portal for 1A–1F. */
export const SUMMER_STARTS = [2, 3, 4, 5] as const

const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const

export class ScrapeError extends Error {}

/** Sequential HTTP client with a politeness delay and a request counter. */
export class PortalClient {
  requestCount = 0
  private readonly transport?: HttpTransport
  private readonly delayMs: number

  constructor(options: { transport?: HttpTransport; delayMs?: number } = {}) {
    this.transport = options.transport
    this.delayMs = options.delayMs ?? POLITENESS_DELAY_MS
  }

  async request(url: string, form?: string): Promise<string> {
    if (this.requestCount > 0 && this.delayMs > 0) {
      await sleep(this.delayMs + Math.floor(Math.random() * 100))
    }
    this.requestCount += 1
    const result = await fetchPage(
      form == null ? { url } : { url, method: 'POST', form },
      { transport: this.transport },
    )
    if (!result.ok || result.html == null) {
      throw new ScrapeError(`${form == null ? 'GET' : 'POST'} ${url} failed: ${result.error ?? 'no body'}`)
    }
    return result.html
  }
}

/** One page's postback state: the last response and helpers to change a select. */
export class PostbackSession {
  html = ''
  private readonly client: PortalClient
  readonly url: string

  constructor(client: PortalClient, url: string) {
    this.client = client
    this.url = url
  }

  async open(): Promise<this> {
    this.html = await this.client.request(this.url)
    return this
  }

  /** Select whose name ends with `$<suffix>` (names differ between pages). */
  select(suffix: string): SelectState | undefined {
    return extractSelects(this.html).find((select) => select.name.endsWith(`$${suffix}`))
  }

  requireSelect(...suffixes: string[]): SelectState {
    for (const suffix of suffixes) {
      const found = this.select(suffix)
      if (found) return found
    }
    throw new ScrapeError(`${this.url}: no select named *$${suffixes.join(' / *$')}`)
  }

  /** Posts back as if the user picked `value` in the select ending with `suffix`. */
  async change(suffix: string, value: string | number): Promise<void> {
    const select = this.requireSelect(suffix)
    const target = String(value)
    if (!select.options.some((option) => option.value === target)) {
      throw new ScrapeError(`${this.url}: ${select.name} has no option ${target}`)
    }
    this.html = await this.client.request(
      this.url,
      buildPostbackForm(this.html, select.name, { [select.name]: target }),
    )
    const after = this.select(suffix)
    if (after && after.value !== target) {
      throw new ScrapeError(`${this.url}: postback on ${select.name}=${target} was not applied (shows ${after.value})`)
    }
  }

  async ensureYear(year: number): Promise<void> {
    const yearSelect = this.requireSelect('ddAnio')
    if (yearSelect.value !== String(year)) await this.change('ddAnio', year)
  }
}

function yearOptions(select: SelectState | undefined): number[] {
  if (!select) return []
  return select.options
    .map((option) => Number(option.value))
    .filter((value) => Number.isInteger(value) && value >= 2000 && value <= 2100)
    .sort((a, b) => a - b)
}

function monthOptions(select: SelectState): number[] {
  return select.options
    .map((option) => Number(option.value))
    .filter((value) => Number.isInteger(value) && value >= 1 && value <= 12)
    .sort((a, b) => a - b)
}

/** DAC months 1–12 of `year`, keeping only months whose tables are non-empty. */
export async function scrapeDacYear(
  client: PortalClient,
  year: number,
): Promise<DacMonthRates[]> {
  const session = await new PostbackSession(client, DAC_URL).open()
  await session.ensureYear(year)
  // Current year: *$Fecha1$ddMes; other years: *$MesVerano3$ddMesConsulta.
  const monthSuffix = session.select('ddMes') ? 'ddMes' : 'ddMesConsulta'
  const months = monthOptions(session.requireSelect(monthSuffix))
  const out: DacMonthRates[] = []
  for (const month of months) {
    await session.change(monthSuffix, month)
    const parsed = parseDacRates(session.html, month)
    if (parsed) out.push(parsed)
  }
  return out
}

export interface DomesticYearScrape {
  rates: Partial<Record<RateTariffCode, DomesticTariffRates>>
  allowances: Partial<Record<RateTariffCode, AllowanceObservation[]>>
  findings: Finding[]
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

function addAllowance(
  list: AllowanceObservation[],
  observation: AllowanceObservation,
): void {
  if (list.some((item) => item.season === observation.season && sameJson(item.allowances, observation.allowances))) {
    return
  }
  list.push(observation)
}

/** True when `month` is in the six-month summer window starting at `start`. */
export function isSummerMonth(start: number, month: number): boolean {
  return month >= start && month < start + 6
}

/**
 * Domestic tariffs 1 and 1A–1F for `year`. Tarifa 1: 12 months under `fuera`.
 * 1A–1F: every official summer start, storing each month under the season
 * the page shows. Disagreement between starts is an error finding.
 */
export async function scrapeDomesticYear(
  client: PortalClient,
  year: number,
  codes: RateTariffCode[] = TARIFF_CODES,
): Promise<DomesticYearScrape> {
  const rates: DomesticYearScrape['rates'] = {}
  const allowances: DomesticYearScrape['allowances'] = {}
  const findings: Finding[] = []

  for (const code of codes) {
    const url = domesticUrl(code)
    const session = await new PostbackSession(client, url).open()
    await session.ensureYear(year)
    const observations: AllowanceObservation[] = []
    allowances[code] = observations
    const tariff: DomesticTariffRates = { verano: {}, fuera: {} }
    rates[code] = tariff

    if (code === '1') {
      for (const month of monthOptions(session.requireSelect('ddMesConsulta'))) {
        await session.change('ddMesConsulta', month)
        const parsed = parseDomesticRates(session.html)
        if (!parsed) continue
        if (parsed.season !== 'fuera') {
          throw new ScrapeError(`Tarifa 1 ${year}-${month} shows a summer table`)
        }
        tariff.fuera[String(month) as RateMonthKey] = parsed.prices
        addAllowance(observations, { season: 'fuera', month, allowances: parsed.allowances })
      }
      continue
    }

    const seen: Record<'verano' | 'fuera', Map<number, { start: number; prices: RatePrices }>> = {
      verano: new Map(),
      fuera: new Map(),
    }
    const starts = monthOptions(session.requireSelect('ddMesVerano')).filter((value) =>
      (SUMMER_STARTS as readonly number[]).includes(value),
    )
    if (starts.length === 0) throw new ScrapeError(`${url}: summer-start select has no options 2–5`)
    for (const start of starts) {
      await session.change('ddMesVerano', start)
      for (const month of monthOptions(session.requireSelect('ddMesConsulta'))) {
        await session.change('ddMesConsulta', month)
        const parsed = parseDomesticRates(session.html)
        if (!parsed) continue
        if ((parsed.season === 'verano') !== isSummerMonth(start, month)) {
          findings.push({
            severity: 'warning',
            code: 'domestic_season_unexpected',
            summary: `Tarifa ${code} ${year}: start ${start}, month ${month} shows "${parsed.season}", outside the expected six-month window. Stored as shown.`,
            year,
            sourceUrl: url,
          })
        }
        const prior = seen[parsed.season].get(month)
        if (prior && !sameJson(prior.prices, parsed.prices)) {
          findings.push({
            severity: 'error',
            code: 'domestic_start_mismatch',
            summary: `Tarifa ${code} ${year}, ${parsed.season} month ${month}: summer start ${prior.start} shows ${JSON.stringify(prior.prices)} but start ${start} shows ${JSON.stringify(parsed.prices)}.`,
            year,
            sourceUrl: url,
          })
          continue
        }
        if (!prior) seen[parsed.season].set(month, { start, prices: parsed.prices })
        addAllowance(observations, { season: parsed.season, month, allowances: parsed.allowances })
      }
    }
    for (const season of ['verano', 'fuera'] as const) {
      for (const month of MONTHS) {
        const entry = seen[season].get(month)
        if (entry) tariff[season][String(month) as RateMonthKey] = entry.prices
      }
    }
  }

  return { rates, allowances, findings }
}

function hasDomesticData(rates: DomesticYearScrape['rates']): boolean {
  return Object.values(rates).some(
    (tariff) => tariff != null && (Object.keys(tariff.verano).length > 0 || Object.keys(tariff.fuera).length > 0),
  )
}

/**
 * Full scrape. `chooseYears` receives the years offered by the portal's year
 * select and returns the ones to scrape.
 */
export async function scrapeAll(options: {
  chooseYears: (portalYears: number[]) => number[]
  client?: PortalClient
  log?: (message: string) => void
}): Promise<ScrapeResult> {
  const client = options.client ?? new PortalClient()
  const log = options.log ?? (() => {})
  const findings: Finding[] = []

  let agreements: ScrapeResult['agreements'] = null
  try {
    agreements = parseAgreementsPage(await client.request(AGREEMENTS_URL))
    if (agreements.oficios.length === 0) {
      findings.push({
        severity: 'warning',
        code: 'agreements_oficios_missing',
        summary: 'Agreements page lists no "Oficio SHCP" links; new-year detection from oficios is not working.',
        sourceUrl: AGREEMENTS_URL,
      })
    }
  } catch (error) {
    findings.push({
      severity: 'warning',
      code: 'agreements_unavailable',
      summary: `Could not read the agreements page: ${error instanceof Error ? error.message : String(error)}`,
      sourceUrl: AGREEMENTS_URL,
    })
  }

  const dacLanding = await client.request(DAC_URL)
  const dacPage = parseDacPage(dacLanding)
  const portalYears = yearOptions(extractSelects(dacLanding).find((s) => s.name.endsWith('$ddAnio')))
  if (portalYears.length === 0) throw new ScrapeError(`${DAC_URL}: year select has no years`)

  const years: ScrapedYear[] = []
  for (const year of options.chooseYears(portalYears)) {
    log(`Scraping ${year}: DAC…`)
    const dac = await scrapeDacYear(client, year)
    log(`  DAC months with tables: ${dac.map((m) => m.month).join(', ') || 'none'}`)
    log(`Scraping ${year}: domestic 1, 1A–1F…`)
    const domestic = await scrapeDomesticYear(client, year)
    findings.push(...domestic.findings)
    if (dac.length === 0 && !hasDomesticData(domestic.rates)) {
      log(`  ${year}: no published data, skipped`)
      findings.push({
        severity: 'info',
        code: 'year_without_data',
        summary: `The portal offers ${year} but shows no rate tables for it yet; no file written.`,
        year,
      })
      continue
    }
    years.push({ year, dac, domestic: domestic.rates, allowances: domestic.allowances })
  }

  return {
    portalYears,
    years,
    dacLimits: dacPage.dacLimits,
    agreements,
    findings,
    requestCount: client.requestCount,
  }
}

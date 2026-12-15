/** Pure parsers for the rate tables on CFE tariff pages (no network). */
import { load, type CheerioAPI } from 'cheerio'
import type { DacMonthRates, DacRegionRateRow, RatePriceKey, RatePrices } from '../../src/data/rates/schema.ts'
import type { BlockAllowances } from './types.ts'

function normalizeText(value: string): string {
  return value.replace(/ /g, ' ').replace(/\s+/g, ' ').trim()
}

function foldKey(value: string): string {
  return normalizeText(value)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
}

/** Parses '$ 6.648', '148.43', '1,000' → number; null when no number. */
export function parseAmount(raw: string): number | null {
  const match = /-?\d[\d,]*(?:\.\d+)?/.exec(normalizeText(raw))
  if (!match) return null
  const value = Number(match[0].replace(/,/g, ''))
  return Number.isFinite(value) ? value : null
}

/** Region ids in the fixed order required by RatesFileV1. */
export const DAC_REGION_ORDER = [
  'baja-california',
  'baja-california-sur',
  'noroeste',
  'norte-noreste',
  'sur-peninsular',
  'central',
] as const

const REGION_IDS: Record<string, (typeof DAC_REGION_ORDER)[number]> = {
  'baja california': 'baja-california',
  'baja california sur': 'baja-california-sur',
  noroeste: 'noroeste',
  'norte y noreste': 'norte-noreste',
  'sur y peninsular': 'sur-peninsular',
  central: 'central',
}

export function dacRegionId(name: string): string | null {
  return REGION_IDS[foldKey(name)] ?? null
}

interface DacRawRow {
  regionName: string
  fixedCharge: number
  energy: number[]
}

function dacTables($: CheerioAPI) {
  // CFE ids: TarifaDacFV (BC/BCS, two energy columns), TarifaDacV (others).
  const byId = $('table').filter((_i, el) => /^TarifaDac/i.test($(el).attr('id') ?? ''))
  if (byId.length > 0) return byId
  return $('table').filter((_i, el) => {
    const header = foldKey($(el).find('th').first().text())
    return header === 'region' && $(el).find('table').length === 0
  })
}

/**
 * Reads section "6.- Cuotas aplicables" of TarifaDAC.aspx.
 * Returns null when the tables are absent or have no data rows (month listed
 * in the select before CFE publishes its values). Throws on malformed rows.
 */
export function parseDacRates(html: string, month: number): DacMonthRates | null {
  const $ = load(html)
  const rows: DacRawRow[] = []
  dacTables($).each((_i, table) => {
    $(table)
      .find('tr')
      .each((_j, tr) => {
        const cells = $(tr)
          .children('td')
          .toArray()
          .map((cell) => normalizeText($(cell).text()))
        if (cells.length === 0) return
        if (cells.length < 3) throw new Error(`DAC row has ${cells.length} cells: ${cells.join(' | ')}`)
        const fixedCharge = parseAmount(cells[1]!)
        const energy = cells.slice(2).map(parseAmount)
        if (fixedCharge == null || energy.some((value) => value == null)) {
          throw new Error(`DAC row has non-numeric cells: ${cells.join(' | ')}`)
        }
        rows.push({ regionName: cells[0]!, fixedCharge, energy: energy as number[] })
      })
  })
  if (rows.length === 0) return null

  const fixedCharges = [...new Set(rows.map((row) => row.fixedCharge))]
  if (fixedCharges.length !== 1) {
    throw new Error(`DAC month ${month}: expected one national fixed charge, got ${fixedCharges.join(', ')}`)
  }

  const byId = new Map<string, DacRegionRateRow>()
  for (const row of rows) {
    const regionId = dacRegionId(row.regionName)
    if (!regionId) throw new Error(`DAC month ${month}: unknown region "${row.regionName}"`)
    if (byId.has(regionId)) throw new Error(`DAC month ${month}: duplicate region "${row.regionName}"`)
    if (row.energy.length > 2) throw new Error(`DAC month ${month}: too many energy columns for ${row.regionName}`)
    byId.set(regionId, {
      regionId,
      regionName: row.regionName,
      energySummer: row.energy[0]!,
      energyNonSummer: row.energy[1] ?? null,
    })
  }
  const missing = DAC_REGION_ORDER.filter((id) => !byId.has(id))
  if (missing.length > 0) {
    throw new Error(`DAC month ${month}: expected six regions, missing ${missing.join(', ')}`)
  }
  return {
    month,
    fixedCharge: fixedCharges[0]!,
    regions: DAC_REGION_ORDER.map((id) => byId.get(id)!),
  }
}

export type DomesticSeason = 'verano' | 'fuera'

export interface ParsedDomesticRates {
  season: DomesticSeason
  /** '2.1' / '2.2' heading CFE printed above the table, null when absent (Tarifa 1). */
  heading: '2.1' | '2.2' | null
  prices: RatePrices
  allowances: BlockAllowances
}

const BLOCK_LABELS: Record<string, RatePriceKey> = {
  'consumo basico': 'basico',
  'consumo intermedio': 'intermedio',
  'consumo intermedio bajo': 'intermedioBajo',
  'consumo intermedio alto': 'intermedioAlto',
  'consumo excedente': 'excedente',
}

/** "primeros 125 (ciento …)" / "siguientes 1,300 (…)" → 125 / 1300. */
export function parseAllowance(text: string): number | null {
  const match = /(?:primeros|siguientes)\s+([\d,]+)/i.exec(normalizeText(text))
  return match ? Number(match[1]!.replace(/,/g, '')) : null
}

/**
 * Reads section "2.- Cuotas aplicables" of Tarifa1*.aspx after a consult-month
 * postback. Returns null when no rate table is shown. A page showing both
 * seasons, or a heading that disagrees with the table id, throws.
 */
export function parseDomesticRates(html: string): ParsedDomesticRates | null {
  const $ = load(html)
  const seasonTables = $('table').filter((_i, el) =>
    /Temporada(F?V)$/.test($(el).attr('id') ?? ''),
  )
  const results: ParsedDomesticRates[] = []
  seasonTables.each((_i, el) => {
    const id = $(el).attr('id')!
    const season: DomesticSeason = id.endsWith('FV') ? 'fuera' : 'verano'
    const text = foldKey($(el).text())
    let heading: ParsedDomesticRates['heading'] = null
    if (text.includes('2.1 temporada de verano')) heading = '2.1'
    if (text.includes('2.2 temporada fuera de verano')) {
      if (heading) throw new Error('Domestic page shows both season headings in one table')
      heading = '2.2'
    }
    if (heading && (heading === '2.1') !== (season === 'verano')) {
      throw new Error(`Domestic heading ${heading} contradicts table id ${id}`)
    }
    const prices: RatePrices = {}
    const allowances: BlockAllowances = {}
    $(el)
      .find('tr')
      .each((_j, tr) => {
        const cells = $(tr)
          .children('td')
          .toArray()
          .map((cell) => normalizeText($(cell).text()))
        if (cells.length < 2) return
        const key = BLOCK_LABELS[foldKey(cells[0]!)]
        if (!key) return
        const price = parseAmount(cells[1]!)
        if (price == null) throw new Error(`Domestic block "${cells[0]}" has no price`)
        if (prices[key] != null) throw new Error(`Domestic block "${cells[0]}" appears twice`)
        prices[key] = price
        if (key !== 'excedente') {
          const allowance = parseAllowance(cells.slice(2).join(' '))
          if (allowance == null) throw new Error(`Domestic block "${cells[0]}" has no kWh allowance`)
          allowances[key] = allowance
        }
      })
    if (Object.keys(prices).length === 0) return
    results.push({ season, heading, prices, allowances })
  })
  if (results.length === 0) return null
  if (results.length > 1) throw new Error('Domestic page shows more than one season rate table')
  return results[0]!
}

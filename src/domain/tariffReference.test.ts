import { describe, expect, it } from 'vitest'
import { RATES_2026 } from '../data/rates/rates-2026'
import { DAC_REGIONS } from '../data/tariffs'

function lastDayOfMonthISO(year: number, month: number): string {
  const day = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}
import {
  getAvailableDacMonths,
  getDacTariffDataStatus,
  getDacRegion,
  getDacRegions,
  getDomesticTariffCodes,
  getMonthMatrix,
  getPublishedRate,
  getSeasonReference,
  getSnapshotMeta,
  getTariffDataStatus,
  normalizePublishedRate,
  resolveDefaultDacMonth,
} from './tariffReference'

describe('tariffReference helpers', () => {
  it('treats zero and missing prices as unpublished', () => {
    expect(normalizePublishedRate(0)).toBeNull()
    expect(normalizePublishedRate(-1)).toBeNull()
    expect(normalizePublishedRate(undefined)).toBeNull()
    expect(normalizePublishedRate(1.01)).toBe(1.01)
  })

  it('returns published summer rates for 1–1F and null only outside the Feb–Oct summer window', () => {
    expect(getPublishedRate('1B', 7, 'verano', 'basico', 2026)).toBe(1.01)
    expect(getPublishedRate('1B', 7, 'verano', 'intermedio', 2026)).toBe(1.171)
    expect(getPublishedRate('1A', 8, 'verano', 'basico', 2026)).toBe(1.013)
    expect(getPublishedRate('1C', 8, 'verano', 'intermedioAlto', 2026)).toBe(1.51)
    expect(getPublishedRate('1D', 4, 'verano', 'intermedioAlto', 2026)).toBe(1.49)
    expect(getPublishedRate('1E', 8, 'verano', 'basico', 2026)).toBe(0.848)
    expect(getPublishedRate('1F', 8, 'verano', 'intermedioAlto', 2026)).toBe(2.55)
    expect(getPublishedRate('1', 8, 'fuera', 'basico', 2026)).toBe(1.132)
    expect(getPublishedRate('1C', 1, 'verano', 'intermedioAlto', 2026)).toBeNull()
    expect(getPublishedRate('1C', 11, 'verano', 'intermedioAlto', 2026)).toBeNull()
    expect(getPublishedRate('1C', 7, 'verano', 'intermedioAlto', 2026)).toBe(1.505)
  })

  it('builds season block rows with cumulative allowances for the selected year', () => {
    const summer = getSeasonReference('1B', 7, 'verano', 2026)
    expect(summer.blocks.map((row) => row.key)).toEqual(['basico', 'intermedio', 'excedente'])
    expect(summer.blocks[0]?.cumulativeKwh).toBe(125)
    expect(summer.blocks[1]?.cumulativeKwh).toBe(225)
    expect(summer.blocks[2]?.cumulativeKwh).toBe(Number.POSITIVE_INFINITY)
  })

  it('exposes a 12-month matrix and snapshot metadata for the selected year', () => {
    const matrix = getMonthMatrix('1B', 'fuera', 2026)
    expect(matrix).toHaveLength(12)
    expect(matrix[0]?.rates.basico).toBeGreaterThan(0)
    expect(getDomesticTariffCodes(2026)).toEqual(['1', '1A', '1B', '1C', '1D', '1E', '1F'])
    expect(getSnapshotMeta(2026).year).toBe(2026)
    expect(getSnapshotMeta(2026).asOf).toBe(RATES_2026.asOf)
    expect(DAC_REGIONS).toHaveLength(6)
  })

  it('resolves published DAC months and falls back to the latest month when needed', () => {
    const published = RATES_2026.dac.map((row) => row.month)
    expect(getAvailableDacMonths(2026)).toEqual(published)
    expect(published.slice(0, 8)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    expect(resolveDefaultDacMonth(2026)).toBe(published.at(-1))
    expect(getDacRegion('central', 2026, 1)?.energySummer).toBe(6.653)
    expect(getDacRegion('central', 2026, 7)?.energySummer).toBe(6.713)
    expect(getDacRegion('central', 2026, 8)?.energySummer).toBe(6.63)
    expect(getDacRegion('baja-california', 2026, 8)?.energyNonSummer).toBe(5.536)
    expect(getDacRegions(2026)).toEqual(DAC_REGIONS)
  })

  it('derives overall last-check date and registered coverage range', () => {
    expect(getTariffDataStatus([2026])).toEqual({
      lastCheckedAsOf: RATES_2026.asOf,
      rangeStartISO: '2026-01-01',
      rangeEndISO: '2026-12-31',
    })
  })

  it('derives the coverage range from published DAC months', () => {
    expect(getDacTariffDataStatus([2026])).toEqual({
      lastCheckedAsOf: RATES_2026.asOf,
      rangeStartISO: '2026-01-01',
      rangeEndISO: lastDayOfMonthISO(2026, RATES_2026.dac.at(-1)!.month),
    })
  })
})

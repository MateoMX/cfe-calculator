import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseDacRates, parseDomesticRates } from './parseRates.ts'

const fixturesDir = path.join(import.meta.dirname, 'fixtures')

function fixture(name: string): string {
  return readFileSync(path.join(fixturesDir, name), 'utf8')
}

describe('parseDacRates', () => {
  it('reads both "6.- Cuotas aplicables" tables into six ordered regions', () => {
    const parsed = parseDacRates(fixture('dac-2026-12.html'), 12)
    expect(parsed).toEqual({
      month: 12,
      fixedCharge: 148.43,
      regions: [
        { regionId: 'baja-california', regionName: 'Baja California', energySummer: 6.648, energyNonSummer: 5.71 },
        { regionId: 'baja-california-sur', regionName: 'Baja California Sur', energySummer: 7.245, energyNonSummer: 5.71 },
        { regionId: 'noroeste', regionName: 'Noroeste', energySummer: 6.405, energyNonSummer: null },
        { regionId: 'norte-noreste', regionName: 'Norte y Noreste', energySummer: 6.24, energyNonSummer: null },
        { regionId: 'sur-peninsular', regionName: 'Sur y Peninsular', energySummer: 6.341, energyNonSummer: null },
        { regionId: 'central', regionName: 'Central', energySummer: 6.837, energyNonSummer: null },
      ],
    })
  })

  it('returns null for a month option whose tables are empty', () => {
    expect(parseDacRates(fixture('dac-2026-13-empty.html'), 13)).toBeNull()
  })
})

describe('parseDomesticRates', () => {
  it('reads a summer page with intermedio bajo/alto (1D, start April, July)', () => {
    expect(parseDomesticRates(fixture('tarifa1d-start4-07-verano.html'))).toEqual({
      season: 'verano',
      heading: '2.1',
      prices: { basico: 1.01, intermedioBajo: 1.171, intermedioAlto: 1.505, excedente: 4.016 },
      allowances: { basico: 175, intermedioBajo: 225, intermedioAlto: 200 },
    })
  })

  it('reads a non-summer page (1D, start April, December)', () => {
    expect(parseDomesticRates(fixture('tarifa1d-start4-12-fuera.html'))).toEqual({
      season: 'fuera',
      heading: '2.2',
      prices: { basico: 1.148, intermedio: 1.393, excedente: 4.08 },
      allowances: { basico: 75, intermedio: 125 },
    })
  })

  it('reads Tarifa 1, which has no season heading, as non-summer', () => {
    expect(parseDomesticRates(fixture('tarifa1-03.html'))).toEqual({
      season: 'fuera',
      heading: null,
      prices: { basico: 1.116, intermedio: 1.357, excedente: 3.968 },
      allowances: { basico: 75, intermedio: 65 },
    })
  })

  it('returns null when no consult month has been chosen', () => {
    expect(parseDomesticRates(fixture('dac-2026-get.html'))).toBeNull()
  })
})

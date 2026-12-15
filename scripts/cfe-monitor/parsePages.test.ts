import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  parseAgreementsPage,
  parseDacOficioMonthYear,
  parseDacPage,
  parseTfsbYear,
} from './parsePages.ts'

const fixturesDir = path.join(import.meta.dirname, 'fixtures')

function fixture(name: string): string {
  return readFileSync(path.join(fixturesDir, name), 'utf8')
}

describe('parseAgreementsPage', () => {
  it('extracts years and oficio links from the live agreements page', () => {
    const parsed = parseAgreementsPage(fixture('agreements-2026-12.html'))
    expect(parsed.yearSelectName).toContain('ddAnio')
    expect(parsed.years).toContain(2026)
    expect(parsed.oficios.map((item) => item.title)).toEqual(
      expect.arrayContaining([
        'Oficio SHCP 349-B-1-101 Tarifa DAC diciembre 2026',
        'Oficio SHCP 349-B-1-070 TFSB Domésticas y Factor de Ajuste 2026',
      ]),
    )
  })
})

describe('parseDacPage', () => {
  it('reads the month select and the DAC high-consumption limits (leaf rows only)', () => {
    const parsed = parseDacPage(fixture('dac-2026-get.html'))
    expect(parsed.monthSelectName).toContain('ddMes')
    expect(parsed.publishedMonths).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
    expect(parsed.dacLimits).toEqual([
      { tariffCode: '1', limitKwhMonth: 250 },
      { tariffCode: '1A', limitKwhMonth: 300 },
      { tariffCode: '1B', limitKwhMonth: 400 },
      { tariffCode: '1C', limitKwhMonth: 850 },
      { tariffCode: '1D', limitKwhMonth: 1000 },
      { tariffCode: '1E', limitKwhMonth: 2000 },
      { tariffCode: '1F', limitKwhMonth: 2500 },
    ])
  })
})

describe('oficio title helpers', () => {
  it('parses DAC month/year and TFSB year', () => {
    expect(parseDacOficioMonthYear('Oficio SHCP 349-B-1-080 Tarifa DAC agosto 2026')).toEqual({
      month: 8,
      year: 2026,
    })
    expect(
      parseTfsbYear('Oficio SHCP 349-B-1-070 TFSB Domésticas y Factor de Ajuste 2026'),
    ).toBe(2026)
  })
})

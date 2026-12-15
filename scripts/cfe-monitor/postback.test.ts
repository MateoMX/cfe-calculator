import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildPostbackForm, extractHiddenFields } from './postback.ts'

const fixturesDir = path.join(import.meta.dirname, 'fixtures')

function fixture(name: string): string {
  return readFileSync(path.join(fixturesDir, name), 'utf8')
}

const YEAR = 'ctl00$ContentPlaceHolder1$Fecha$ddAnio'
const MONTH = 'ctl00$ContentPlaceHolder1$Fecha1$ddMes'

describe('postback form', () => {
  it('extracts every hidden input, including the ASP.NET state fields', () => {
    const hidden = extractHiddenFields(fixture('dac-2026-get.html'))
    expect(Object.keys(hidden)).toEqual(
      expect.arrayContaining(['__VIEWSTATE', '__VIEWSTATEGENERATOR', '__EVENTVALIDATION']),
    )
    expect(hidden.__VIEWSTATE!.length).toBeGreaterThan(100)
    expect(hidden.__VIEWSTATEGENERATOR).toMatch(/^[0-9A-F]{8}$/)
    expect(hidden['ctl00$ContentPlaceHolder1$hdAnio']).toBe('2026')
  })

  it('posts the hidden fields, event target and select values', () => {
    const html = fixture('dac-2026-get.html')
    const form = new URLSearchParams(buildPostbackForm(html, MONTH, { [MONTH]: '12' }))
    expect(form.get('__EVENTTARGET')).toBe(MONTH)
    expect(form.get('__EVENTARGUMENT')).toBe('')
    expect(form.get('__VIEWSTATE')).toBe(extractHiddenFields(html).__VIEWSTATE)
    expect(form.get(YEAR)).toBe('2026')
    expect(form.get(MONTH)).toBe('12')
  })
})

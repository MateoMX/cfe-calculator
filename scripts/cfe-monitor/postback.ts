/** Pure helpers for ASP.NET WebForms postbacks (no network). */
import { load } from 'cheerio'

export interface SelectOption {
  value: string
  label: string
}

export interface SelectState {
  name: string
  options: SelectOption[]
  /** Value the browser would submit: the selected option, else the first one. */
  value: string
}

/** Every `<input type="hidden">` with a name, in document order. */
export function extractHiddenFields(html: string): Record<string, string> {
  const $ = load(html)
  const fields: Record<string, string> = {}
  $('input').each((_i, el) => {
    const type = ($(el).attr('type') ?? '').toLowerCase()
    const name = $(el).attr('name')
    if (type !== 'hidden' || !name) return
    fields[name] = $(el).attr('value') ?? ''
  })
  return fields
}

/** All `<select>` controls with their options and current value. */
export function extractSelects(html: string): SelectState[] {
  const $ = load(html)
  const selects: SelectState[] = []
  $('select').each((_i, el) => {
    const name = $(el).attr('name')
    if (!name) return
    const options: SelectOption[] = []
    let selected: string | undefined
    $(el)
      .find('option')
      .each((_j, opt) => {
        const value = $(opt).attr('value') ?? $(opt).text()
        options.push({ value, label: $(opt).text().replace(/\s+/g, ' ').trim() })
        if ($(opt).attr('selected') != null && selected == null) selected = value
      })
    selects.push({ name, options, value: selected ?? options[0]?.value ?? '' })
  })
  return selects
}

export function findSelect(selects: SelectState[], nameIncludes: string): SelectState | undefined {
  return selects.find((select) => select.name.includes(nameIncludes))
}

/**
 * Form body a browser would post when `eventTarget` changes: all hidden
 * fields and current select values from the previous response, overridden
 * by `values`.
 */
export function buildPostbackForm(
  html: string,
  eventTarget: string,
  values: Record<string, string>,
): string {
  const params = new URLSearchParams()
  const hidden = extractHiddenFields(html)
  hidden.__EVENTTARGET = eventTarget
  hidden.__EVENTARGUMENT = ''
  for (const [name, value] of Object.entries(hidden)) params.set(name, value)
  for (const select of extractSelects(html)) params.set(select.name, select.value)
  for (const [name, value] of Object.entries(values)) params.set(name, value)
  return params.toString()
}

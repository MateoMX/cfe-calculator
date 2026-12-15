import { formatDisplayDate } from '../domain/dates'
import type { MonthNumber, TariffSnapshotMeta } from '../domain/types'
import { translate, type MessageKey } from '../i18n/messages'
import type { RatesFileV1 } from './rates/schema'
import { DEFAULT_SOURCE_NAME, SNAPSHOT_SOURCE } from './tariffStructure'

interface NotesContext {
  year: number
  /** e.g. "17 de agosto de 2026". */
  asOfLabel: string
  /** e.g. "enero–agosto 2026"; null when no DAC month is published. */
  dacRangeLabel: string | null
}

interface MetaOverride {
  sourceName: string
  notes: (context: NotesContext) => string[]
}

const COMMON_NOTES = [
  'El verano local es de seis meses consecutivos a partir del mes de inicio fijado para la localidad.',
  'En periodos bimestrales mixtos, el consumo se reparte por días de verano y fuera de verano; cada fracción se cobra con los cupos mensuales oficiales de esa temporada (supuesto documentado; el Manual no detalla el reparto exacto del kWh agregado).',
]

const SUMMER_WINDOW_NOTE =
  'Verano doméstico: el portal publica cuotas de verano para febrero–octubre cuando el mes de inicio de verano cae en esa ventana (inicios oficiales 2–5). Enero, noviembre y diciembre no pueden ser verano con ese esquema.'

/** Hand-written source names and notes for specific years. */
const META_OVERRIDES: Record<number, MetaOverride> = {
  2026: {
    sourceName: 'CFE Tarifas Hogar / Oficios SHCP 349-B-1-070 y DAC mensuales',
    notes: ({ asOfLabel, dacRangeLabel }) => [
      `Última actualización: ${asOfLabel}. Las tarifas son correctas a esta fecha.`,
      `Los bloques mensuales y las cuotas domésticas 1–1F de 2026 provienen del Oficio SHCP 349-B-1-070 (TFSB / Factor de Ajuste). El ${asOfLabel} se descargaron del portal CFE las páginas Tarifa 1 y 1A–1F (12 meses; verano y fuera) y las seis regiones DAC.`,
      SUMMER_WINDOW_NOTE,
      `DAC: cuotas regionales oficiales mes a mes (${dacRangeLabel ?? 'sin meses publicados'}) del portal CFE / oficios SHCP. Se sincronizan automáticamente con el portal (npm run sync:cfe-rates); un mes entra solo cuando CFE publica sus tablas.`,
      ...COMMON_NOTES,
    ],
  },
}

function genericNotes({ year, asOfLabel, dacRangeLabel }: NotesContext): string[] {
  return [
    `Última actualización: ${asOfLabel}. Las tarifas son correctas a esta fecha.`,
    `Las cuotas domésticas 1–1F de ${year} se descargaron del portal CFE (Tarifa 1 y 1A–1F; verano y fuera de verano) el ${asOfLabel}.`,
    SUMMER_WINDOW_NOTE,
    dacRangeLabel
      ? `DAC: cuotas regionales oficiales mes a mes (${dacRangeLabel}) del portal CFE / oficios SHCP.`
      : `DAC: el portal CFE aún no publica cuotas regionales de ${year}.`,
    ...COMMON_NOTES,
  ]
}

function monthName(month: number): string {
  return translate('es', `dates.month.${month as MonthNumber}` as MessageKey)
}

/** "enero–agosto 2026" from the published DAC months, or null when none are published. */
export function dacRangeLabel(rates: RatesFileV1): string | null {
  const months = rates.dac.map((row) => row.month)
  if (months.length === 0) return null
  const first = Math.min(...months)
  const last = Math.max(...months)
  const range = first === last ? monthName(first) : `${monthName(first)}–${monthName(last)}`
  return `${range} ${rates.year}`
}

export function buildSnapshotMeta(rates: RatesFileV1): TariffSnapshotMeta {
  const override = META_OVERRIDES[rates.year]
  const context: NotesContext = {
    year: rates.year,
    asOfLabel: formatDisplayDate(rates.asOf, 'es'),
    dacRangeLabel: dacRangeLabel(rates),
  }
  return {
    asOf: rates.asOf,
    year: rates.year,
    sourceName: override?.sourceName ?? DEFAULT_SOURCE_NAME,
    ...SNAPSHOT_SOURCE,
    notes: (override?.notes ?? genericNotes)(context),
  }
}

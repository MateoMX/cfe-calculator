import type {
  DomesticTariffCode,
  DomesticTariffDefinition,
  MonthNumber,
  RateBlock,
  TariffSnapshotMeta,
} from '../domain/types'

/**
 * Structural tariff facts shared by every year: block allowances, DAC limits,
 * minimum summer temperatures and labels. Prices live in src/data/rates.
 */

export const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const satisfies readonly MonthNumber[]

export type DomesticCode = Exclude<DomesticTariffCode, 'DAC'>

export const DOMESTIC_CODES = ['1', '1A', '1B', '1C', '1D', '1E', '1F'] as const satisfies readonly DomesticCode[]

export type DomesticTariffStructure = Omit<DomesticTariffDefinition, 'monthlyRates'>

function blocks(
  items: Array<[RateBlock['key'], string, number]>,
): RateBlock[] {
  return items.map(([key, label, allowanceKwh]) => ({ key, label, allowanceKwh }))
}

export const DOMESTIC_TARIFF_STRUCTURE: Record<DomesticCode, DomesticTariffStructure> = {
  '1': {
    code: '1',
    name: 'Tarifa 1',
    minSummerTempC: null,
    dacLimitKwhMonth: 250,
    blocksBySeason: {
      verano: blocks([
        ['basico', 'Básico', 75],
        ['intermedio', 'Intermedio', 65],
        ['excedente', 'Excedente', Number.POSITIVE_INFINITY],
      ]),
      fuera: blocks([
        ['basico', 'Básico', 75],
        ['intermedio', 'Intermedio', 65],
        ['excedente', 'Excedente', Number.POSITIVE_INFINITY],
      ]),
    },
  },
  '1A': {
    code: '1A',
    name: 'Tarifa 1A',
    minSummerTempC: 25,
    dacLimitKwhMonth: 300,
    blocksBySeason: {
      verano: blocks([
        ['basico', 'Básico', 100],
        ['intermedio', 'Intermedio', 50],
        ['excedente', 'Excedente', Number.POSITIVE_INFINITY],
      ]),
      fuera: blocks([
        ['basico', 'Básico', 75],
        ['intermedio', 'Intermedio', 75],
        ['excedente', 'Excedente', Number.POSITIVE_INFINITY],
      ]),
    },
  },
  '1B': {
    code: '1B',
    name: 'Tarifa 1B',
    minSummerTempC: 28,
    dacLimitKwhMonth: 400,
    blocksBySeason: {
      verano: blocks([
        ['basico', 'Básico', 125],
        ['intermedio', 'Intermedio', 100],
        ['excedente', 'Excedente', Number.POSITIVE_INFINITY],
      ]),
      fuera: blocks([
        ['basico', 'Básico', 75],
        ['intermedio', 'Intermedio', 100],
        ['excedente', 'Excedente', Number.POSITIVE_INFINITY],
      ]),
    },
  },
  '1C': {
    code: '1C',
    name: 'Tarifa 1C',
    minSummerTempC: 30,
    dacLimitKwhMonth: 850,
    blocksBySeason: {
      verano: blocks([
        ['basico', 'Básico', 150],
        ['intermedioBajo', 'Intermedio bajo', 150],
        ['intermedioAlto', 'Intermedio alto', 150],
        ['excedente', 'Excedente', Number.POSITIVE_INFINITY],
      ]),
      fuera: blocks([
        ['basico', 'Básico', 75],
        ['intermedio', 'Intermedio', 100],
        ['excedente', 'Excedente', Number.POSITIVE_INFINITY],
      ]),
    },
  },
  '1D': {
    code: '1D',
    name: 'Tarifa 1D',
    minSummerTempC: 31,
    dacLimitKwhMonth: 1000,
    blocksBySeason: {
      verano: blocks([
        ['basico', 'Básico', 175],
        ['intermedioBajo', 'Intermedio bajo', 225],
        ['intermedioAlto', 'Intermedio alto', 200],
        ['excedente', 'Excedente', Number.POSITIVE_INFINITY],
      ]),
      fuera: blocks([
        ['basico', 'Básico', 75],
        ['intermedio', 'Intermedio', 125],
        ['excedente', 'Excedente', Number.POSITIVE_INFINITY],
      ]),
    },
  },
  '1E': {
    code: '1E',
    name: 'Tarifa 1E',
    minSummerTempC: 32,
    dacLimitKwhMonth: 2000,
    blocksBySeason: {
      verano: blocks([
        ['basico', 'Básico', 300],
        ['intermedioBajo', 'Intermedio bajo', 450],
        ['intermedioAlto', 'Intermedio alto', 150],
        ['excedente', 'Excedente', Number.POSITIVE_INFINITY],
      ]),
      fuera: blocks([
        ['basico', 'Básico', 75],
        ['intermedio', 'Intermedio', 125],
        ['excedente', 'Excedente', Number.POSITIVE_INFINITY],
      ]),
    },
  },
  '1F': {
    code: '1F',
    name: 'Tarifa 1F',
    minSummerTempC: 33,
    dacLimitKwhMonth: 2500,
    blocksBySeason: {
      verano: blocks([
        ['basico', 'Básico', 300],
        ['intermedioBajo', 'Intermedio bajo', 900],
        ['intermedioAlto', 'Intermedio alto', 1300],
        ['excedente', 'Excedente', Number.POSITIVE_INFINITY],
      ]),
      fuera: blocks([
        ['basico', 'Básico', 75],
        ['intermedio', 'Intermedio', 125],
        ['excedente', 'Excedente', Number.POSITIVE_INFINITY],
      ]),
    },
  },
}

export const IVA_RATE = 0.16
export const MONTHLY_MINIMUM_KWH = 25

export const TARIFF_OPTIONS = [
  { code: '1' as const, label: 'Tarifa 1' },
  { code: '1A' as const, label: 'Tarifa 1A' },
  { code: '1B' as const, label: 'Tarifa 1B' },
  { code: '1C' as const, label: 'Tarifa 1C' },
  { code: '1D' as const, label: 'Tarifa 1D' },
  { code: '1E' as const, label: 'Tarifa 1E' },
  { code: '1F' as const, label: 'Tarifa 1F' },
  { code: 'DAC' as const, label: 'Tarifa DAC (alto consumo)' },
]

/** Official links shared by every snapshot. */
export const SNAPSHOT_SOURCE: Omit<TariffSnapshotMeta, 'asOf' | 'year' | 'sourceName' | 'notes'> = {
  sourceUrl: 'https://app.cfe.mx/Aplicaciones/CCFE/Tarifas/TarifasCRECasa/',
  agreementsUrl:
    'https://app.cfe.mx/Aplicaciones/CCFE/Tarifas/TarifasCRECasa/Acuerdos/AcuerdosCasa.aspx',
  dacUrl:
    'https://app.cfe.mx/Aplicaciones/CCFE/Tarifas/TarifasCRECasa/Tarifas/TarifaDAC.aspx',
  manualUrl: 'http://www.diputados.gob.mx/LeyesBiblio/regla/n365.pdf',
}

export const DEFAULT_SOURCE_NAME = 'CFE Tarifas Hogar / Oficios SHCP y DAC mensuales'

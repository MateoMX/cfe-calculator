import type {
  DacMonthSchedule,
  DacRegionRates,
  DomesticTariffDefinition,
  TariffSnapshotMeta,
} from '../domain/types'
import { buildTariffSnapshot } from './buildSnapshot'
import { RATE_FILES } from './rates'
import { RATES_2026 } from './rates/rates-2026'
import type { DomesticCode } from './tariffStructure'

/**
 * 2026 snapshot, kept as named exports for existing imports. Prices come from
 * the generated src/data/rates/rates-2026.ts; structure from tariffStructure.ts.
 */
const SNAPSHOT_2026 = buildTariffSnapshot(RATES_2026, RATE_FILES)

export const TARIFF_SNAPSHOT_META: TariffSnapshotMeta = SNAPSHOT_2026.meta

export const DOMESTIC_TARIFFS: Record<DomesticCode, DomesticTariffDefinition> =
  SNAPSHOT_2026.domesticTariffs

/** Official monthly DAC schedules published for 2026. */
export const DAC_MONTHLY_SCHEDULES: DacMonthSchedule[] = SNAPSHOT_2026.dacMonthlySchedules

/** Latest published DAC month in this snapshot. */
export const DAC_REGIONS: DacRegionRates[] = SNAPSHOT_2026.dacRegions

export { IVA_RATE, MONTHLY_MINIMUM_KWH, TARIFF_OPTIONS } from './tariffStructure'

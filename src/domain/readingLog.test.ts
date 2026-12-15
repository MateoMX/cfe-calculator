import { describe, expect, it } from 'vitest'
import { estimateBill } from './estimate'
import {
  buildPeriodProgress,
  checkReadingEdit,
  createReadingLog,
  periodKeyFor,
  pruneReadingLogs,
  removeReading,
  replaceReading,
  upsertReading,
  type ReadingLog,
} from './readingLog'
import type { CalculatorInput, FullEstimate } from './types'

const baseInput: CalculatorInput = {
  tariffCode: '1B',
  summerStartMonth: 4,
  billingCycle: 'bimestral',
  previousReading: 12000,
  currentReading: 12650,
  previousCutoffDate: '2026-10-25',
  currentReadingDate: '2026-12-14',
  nextCutoffDate: '2026-12-24',
  optionalOtherCharges: 0,
  dacRegionId: 'central',
  historicalPeriodKwh: [null, null, null, null, null, null],
}

function estimateFor(input: CalculatorInput): FullEstimate {
  const result = estimateBill(input, 'es')
  if (!result.estimate) throw new Error(result.issues.map((issue) => issue.message).join('; '))
  return result.estimate
}

function logWith(entries: Array<[string, number]>): ReadingLog {
  return entries.reduce(
    (log, [date, reading]) => upsertReading(log, { date, reading }),
    createReadingLog(baseInput),
  )
}

describe('reading log', () => {
  it('builds the period key from cutoff, reading and cycle', () => {
    expect(periodKeyFor(baseInput)).toBe('2026-10-25|12000|bimestral')
    expect(createReadingLog(baseInput).periodKey).toBe('2026-10-25|12000|bimestral')
  })

  it('keeps entries sorted by date and replaces an entry with the same date', () => {
    let log = logWith([
      ['2026-12-01', 12450],
      ['2026-11-15', 12300],
    ])
    expect(log.entries.map((entry) => entry.date)).toEqual(['2026-11-15', '2026-12-01'])

    log = upsertReading(log, { date: '2026-12-01', reading: 12400 })
    expect(log.entries).toEqual([
      { date: '2026-11-15', reading: 12300 },
      { date: '2026-12-01', reading: 12400 },
    ])

    log = removeReading(log, '2026-11-15')
    expect(log.entries).toEqual([{ date: '2026-12-01', reading: 12400 }])
  })

  it('rejects readings that would make the meter run backwards', () => {
    const log = logWith([
      ['2026-11-15', 12300],
      ['2026-12-01', 12450],
    ])
    // Below the period's previous reading.
    expect(upsertReading(log, { date: '2026-11-01', reading: 11999 })).toBe(log)
    // Lower than an earlier-dated entry.
    expect(upsertReading(log, { date: '2026-11-20', reading: 12250 })).toBe(log)
    // Higher than a later-dated entry.
    expect(upsertReading(log, { date: '2026-11-10', reading: 12350 })).toBe(log)
    // In between is fine.
    expect(upsertReading(log, { date: '2026-11-20', reading: 12350 }).entries).toHaveLength(3)
  })

  it('validates manually added and edited readings', () => {
    const log = logWith([
      ['2026-11-15', 12300],
      ['2026-12-01', 12450],
    ])
    const add = { maxDate: '2026-12-14' }
    expect(checkReadingEdit(log, { date: '2026-11-05', reading: 12100 }, add)).toBeNull()
    expect(checkReadingEdit(log, { date: '', reading: 12100 }, add)).toBe('invalidDate')
    expect(checkReadingEdit(log, { date: '2026-10-25', reading: 12100 }, add)).toBe('dateOutOfRange')
    expect(checkReadingEdit(log, { date: '2026-12-15', reading: 12500 }, add)).toBe('dateOutOfRange')
    expect(checkReadingEdit(log, { date: '2026-11-15', reading: 12300 }, add)).toBe('duplicateDate')
    expect(checkReadingEdit(log, { date: '2026-11-05', reading: Number.NaN }, add)).toBe('invalidReading')
    expect(checkReadingEdit(log, { date: '2026-11-05', reading: 11900 }, add)).toBe('belowPrevious')
    expect(checkReadingEdit(log, { date: '2026-11-20', reading: 12500 }, add)).toBe('outOfOrder')

    // Editing an entry may keep or move its own date and ignores its old value.
    const edit = { maxDate: '2026-12-14', replacingDate: '2026-11-15' }
    expect(checkReadingEdit(log, { date: '2026-11-15', reading: 12200 }, edit)).toBeNull()
    expect(checkReadingEdit(log, { date: '2026-11-20', reading: 12440 }, edit)).toBeNull()
    expect(checkReadingEdit(log, { date: '2026-12-01', reading: 12440 }, edit)).toBe('duplicateDate')
  })

  it('replaces a reading, moving it to a new date when asked', () => {
    const log = logWith([
      ['2026-11-15', 12300],
      ['2026-12-01', 12450],
    ])
    expect(replaceReading(log, '2026-11-15', { date: '2026-11-20', reading: 12320 }).entries).toEqual([
      { date: '2026-11-20', reading: 12320 },
      { date: '2026-12-01', reading: 12450 },
    ])
    // A replacement that would run the meter backwards leaves the log untouched.
    expect(replaceReading(log, '2026-11-15', { date: '2026-11-15', reading: 12500 })).toBe(log)
    expect(replaceReading(log, '2026-11-15', { date: '2026-11-15', reading: 12300 })).toBe(log)
  })

  it('builds progress for three readings with interval paces, trend and 1B thresholds', () => {
    const estimate = estimateFor(baseInput)
    const progress = buildPeriodProgress(
      estimate,
      logWith([
        ['2026-11-15', 12300],
        ['2026-12-01', 12450],
        ['2026-12-14', 12650],
      ]),
    )

    expect(progress.billingDays).toBe(60)
    expect(progress.elapsedDays).toBe(50)
    expect(progress.points.map((point) => point.dayIndex)).toEqual([0, 21, 37, 50])
    expect(progress.points.map((point) => point.cumulativeKwh)).toEqual([0, 300, 450, 650])
    expect(progress.points.map((point) => point.intervalKwh)).toEqual([0, 300, 150, 200])
    expect(progress.points.map((point) => point.intervalDailyKwh)).toEqual([
      null,
      14.29,
      9.38,
      15.38,
    ])

    expect(progress.overallDailyKwh).toBe(13)
    expect(progress.latestIntervalDailyKwh).toBe(15.38)
    // Earlier intervals: 450 kWh / 37 days ≈ 12.16 kWh/day → latest is ~26% higher.
    expect(progress.earlierDailyKwh).toBeCloseTo(12.16, 2)
    expect(progress.trend).toBe('rising')
    expect(progress.trendChange).toBeCloseTo(0.265, 2)

    expect(progress.projectedKwh).toBe(780)
    expect(progress.projectedKwhAtRecentPace).toBe(Math.round(650 + 15.38 * 10))

    const blocks = progress.thresholds.filter((item) => item.kind === 'block')
    expect(blocks.map((item) => item.kwh)).toEqual([150, 350])
    expect(blocks.map((item) => item.key)).toEqual(['basico', 'intermedio'])
    expect(progress.thresholds.find((item) => item.kind === 'dac')?.kwh).toBe(800)
    expect(progress.projectedBand).toMatchObject({ kind: 'above', label: blocks[1]!.label })
  })

  it('classifies a steady and a falling pace', () => {
    const estimate = estimateFor(baseInput)
    const steady = buildPeriodProgress(
      estimate,
      logWith([
        ['2026-11-04', 12100],
        ['2026-11-14', 12205],
      ]),
    )
    expect(steady.trend).toBe('steady')

    const falling = buildPeriodProgress(
      estimate,
      logWith([
        ['2026-11-04', 12200],
        ['2026-11-14', 12300],
      ]),
    )
    expect(falling.trend).toBe('falling')
  })

  it('handles an empty log and ignores entries after the current reading date', () => {
    const estimate = estimateFor({ ...baseInput, currentReadingDate: '2026-12-01', currentReading: 12450 })
    const empty = buildPeriodProgress(estimate, createReadingLog(baseInput))
    expect(empty.points).toHaveLength(1)
    expect(empty.points[0]).toMatchObject({ dayIndex: 0, cumulativeKwh: 0 })
    expect(empty.elapsedDays).toBe(0)
    expect(empty.overallDailyKwh).toBe(0)
    expect(empty.latestIntervalDailyKwh).toBeNull()
    expect(empty.trend).toBeNull()
    expect(empty.projectedKwh).toBe(0)
    expect(empty.projectedKwhAtRecentPace).toBeNull()
    expect(empty.projectedBand).toBeNull()

    const withFuture = buildPeriodProgress(
      estimate,
      logWith([
        ['2026-11-15', 12300],
        ['2026-12-14', 12650],
      ]),
    )
    expect(withFuture.points.map((point) => point.date)).toEqual(['2026-10-25', '2026-11-15'])
    expect(withFuture.trend).toBeNull()
  })

  it('has no block thresholds for DAC', () => {
    const estimate = estimateFor({ ...baseInput, tariffCode: 'DAC' })
    const progress = buildPeriodProgress(estimate, logWith([['2026-12-14', 12650]]))
    expect(progress.thresholds).toEqual([])
    expect(progress.projectedBand).toBeNull()
  })

  it('keeps the six most recent periods', () => {
    const logs = Object.fromEntries(
      Array.from({ length: 8 }, (_, index) => {
        const log = createReadingLog({
          ...baseInput,
          previousCutoffDate: `2026-0${index + 1}-01`,
        })
        return [log.periodKey, log]
      }),
    )
    const pruned = pruneReadingLogs(logs, 6)
    expect(Object.values(pruned).map((log) => log.previousCutoffDate).sort()).toEqual([
      '2026-03-01',
      '2026-04-01',
      '2026-05-01',
      '2026-06-01',
      '2026-07-01',
      '2026-08-01',
    ])
  })
})

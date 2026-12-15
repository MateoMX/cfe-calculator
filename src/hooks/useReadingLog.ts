import { useCallback, useState } from 'react'
import {
  createReadingLog,
  isReadingLog,
  periodKeyFor,
  pruneReadingLogs,
  removeReading as removeLogReading,
  replaceReading,
  type ReadingEntry,
  upsertReading,
  type PeriodKeyInput,
  type ReadingLog,
} from '../domain/readingLog'
import type { CalculatorInput } from '../domain/types'

export const READINGS_STORAGE_KEY = 'cfe-calculator.readings.v1'
export const MAX_STORED_PERIODS = 6

type LogMap = Record<string, ReadingLog>

function readStoredLogs(): LogMap {
  try {
    const stored = window.localStorage.getItem(READINGS_STORAGE_KEY)
    if (!stored) return {}
    const parsed = JSON.parse(stored) as unknown
    if (!parsed || typeof parsed !== 'object') return {}
    const logs: LogMap = {}
    for (const value of Object.values(parsed as Record<string, unknown>)) {
      if (isReadingLog(value)) logs[value.periodKey] = value
    }
    return logs
  } catch {
    return {}
  }
}

function writeStoredLogs(logs: LogMap) {
  try {
    window.localStorage.setItem(READINGS_STORAGE_KEY, JSON.stringify(logs))
  } catch {
    // Progress tracking is optional when browser storage is unavailable.
  }
}

export interface ReadingLogApi {
  /** Log for the active period, or null when no period is active or nothing was recorded. */
  log: ReadingLog | null
  /** Upsert the input's current reading into the log for the input's own period. */
  recordReading: (input: CalculatorInput) => void
  /**
   * Add a reading to the active period's log, or replace the one at
   * `replacingDate` (the date may change). Callers validate with checkReadingEdit.
   */
  saveReading: (entry: ReadingEntry, replacingDate?: string) => void
  removeReading: (date: string) => void
  clearLog: () => void
}

/**
 * Meter readings recorded per billing period, persisted in localStorage.
 * `activePeriod` selects which period's log is exposed (normally the input of the
 * latest estimate).
 */
export function useReadingLog(activePeriod: PeriodKeyInput | null): ReadingLogApi {
  const [logs, setLogs] = useState<LogMap>(readStoredLogs)
  const activeKey = activePeriod ? periodKeyFor(activePeriod) : null

  const update = useCallback((updater: (current: LogMap) => LogMap) => {
    setLogs((current) => {
      const next = updater(current)
      if (next === current) return current
      writeStoredLogs(next)
      return next
    })
  }, [])

  const recordReading = useCallback(
    (input: CalculatorInput) => {
      const key = periodKeyFor(input)
      update((current) => {
        const existing = current[key] ?? createReadingLog(input)
        const nextLog = upsertReading(existing, {
          date: input.currentReadingDate,
          reading: input.currentReading,
        })
        if (nextLog === existing) return current
        return pruneReadingLogs({ ...current, [key]: nextLog }, MAX_STORED_PERIODS)
      })
    },
    [update],
  )

  const saveReading = useCallback(
    (entry: ReadingEntry, replacingDate?: string) => {
      if (!activeKey || !activePeriod) return
      update((current) => {
        const existing = current[activeKey] ?? createReadingLog(activePeriod)
        const nextLog =
          replacingDate != null
            ? replaceReading(existing, replacingDate, entry)
            : upsertReading(existing, entry)
        if (nextLog === existing) return current
        return pruneReadingLogs({ ...current, [activeKey]: nextLog }, MAX_STORED_PERIODS)
      })
    },
    [activeKey, activePeriod, update],
  )

  const removeReading = useCallback(
    (date: string) => {
      if (!activeKey) return
      update((current) => {
        const existing = current[activeKey]
        if (!existing) return current
        const nextLog = removeLogReading(existing, date)
        if (nextLog === existing) return current
        return { ...current, [activeKey]: nextLog }
      })
    },
    [activeKey, update],
  )

  const clearLog = useCallback(() => {
    if (!activeKey) return
    update((current) => {
      if (!current[activeKey]) return current
      const next = { ...current }
      delete next[activeKey]
      return next
    })
  }, [activeKey, update])

  return {
    log: activeKey ? (logs[activeKey] ?? null) : null,
    recordReading,
    saveReading,
    removeReading,
    clearLog,
  }
}

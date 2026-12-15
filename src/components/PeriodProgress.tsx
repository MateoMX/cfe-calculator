import { useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  addDays,
  calendarDaysBetween,
  formatDisplayDate,
  parseISODate,
  todayISO,
} from '../domain/dates'
import {
  buildPeriodProgress,
  checkReadingEdit,
  type PeriodProgress as PeriodProgressData,
  type PeriodThreshold,
  type ReadingEntry,
  type ReadingEditError,
  type ReadingLog,
} from '../domain/readingLog'
import type { FullEstimate } from '../domain/types'
import { formatKwh, intlLocale, useI18n, type Language } from '../i18n'
import './PeriodProgress.css'

interface Props {
  estimate: FullEstimate
  log: ReadingLog
  /** Add a reading, or replace the one at `replacingDate` (its date may change). */
  onSaveReading: (entry: ReadingEntry, replacingDate?: string) => void
  onRemoveReading: (date: string) => void
  onClearReadings: () => void
}

/** Show the recent-pace projection only when it differs from the overall one by more than this. */
const RECENT_PACE_MIN_DIFFERENCE = 0.1
/** Include the next threshold above the data when it is within this fraction of the top. */
const NEXT_THRESHOLD_WINDOW = 0.25

function shortDate(iso: string, language: Language): string {
  return new Intl.DateTimeFormat(intlLocale(language), {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(parseISODate(iso))
}

function niceStep(range: number, targetTicks: number): number {
  const raw = range / Math.max(1, targetTicks)
  const magnitude = 10 ** Math.floor(Math.log10(raw))
  const normalized = raw / magnitude
  const nice = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10
  return nice * magnitude
}

function thresholdClass(threshold: PeriodThreshold): string {
  if (threshold.kind === 'dac') return 'period-threshold--dac'
  if (threshold.kind === 'subsidized') return 'period-threshold--intermedio'
  if (threshold.key === 'basico') return 'period-threshold--basico'
  if (threshold.key === 'intermedioAlto') return 'period-threshold--intermedio-alto'
  return 'period-threshold--intermedio'
}

function useElementWidth(fallback: number) {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(fallback)

  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const measure = () => {
      const next = Math.round(element.getBoundingClientRect().width)
      if (next > 0) setWidth(next)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  return [ref, width] as const
}

function ProgressChart({ progress }: { progress: PeriodProgressData }) {
  const { language, t } = useI18n()
  const [containerRef, width] = useElementWidth(600)
  const narrow = width < 480
  const height = narrow ? 220 : 260
  const margin = { top: 18, right: 14, bottom: 34, left: narrow ? 40 : 48 }
  const plotWidth = Math.max(10, width - margin.left - margin.right)
  const plotHeight = height - margin.top - margin.bottom

  const { points, billingDays } = progress
  const last = points[points.length - 1]!
  const showRecent =
    progress.projectedKwhAtRecentPace != null &&
    progress.projectedKwh > 0 &&
    Math.abs(progress.projectedKwhAtRecentPace - progress.projectedKwh) / progress.projectedKwh >
      RECENT_PACE_MIN_DIFFERENCE

  const dataTop = Math.max(
    last.cumulativeKwh,
    progress.projectedKwh,
    showRecent ? (progress.projectedKwhAtRecentPace ?? 0) : 0,
    1,
  )
  const visibleThresholds = progress.thresholds.filter((item) => item.kwh <= dataTop)
  const nextAbove = progress.thresholds.find((item) => item.kwh > dataTop)
  if (nextAbove && nextAbove.kwh <= dataTop * (1 + NEXT_THRESHOLD_WINDOW)) {
    visibleThresholds.push(nextAbove)
  }
  const top = Math.max(dataTop, ...visibleThresholds.map((item) => item.kwh))
  const yStep = niceStep(top, narrow ? 4 : 5)
  const yMax = Math.ceil((top * 1.06) / yStep) * yStep
  const yTicks = Array.from({ length: Math.floor(yMax / yStep) + 1 }, (_, i) => i * yStep)

  const xStep = billingDays > 40 ? (narrow ? 15 : 10) : narrow ? 10 : 5
  const xTicks: number[] = []
  for (let day = 0; day < billingDays; day += xStep) {
    if (billingDays - day >= xStep / 2) xTicks.push(day)
  }
  xTicks.push(billingDays)

  const x = (day: number) => margin.left + (Math.min(Math.max(day, 0), billingDays) / billingDays) * plotWidth
  const y = (kwh: number) => margin.top + plotHeight - (kwh / yMax) * plotHeight

  const todayIndex = calendarDaysBetween(points[0]!.date, todayISO())
  const showToday = todayIndex >= 0 && todayIndex <= billingDays

  const actualPath = points
    .map((point, index) => `${index === 0 ? 'M' : 'L'}${x(point.dayIndex)},${y(point.cumulativeKwh)}`)
    .join(' ')

  const thresholdLabel = (item: PeriodThreshold) =>
    item.kind === 'dac'
      ? t('progress.dacLimit')
      : item.kind === 'subsidized'
        ? t('progress.subsidized')
        : item.label

  let lastLabelY = Number.POSITIVE_INFINITY
  const thresholdMarks = visibleThresholds
    .sort((a, b) => a.kwh - b.kwh)
    .map((item) => {
      const lineY = y(item.kwh)
      const labelY = lineY - 4
      const showLabel = lastLabelY - labelY >= 12
      if (showLabel) lastLabelY = labelY
      return { item, lineY, labelY, showLabel }
    })

  const kwh = (value: number) => formatKwh(value, language, 0)
  const ariaLabel = t('progress.chartLabel', {
    kwh: kwh(last.cumulativeKwh),
    days: last.dayIndex,
    total: billingDays,
    projected: kwh(progress.projectedKwh),
  })

  return (
    <div className="period-chart" ref={containerRef}>
      <svg
        role="img"
        aria-label={ariaLabel}
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        className="period-chart-svg"
      >
        <g className="period-grid" aria-hidden="true">
          {yTicks.map((tick) => (
            <g key={`y-${tick}`}>
              <line x1={margin.left} x2={margin.left + plotWidth} y1={y(tick)} y2={y(tick)} />
              <text x={margin.left - 6} y={y(tick)} dy="0.32em" textAnchor="end">
                {kwh(tick)}
              </text>
            </g>
          ))}
          {xTicks.map((tick) => (
            <text key={`x-${tick}`} x={x(tick)} y={margin.top + plotHeight + 16} textAnchor="middle">
              {tick}
            </text>
          ))}
          <text
            className="period-axis-title"
            x={margin.left + plotWidth}
            y={height - 2}
            textAnchor="end"
          >
            {t('progress.axisDays')}
          </text>
          <text className="period-axis-title" x={margin.left - 6} y={10} textAnchor="end">
            kWh
          </text>
        </g>

        <g aria-hidden="true">
          {thresholdMarks.map(({ item, lineY, labelY, showLabel }) => (
            <g key={`${item.kind}-${item.key}`} className={`period-threshold ${thresholdClass(item)}`}>
              <line x1={margin.left} x2={margin.left + plotWidth} y1={lineY} y2={lineY} />
              {showLabel && (
                <text x={margin.left + 4} y={labelY}>
                  {thresholdLabel(item)} · {kwh(item.kwh)}
                </text>
              )}
            </g>
          ))}
        </g>

        {showToday && (
          <g className="period-today" aria-hidden="true">
            <line x1={x(todayIndex)} x2={x(todayIndex)} y1={margin.top} y2={margin.top + plotHeight} />
            <text
              x={x(todayIndex)}
              y={margin.top - 6}
              textAnchor={todayIndex > billingDays * 0.85 ? 'end' : 'middle'}
            >
              {t('progress.today')}
            </text>
          </g>
        )}

        <g aria-hidden="true">
          {showRecent && progress.projectedKwhAtRecentPace != null && (
            <line
              className="period-projection period-projection--recent"
              x1={x(last.dayIndex)}
              y1={y(last.cumulativeKwh)}
              x2={x(billingDays)}
              y2={y(progress.projectedKwhAtRecentPace)}
            />
          )}
          <line
            className="period-projection"
            x1={x(last.dayIndex)}
            y1={y(last.cumulativeKwh)}
            x2={x(billingDays)}
            y2={y(progress.projectedKwh)}
          />
          <circle
            className="period-projection-end"
            cx={x(billingDays)}
            cy={y(progress.projectedKwh)}
            r={3.5}
          />
          <path className="period-actual" d={actualPath} />
          {points.map((point) => (
            <circle
              key={point.date}
              className="period-dot"
              cx={x(point.dayIndex)}
              cy={y(point.cumulativeKwh)}
              r={point.dayIndex === 0 ? 3.5 : 4.5}
            />
          ))}
        </g>
      </svg>
      <ul className="period-legend">
        <li className="period-legend-item period-legend-item--actual">{t('progress.legendActual')}</li>
        <li className="period-legend-item period-legend-item--projection">
          {t('progress.legendProjection')} · {kwh(progress.projectedKwh)} kWh
        </li>
        {showRecent && progress.projectedKwhAtRecentPace != null && (
          <li className="period-legend-item period-legend-item--recent">
            {t('progress.legendRecent')} · {kwh(progress.projectedKwhAtRecentPace)} kWh
          </li>
        )}
      </ul>
    </div>
  )
}

function TrendSummary({ progress }: { progress: PeriodProgressData }) {
  const { language, t } = useI18n()
  const sentences: string[] = []
  const pace = (value: number) => formatKwh(value, language, 1)

  if (progress.trend && progress.latestIntervalDailyKwh != null && progress.earlierDailyKwh != null) {
    const params = {
      recent: pace(progress.latestIntervalDailyKwh),
      earlier: pace(progress.earlierDailyKwh),
      percent: Math.round(Math.abs(progress.trendChange ?? 0) * 100),
    }
    sentences.push(
      progress.trend === 'rising'
        ? t('progress.trendRising', params)
        : progress.trend === 'falling'
          ? t('progress.trendFalling', params)
          : t('progress.trendSteady', params),
    )
  }

  const projected = formatKwh(progress.projectedKwh, language, 0)
  const band = progress.projectedBand
  if (!band) {
    sentences.push(t('progress.projectionPlain', { kwh: projected }))
  } else {
    const blockThresholds = progress.thresholds.filter((item) => item.kind !== 'dac')
    const limit = formatKwh(blockThresholds[blockThresholds.length - 1]?.kwh ?? 0, language, 0)
    if (band.thresholdKind === 'subsidized') {
      sentences.push(
        band.kind === 'within'
          ? t('progress.projectionSubsidizedWithin', { kwh: projected })
          : t('progress.projectionSubsidizedAbove', { kwh: projected, limit }),
      )
    } else {
      sentences.push(
        band.kind === 'within'
          ? t('progress.projectionWithin', { kwh: projected, block: band.label })
          : t('progress.projectionAbove', { kwh: projected, block: band.label, limit }),
      )
    }
  }

  return <p className="period-trend">{sentences.join(' ')}</p>
}

type EditTarget = { mode: 'add' } | { mode: 'edit'; date: string }

const EDIT_ERROR_KEYS = {
  invalidDate: 'progress.errorInvalidDate',
  dateOutOfRange: 'progress.errorDateOutOfRange',
  duplicateDate: 'progress.errorDuplicateDate',
  invalidReading: 'progress.errorInvalidReading',
  belowPrevious: 'progress.errorBelowPrevious',
  outOfOrder: 'progress.errorOutOfOrder',
} as const satisfies Record<ReadingEditError, string>

/** Small inline form to add a reading or correct an existing one. */
function ReadingEditor({
  log,
  target,
  maxDate,
  onSave,
  onCancel,
}: {
  log: ReadingLog
  target: EditTarget
  maxDate: string
  onSave: (entry: ReadingEntry, replacingDate?: string) => void
  onCancel: () => void
}) {
  const { language, t } = useI18n()
  const titleId = useId()
  const dateId = useId()
  const readingId = useId()
  const errorId = useId()
  const existing =
    target.mode === 'edit' ? log.entries.find((item) => item.date === target.date) : undefined
  const minDate = addDays(log.previousCutoffDate, 1)
  const [date, setDate] = useState(existing?.date ?? '')
  const [reading, setReading] = useState(existing ? String(existing.reading) : '')
  const [error, setError] = useState<ReadingEditError | null>(null)

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const entry = { date, reading: reading.trim() === '' ? Number.NaN : Number(reading) }
    const replacingDate = target.mode === 'edit' ? target.date : undefined
    const problem = checkReadingEdit(log, entry, { replacingDate, maxDate })
    if (problem) {
      setError(problem)
      return
    }
    onSave(entry, replacingDate)
  }

  const errorMessage =
    error &&
    t(EDIT_ERROR_KEYS[error], {
      min: formatDisplayDate(minDate, language),
      max: formatDisplayDate(maxDate, language),
      previous: formatKwh(log.previousReading, language, 0),
    })

  return (
    <form className="period-editor" aria-labelledby={titleId} onSubmit={submit} noValidate>
      <h4 id={titleId} className="period-editor-title">
        {target.mode === 'edit'
          ? t('progress.editTitle', { date: formatDisplayDate(target.date, language) })
          : t('progress.addTitle')}
      </h4>
      <div className="period-editor-fields">
        <label htmlFor={dateId}>
          {t('progress.colDate')}
          <input
            id={dateId}
            type="date"
            value={date}
            min={minDate}
            max={maxDate}
            required
            aria-invalid={error === 'invalidDate' || error === 'dateOutOfRange' || error === 'duplicateDate'}
            aria-describedby={error ? errorId : undefined}
            onChange={(event) => {
              setDate(event.target.value)
              setError(null)
            }}
          />
        </label>
        <label htmlFor={readingId}>
          {t('progress.readingLabel')}
          <input
            id={readingId}
            type="number"
            inputMode="numeric"
            min={log.previousReading}
            step="any"
            value={reading}
            required
            aria-invalid={error === 'invalidReading' || error === 'belowPrevious' || error === 'outOfOrder'}
            aria-describedby={error ? errorId : undefined}
            onChange={(event) => {
              setReading(event.target.value)
              setError(null)
            }}
          />
        </label>
      </div>
      {errorMessage && (
        <p id={errorId} className="error period-editor-error" role="alert">
          {errorMessage}
        </p>
      )}
      <div className="period-editor-actions">
        <button type="button" className="period-clear" onClick={onCancel}>
          {t('progress.cancel')}
        </button>
        <button type="submit" className="period-save">
          {t('progress.save')}
        </button>
      </div>
    </form>
  )
}

export function PeriodProgress({
  estimate,
  log,
  onSaveReading,
  onRemoveReading,
  onClearReadings,
}: Props) {
  const { language, t } = useI18n()
  const titleId = useId()
  const progress = useMemo(() => buildPeriodProgress(estimate, log), [estimate, log])
  const readings = progress.points.slice(1)
  const [editing, setEditing] = useState<EditTarget | null>(null)
  const maxDate = estimate.input.currentReadingDate

  if (readings.length === 0) return null

  const editor = editing ? (
    <ReadingEditor
      key={editing.mode === 'edit' ? `edit-${editing.date}` : 'add'}
      log={log}
      target={editing}
      maxDate={maxDate}
      onSave={(entry, replacingDate) => {
        onSaveReading(entry, replacingDate)
        setEditing(null)
      }}
      onCancel={() => setEditing(null)}
    />
  ) : (
    <button type="button" className="period-add" onClick={() => setEditing({ mode: 'add' })}>
      <span aria-hidden="true">+</span> {t('progress.addReading')}
    </button>
  )

  if (readings.length === 1) {
    const only = readings[0]!
    return (
      <section className="period-progress period-progress--hint" aria-labelledby={titleId}>
        <h3 id={titleId}>{t('progress.title')}</h3>
        <p>{t('progress.hint')}</p>
        <p className="period-progress-meta">
          {t('progress.savedReading', {
            reading: formatKwh(only.reading, language, 0),
            date: formatDisplayDate(only.date, language),
          })}{' '}
          {t('progress.privacy')}
        </p>
        {editor}
      </section>
    )
  }

  const kwh1 = (value: number) => formatKwh(value, language, 1)

  return (
    <section className="period-progress" aria-labelledby={titleId}>
      <h3 id={titleId}>{t('progress.title')}</h3>
      <TrendSummary progress={progress} />
      <ProgressChart progress={progress} />

      <h4 className="period-list-title">{t('progress.listTitle')}</h4>
      <table className="period-readings">
        <thead>
          <tr>
            <th scope="col">{t('progress.colDate')}</th>
            <th scope="col">{t('progress.colReading')}</th>
            <th scope="col">{t('progress.colInterval')}</th>
            <th scope="col">{t('progress.colDaily')}</th>
            <th scope="col">
              <span className="visually-hidden">{t('progress.colActions')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr className="period-readings-cutoff">
            <td>
              {shortDate(progress.points[0]!.date, language)}
              <small>{t('progress.cutoffRow')}</small>
            </td>
            <td>{formatKwh(progress.points[0]!.reading, language, 0)}</td>
            <td>—</td>
            <td>—</td>
            <td />
          </tr>
          {readings.map((point) => (
            <tr
              key={point.date}
              className={
                editing?.mode === 'edit' && editing.date === point.date
                  ? 'period-readings-row--editing'
                  : undefined
              }
            >
              <td>{shortDate(point.date, language)}</td>
              <td>{formatKwh(point.reading, language, 0)}</td>
              <td>{formatKwh(point.intervalKwh, language, 0)}</td>
              <td>{point.intervalDailyKwh != null ? kwh1(point.intervalDailyKwh) : '—'}</td>
              <td className="period-row-actions">
                <button
                  type="button"
                  className="period-row-button period-edit"
                  aria-label={t('progress.edit', {
                    date: formatDisplayDate(point.date, language),
                  })}
                  title={t('progress.edit', { date: formatDisplayDate(point.date, language) })}
                  aria-pressed={editing?.mode === 'edit' && editing.date === point.date}
                  onClick={() => setEditing({ mode: 'edit', date: point.date })}
                >
                  <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false">
                    <path
                      d="M12.8 4.2l3 3L7.5 15.5l-3.6.6.6-3.6z M11.2 5.8l3 3"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinejoin="round"
                      strokeLinecap="round"
                    />
                  </svg>
                </button>
                <button
                  type="button"
                  className="period-row-button period-remove"
                  aria-label={t('progress.remove', {
                    date: formatDisplayDate(point.date, language),
                  })}
                  title={t('progress.remove', { date: formatDisplayDate(point.date, language) })}
                  onClick={() => {
                    if (editing?.mode === 'edit' && editing.date === point.date) setEditing(null)
                    onRemoveReading(point.date)
                  }}
                >
                  <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false">
                    <path
                      d="M5.5 5.5l9 9M14.5 5.5l-9 9"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.7"
                      strokeLinecap="round"
                    />
                  </svg>
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {editor}
      <div className="period-progress-footer">
        <p className="period-progress-meta">{t('progress.privacy')}</p>
        <button type="button" className="period-clear" onClick={onClearReadings}>
          {t('progress.clear')}
        </button>
      </div>
    </section>
  )
}

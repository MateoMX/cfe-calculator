import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { calendarDaysBetween, formatDisplayDate, parseISODate, todayISO } from '../domain/dates'
import {
  buildPeriodProgress,
  type PeriodProgress as PeriodProgressData,
  type PeriodThreshold,
  type ReadingLog,
} from '../domain/readingLog'
import type { FullEstimate } from '../domain/types'
import { formatKwh, intlLocale, useI18n, type Language } from '../i18n'
import './PeriodProgress.css'

interface Props {
  estimate: FullEstimate
  log: ReadingLog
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

export function PeriodProgress({ estimate, log, onRemoveReading, onClearReadings }: Props) {
  const { language, t } = useI18n()
  const titleId = useId()
  const progress = useMemo(() => buildPeriodProgress(estimate, log), [estimate, log])
  const readings = progress.points.slice(1)

  if (readings.length === 0) return null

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
            <tr key={point.date}>
              <td>{shortDate(point.date, language)}</td>
              <td>{formatKwh(point.reading, language, 0)}</td>
              <td>{formatKwh(point.intervalKwh, language, 0)}</td>
              <td>{point.intervalDailyKwh != null ? kwh1(point.intervalDailyKwh) : '—'}</td>
              <td>
                <button
                  type="button"
                  className="period-remove"
                  aria-label={t('progress.remove', {
                    date: formatDisplayDate(point.date, language),
                  })}
                  title={t('progress.remove', { date: formatDisplayDate(point.date, language) })}
                  onClick={() => onRemoveReading(point.date)}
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
      <div className="period-progress-footer">
        <p className="period-progress-meta">{t('progress.privacy')}</p>
        <button type="button" className="period-clear" onClick={onClearReadings}>
          {t('progress.clear')}
        </button>
      </div>
    </section>
  )
}

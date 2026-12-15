/** Human-readable summary (PR / issue body) for a sync report. */
import type { Finding, SyncReport, ValueChange } from './types.ts'

const MAX_LISTED_CHANGES = 60

function formatValue(value: number | null): string {
  return value == null ? '—' : String(value)
}

function findingLine(finding: Finding): string {
  const source = finding.sourceUrl ? ` ([source](${finding.sourceUrl}))` : ''
  return `- \`${finding.code}\`: ${finding.summary}${source}`
}

function isNewDacMonthPath(change: ValueChange, report: SyncReport): boolean {
  const match = /^dac\.(\d+)\./.exec(change.path)
  if (!match) return false
  const year = report.years.find((y) => y.year === change.year)
  return year?.newDacMonths.includes(Number(match[1])) ?? false
}

export function formatSummaryMarkdown(report: SyncReport): string {
  const lines: string[] = ['# CFE rate sync', '']
  const headline: Record<SyncReport['result'], string> = {
    changed: 'New or changed CFE rates were found and written.',
    no_changes: 'The generated rate files already match the CFE portal.',
    unable_to_check: '**The sync could not complete. Nothing was written.**',
  }
  lines.push(headline[report.result], '')
  lines.push(`- Result: \`${report.result}\``)
  lines.push(`- Checked at: ${report.checkedAt}`)
  lines.push(`- Output: \`${report.outDir}\`${report.dryRun ? ' (dry run, nothing written)' : ''}`)
  lines.push('')

  const errors = report.findings.filter((f) => f.severity === 'error')
  if (errors.length > 0) {
    lines.push('## Errors (sync blocked)', '', ...errors.map(findingLine), '')
  }

  if (report.years.length > 0) {
    lines.push('## Years', '')
    for (const year of report.years) {
      const parts = [`**${year.year}**: ${year.status}`]
      if (year.asOf) parts.push(`asOf ${year.asOf}`)
      parts.push(`DAC months ${year.dacMonths.join(', ') || 'none'}`)
      lines.push(`- ${parts.join(' · ')}`)
      if (year.status !== 'unchanged' && year.newDacMonths.length > 0) {
        lines.push(`  - New DAC months: ${year.newDacMonths.join(', ')}`)
      }
      if (year.preservedDacMonths.length > 0) {
        lines.push(`  - Kept from the existing file (no longer on the portal): ${year.preservedDacMonths.join(', ')}`)
      }
    }
    lines.push('')
  }

  const newFiles = new Set(report.years.filter((y) => y.status === 'new').map((y) => y.year))
  const relevant = report.changes.filter((c) => !newFiles.has(c.year))
  const modified = relevant.filter((c) => c.from != null && c.to != null)
  const added = relevant.filter((c) => c.from == null && !isNewDacMonthPath(c, report))
  const removed = relevant.filter((c) => c.from != null && c.to == null)

  if (modified.length > 0) {
    lines.push('## Changed values (old → new)', '')
    for (const change of modified.slice(0, MAX_LISTED_CHANGES)) {
      lines.push(`- ${change.year} \`${change.path}\`: ${formatValue(change.from)} → ${formatValue(change.to)}`)
    }
    if (modified.length > MAX_LISTED_CHANGES) lines.push(`- … and ${modified.length - MAX_LISTED_CHANGES} more (see report.json)`)
    lines.push('')
  }
  if (added.length > 0) {
    lines.push('## Added values', '')
    for (const change of added.slice(0, MAX_LISTED_CHANGES)) {
      lines.push(`- ${change.year} \`${change.path}\`: ${formatValue(change.to)}`)
    }
    if (added.length > MAX_LISTED_CHANGES) lines.push(`- … and ${added.length - MAX_LISTED_CHANGES} more (see report.json)`)
    lines.push('')
  }
  if (removed.length > 0) {
    lines.push('## Removed values', '')
    for (const change of removed.slice(0, MAX_LISTED_CHANGES)) {
      lines.push(`- ${change.year} \`${change.path}\`: ${formatValue(change.from)} → —`)
    }
    lines.push('')
  }

  const drift = report.findings.filter((f) => f.code === 'allowance_drift')
  lines.push('## kWh allowance drift (src/data blocksBySeason)', '')
  lines.push(...(drift.length > 0 ? drift.map(findingLine) : ['- None.']), '')

  const limits = report.findings.filter((f) => f.code === 'dac_limit_drift' || f.code === 'dac_limit_missing')
  lines.push('## DAC high-consumption limit drift', '')
  lines.push(...(limits.length > 0 ? limits.map(findingLine) : ['- None.']), '')

  const shown = new Set(['allowance_drift', 'dac_limit_drift', 'dac_limit_missing'])
  const other = report.findings.filter((f) => f.severity !== 'error' && !shown.has(f.code))
  if (other.length > 0) {
    lines.push('## Other notes', '', ...other.map(findingLine), '')
  }

  if (report.filesWritten.length > 0) {
    lines.push('## Files', '', ...report.filesWritten.map((file) => `- \`${file}\``), '')
  }

  lines.push(
    '_Allowance and DAC-limit drift are never edited automatically: they live in `src/data/tariffs-*.ts` and need a human check._',
    '',
  )
  return lines.join('\n')
}

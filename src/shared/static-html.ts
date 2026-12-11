// Standalone self-contained HTML serializer for Orca's native ::orca-visual inline preview.
// Runs in Node (no DOM required) and uses Orca native-chat-visuals CSS tokens.

import { compile, evaluate, initialState } from './core/index.ts'
import type { UiNode, Value } from './core/types.ts'

const CHART_PALETTE = [
  'var(--chart-1, #2563eb)',
  'var(--chart-2, #16a34a)',
  'var(--chart-3, #d97706)',
  'var(--chart-4, #9333ea)',
  'var(--chart-5, #dc2626)',
]

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function asNodes(value: Value | undefined): UiNode[] {
  if (!Array.isArray(value)) return []
  return value.filter((v): v is UiNode => !!v && typeof v === 'object' && 'kind' in v && v.kind === 'node')
}

function asStr(value: Value | undefined, fallback = ''): string {
  if (value === null || value === undefined) return fallback
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (typeof value === 'object' && 'kind' in value && value.kind === 'binding') {
    return asStr(value.value, fallback)
  }
  return fallback
}

function asNum(value: Value | undefined, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'object' && value !== null && 'kind' in value && value.kind === 'binding') {
    return asNum(value.value, fallback)
  }
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

function toneClass(tone: Value | undefined): string {
  const t = asStr(tone)
  if (t === 'good' || t === 'warn' || t === 'bad' || t === 'info') return `tone-${t}`
  return 'tone-neutral'
}

function renderChartSvg(props: Readonly<Record<string, Value>>): string {
  const chartType = asStr(props.type, 'bar')
  const labels = Array.isArray(props.labels) ? props.labels.map((l) => asStr(l)) : []
  const rawSeries = props.series
  const series: Array<{ name: string; values: number[]; color: string }> = []

  if (Array.isArray(rawSeries)) {
    series.push({
      name: 'Value',
      values: rawSeries.map((v) => asNum(v)),
      color: CHART_PALETTE[0],
    })
  } else if (rawSeries && typeof rawSeries === 'object' && !('kind' in rawSeries)) {
    let idx = 0
    for (const [name, entry] of Object.entries(rawSeries)) {
      const vals = Array.isArray(entry)
        ? entry.map((v) => asNum(v))
        : entry && typeof entry === 'object' && !('kind' in entry) && Array.isArray(entry.values)
          ? entry.values.map((v) => asNum(v))
          : []
      series.push({ name, values: vals, color: CHART_PALETTE[idx % CHART_PALETTE.length] })
      idx++
    }
  }

  const unit = asStr(props.unit)
  const allVals = series.flatMap((s) => s.values)
  const maxVal = Math.max(1, ...allVals.map((v) => Math.abs(v)))

  if (chartType === 'pie' && series[0]) {
    const total = Math.max(1, series[0].values.reduce((a, b) => a + Math.max(0, b), 0))
    let angle = -Math.PI / 2
    const cx = 80
    const cy = 80
    const r = 64
    const slices = series[0].values
      .map((v, i) => {
        const frac = Math.max(0, v) / total
        const next = angle + frac * Math.PI * 2
        const x1 = cx + r * Math.cos(angle)
        const y1 = cy + r * Math.sin(angle)
        const x2 = cx + r * Math.cos(next)
        const y2 = cy + r * Math.sin(next)
        const large = frac > 0.5 ? 1 : 0
        const d = `M ${cx} ${cy} L ${x1.toFixed(1)} ${y1.toFixed(1)} A ${r} ${r} 0 ${large} 1 ${x2.toFixed(1)} ${y2.toFixed(1)} Z`
        angle = next
        return `<path d="${d}" fill="${CHART_PALETTE[i % CHART_PALETTE.length]}" />`
      })
      .join('')
    const legend = labels
      .map(
        (l, i) =>
          `<div class="legend-item"><span class="dot" style="background:${CHART_PALETTE[i % CHART_PALETTE.length]}"></span>${esc(l)}: <strong>${esc(series[0].values[i] ?? 0)}${esc(unit)}</strong></div>`
      )
      .join('')
    return `<div class="pie-wrap"><svg width="160" height="160" viewBox="0 0 160 160">${slices}</svg><div class="legend-col">${legend}</div></div>`
  }

  const W = 520
  const H = 190
  const padL = 38
  const padB = 28
  const padT = 14
  const padR = 14
  const plotW = W - padL - padR
  const plotH = H - padT - padB
  const count = Math.max(1, labels.length, ...series.map((s) => s.values.length))

  let body = ''
  if (chartType === 'line' || chartType === 'area') {
    for (const s of series) {
      const pts = s.values.map((v, i) => {
        const x = padL + (count === 1 ? plotW / 2 : (i / (count - 1)) * plotW)
        const y = padT + plotH - (Math.max(0, v) / maxVal) * plotH
        return { x, y }
      })
      const poly = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
      if (chartType === 'area' && pts.length > 0) {
        const area = `M ${pts[0].x.toFixed(1)} ${padT + plotH} L ${pts.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' L ')} L ${pts[pts.length - 1].x.toFixed(1)} ${padT + plotH} Z`
        body += `<path d="${area}" fill="${s.color}" opacity="0.16" />`
      }
      body += `<polyline fill="none" stroke="${s.color}" stroke-width="2.2" points="${poly}" />`
      for (const p of pts) {
        body += `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3" fill="${s.color}" />`
      }
    }
  } else {
    const groupW = plotW / count
    const barW = Math.max(6, Math.min(28, (groupW - 8) / Math.max(1, series.length)))
    series.forEach((s, si) => {
      s.values.forEach((v, i) => {
        const h = (Math.max(0, v) / maxVal) * plotH
        const x = padL + i * groupW + (groupW - barW * series.length) / 2 + si * barW
        const y = padT + plotH - h
        body += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${Math.max(2, barW - 2).toFixed(1)}" height="${h.toFixed(1)}" rx="3" fill="${s.color}" />`
      })
    })
  }

  const xLabels = labels
    .map((l, i) => {
      const x = padL + (i + 0.5) * (plotW / count)
      return `<text x="${x.toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="10" fill="var(--muted-foreground)">${esc(l.slice(0, 12))}</text>`
    })
    .join('')

  const legend =
    series.length > 1
      ? `<div class="legend-row">${series.map((s) => `<span class="legend-item"><span class="dot" style="background:${s.color}"></span>${esc(s.name)}</span>`).join('')}</div>`
      : ''

  return `<div class="chart-box"><svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}"><line x1="${padL}" y1="${padT + plotH}" x2="${W - padR}" y2="${padT + plotH}" stroke="var(--border)" />${body}${xLabels}</svg>${legend}</div>`
}

function renderNodeHtml(node: UiNode): string {
  const p = node.props
  switch (node.type) {
    case 'Error':
      return `<div class="callout tone-bad"><strong>Error</strong><div>${esc(p.message)}</div></div>`
    case 'Loading':
      return `<div class="muted">Loading ${esc(p.path)}…</div>`
    case 'Card': {
      const title = asStr(p.title)
      const kids = asNodes(p.children).map(renderNodeHtml).join('')
      return `<section class="card">${title ? `<header class="card-title">${esc(title)}</header>` : ''}<div class="stack">${kids}</div></section>`
    }
    case 'Stack':
      return `<div class="stack">${asNodes(p.children).map(renderNodeHtml).join('')}</div>`
    case 'Row':
      return `<div class="row">${asNodes(p.children).map(renderNodeHtml).join('')}</div>`
    case 'Grid': {
      const cols = Math.max(1, Math.min(6, asNum(p.columns, 2)))
      return `<div class="grid" style="grid-template-columns:repeat(${cols},minmax(0,1fr))">${asNodes(p.children).map(renderNodeHtml).join('')}</div>`
    }
    case 'Tabs': {
      const labels = Array.isArray(p.labels) ? p.labels.map((x) => asStr(x)) : []
      const kids = asNodes(p.children)
      return `<div class="stack">${kids
        .map(
          (k, i) =>
            `<div class="subcard"><div class="subcard-title">${esc(labels[i] ?? `Tab ${i + 1}`)}</div>${renderNodeHtml(k)}</div>`
        )
        .join('')}</div>`
    }
    case 'Details':
      return `<details class="details" ${p.open ? 'open' : ''}><summary>${esc(asStr(p.title, 'Details'))}</summary><div class="stack" style="margin-top:8px">${asNodes(p.children).map(renderNodeHtml).join('')}</div></details>`
    case 'Divider':
      return `<hr class="divider" />`
    case 'Text':
      return `<p class="text ${toneClass(p.tone)}">${esc(asStr(p.text))}</p>`
    case 'Callout':
      return `<div class="callout ${toneClass(p.tone)}">${p.title ? `<div class="callout-title">${esc(asStr(p.title))}</div>` : ''}<div>${esc(asStr(p.text))}</div></div>`
    case 'Draft':
      return `<div class="subcard"><div class="subcard-title">${esc(asStr(p.title, 'Draft'))}</div><pre class="code">${esc(asStr(p.markdown))}</pre></div>`
    case 'Metric':
      return `<div class="metric ${toneClass(p.tone)}"><div class="metric-label">${esc(asStr(p.label))}</div><div class="metric-value">${esc(asStr(p.value))}</div>${p.note ? `<div class="metric-note">${esc(asStr(p.note))}</div>` : ''}</div>`
    case 'Badge':
      return `<span class="badge ${toneClass(p.tone)}">${esc(asStr(p.text))}</span>`
    case 'KeyValue': {
      const pairs: Array<[string, string]> = []
      if (Array.isArray(p.pairs)) {
        for (const item of p.pairs) {
          if (Array.isArray(item) && item.length >= 2) pairs.push([asStr(item[0]), asStr(item[1])])
        }
      } else if (p.pairs && typeof p.pairs === 'object' && !('kind' in p.pairs)) {
        for (const [k, v] of Object.entries(p.pairs)) pairs.push([k, asStr(v)])
      }
      return `<dl class="kv">${pairs.map(([k, v]) => `<div class="kv-row"><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>`
    }
    case 'Table': {
      const cols = Array.isArray(p.columns) ? p.columns.map((c) => asStr(c)) : []
      const rows = Array.isArray(p.rows) ? p.rows : []
      const head = cols.map((c) => `<th>${esc(c)}</th>`).join('')
      const body = rows
        .map((r) => {
          const cells = Array.isArray(r) ? r : []
          return `<tr>${cells
            .map((cell) => {
              if (cell && typeof cell === 'object' && 'kind' in cell && cell.kind === 'node') {
                return `<td>${renderNodeHtml(cell)}</td>`
              }
              return `<td>${esc(asStr(cell))}</td>`
            })
            .join('')}</tr>`
        })
        .join('')
      return `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`
    }
    case 'Chart':
      return renderChartSvg(p)
    case 'Progress': {
      const val = asNum(p.value, 0)
      const max = asNum(p.max, 100)
      const pct = Math.max(0, Math.min(100, (val / Math.max(1, max)) * 100))
      return `<div class="progress-wrap"><div class="progress-head"><span>${esc(asStr(p.label))}</span><span>${Math.round(pct)}%</span></div><div class="progress-track"><div class="progress-bar ${toneClass(p.tone)}" style="width:${pct}%"></div></div></div>`
    }
    case 'Steps': {
      const items = Array.isArray(p.items) ? p.items : []
      return `<ol class="steps">${items
        .map((it) => {
          const obj = it && typeof it === 'object' && !('kind' in it) ? (it as Record<string, Value>) : {}
          const status = asStr(obj.status, 'pending')
          return `<li class="step step-${esc(status)}"><div class="step-title">${esc(asStr(obj.title))}</div>${obj.detail ? `<div class="muted">${esc(asStr(obj.detail))}</div>` : ''}</li>`
        })
        .join('')}</ol>`
    }
    case 'Code':
      return `<pre class="code"><code>${esc(asStr(p.code))}</code></pre>`
    case 'Diff':
      return `<pre class="code">${asStr(p.patch)
        .split('\n')
        .map((line) => {
          const cls = line.startsWith('+') ? 'diff-add' : line.startsWith('-') ? 'diff-del' : ''
          return `<span class="${cls}">${esc(line)}</span>`
        })
        .join('\n')}</pre>`
    case 'Plan': {
      const steps = Array.isArray(p.steps) ? p.steps : []
      return `<div class="stack">${steps
        .map((s, idx) => {
          const obj = s && typeof s === 'object' && !('kind' in s) ? (s as Record<string, Value>) : {}
          return `<div class="subcard"><div class="row-between"><strong>${idx + 1}. ${esc(asStr(obj.title))}</strong>${obj.estimate ? `<span class="badge tone-info">${esc(asStr(obj.estimate))}</span>` : ''}</div>${obj.detail ? `<div class="muted">${esc(asStr(obj.detail))}</div>` : ''}</div>`
        })
        .join('')}</div>`
    }
    case 'Decision': {
      const criteria = Array.isArray(p.criteria) ? p.criteria.map((c) => asStr(c)) : []
      const options = Array.isArray(p.options) ? p.options : []
      const head = ['Option', ...criteria, 'Avg'].map((c) => `<th>${esc(c)}</th>`).join('')
      const body = options
        .map((o) => {
          const obj = o && typeof o === 'object' && !('kind' in o) ? (o as Record<string, Value>) : {}
          const scores = Array.isArray(obj.scores) ? obj.scores.map((s) => asNum(s)) : []
          const avg = scores.length ? (scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(1) : '—'
          return `<tr><td><strong>${esc(asStr(obj.name))}</strong></td>${criteria.map((_, i) => `<td>${esc(scores[i] ?? '—')}</td>`).join('')}<td><strong>${avg}</strong></td></tr>`
        })
        .join('')
      return `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`
    }
    case 'Findings': {
      const items = Array.isArray(p.items) ? p.items : []
      return `<div class="stack">${items
        .map((it) => {
          const obj = it && typeof it === 'object' && !('kind' in it) ? (it as Record<string, Value>) : {}
          const sev = asStr(obj.severity, 'info')
          const t = sev === 'high' || sev === 'critical' || sev === 'error' ? 'tone-bad' : sev === 'medium' || sev === 'warn' ? 'tone-warn' : 'tone-info'
          return `<div class="subcard"><div class="row-between"><strong>${esc(asStr(obj.title))}</strong><span class="badge ${t}">${esc(sev)}</span></div>${obj.file ? `<div class="mono muted">${esc(asStr(obj.file))}${obj.line ? `:${esc(asStr(obj.line))}` : ''}</div>` : ''}${obj.detail ? `<div>${esc(asStr(obj.detail))}</div>` : ''}</div>`
        })
        .join('')}</div>`
    }
    case 'Estimate': {
      const tasks = Array.isArray(p.tasks) ? p.tasks : []
      const unit = asStr(p.unit, 'h')
      let p50 = 0
      const rows = tasks
        .map((t) => {
          const obj = t && typeof t === 'object' && !('kind' in t) ? (t as Record<string, Value>) : {}
          const low = asNum(obj.low, 0)
          const high = asNum(obj.high, low)
          const likely = obj.likely !== undefined ? asNum(obj.likely, (low + high) / 2) : (low + high) / 2
          const exp = (low + 4 * likely + high) / 6
          p50 += exp
          return `<tr><td>${esc(asStr(obj.title))}</td><td>${low}${esc(unit)}</td><td>${likely}${esc(unit)}</td><td>${high}${esc(unit)}</td><td><strong>${exp.toFixed(1)}${esc(unit)}</strong></td></tr>`
        })
        .join('')
      return `<div class="table-wrap"><table><thead><tr><th>Task</th><th>Low</th><th>Likely</th><th>High</th><th>PERT</th></tr></thead><tbody>${rows}</tbody></table><div class="muted" style="margin-top:6px">Expected total: <strong>${p50.toFixed(1)}${esc(unit)}</strong></div></div>`
    }
    case 'Slider':
    case 'Toggle':
    case 'Choice':
    case 'Select':
    case 'Input':
    case 'TextArea':
    case 'Rating':
      return `<div class="pill-static"><span>${esc(asStr(p.label, node.type))}</span><strong>${esc(asStr(p.value))}</strong></div>`
    case 'Button':
      return `<span class="btn-static ${asStr(p.variant) === 'primary' ? 'btn-primary' : ''}">${esc(asStr(p.label))}</span>`
    default: {
      const kids = asNodes(p.children).map(renderNodeHtml).join('')
      return `<div class="subcard"><div class="row-between"><span class="badge tone-info">${esc(node.type)}</span><span class="muted">Open Gen-UI Gallery panel for full interaction</span></div>${kids}</div>`
    }
  }
}

export function renderSpecToStandaloneHtml(source: string, title?: string): string {
  const { program, diagnostics } = compile(source)
  const heading = title?.trim() || 'Generative UI'

  let bodyHtml = ''
  if (!program) {
    bodyHtml = `<div class="callout tone-bad"><strong>Spec diagnostics</strong><pre class="code">${esc(diagnostics.map((d) => `${d.line}:${d.column} ${d.severity}: ${d.message}`).join('\n'))}</pre></div>`
  } else {
    const state = initialState(program)
    const { roots } = evaluate(program, state, new Map())
    bodyHtml = roots.map(renderNodeHtml).join('')
  }

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(heading)}</title>
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 14px;
    font-family: var(--font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
    font-size: 13px;
    line-height: 1.45;
    color: var(--foreground, #111827);
    background: var(--background, #ffffff);
  }
  .stack { display: flex; flex-direction: column; gap: 10px; }
  .row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
  .row-between { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
  .grid { display: grid; gap: 10px; }
  .card { border: 1px solid var(--border, #e5e7eb); border-radius: var(--radius, 10px); background: var(--card, #fff); padding: 14px; }
  .card-title { font-size: 14px; font-weight: 600; margin-bottom: 10px; }
  .subcard { border: 1px solid var(--border, #e5e7eb); border-radius: 8px; padding: 10px; background: var(--muted, rgba(127,127,127,0.06)); }
  .subcard-title { font-weight: 600; margin-bottom: 6px; font-size: 12px; }
  .metric { border: 1px solid var(--border, #e5e7eb); border-radius: 8px; padding: 10px; }
  .metric-label { font-size: 11px; color: var(--muted-foreground, #6b7280); }
  .metric-value { font-size: 20px; font-weight: 700; margin-top: 2px; }
  .metric-note { font-size: 11px; color: var(--muted-foreground, #6b7280); margin-top: 2px; }
  .badge { display: inline-flex; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 600; border: 1px solid var(--border, #e5e7eb); }
  .callout { border-left: 3px solid var(--primary, #2563eb); border-radius: 6px; padding: 10px 12px; background: var(--muted, rgba(127,127,127,0.08)); }
  .callout-title { font-weight: 600; margin-bottom: 2px; }
  .tone-good { color: #16a34a; border-color: rgba(22,163,74,0.35); }
  .tone-warn { color: #d97706; border-color: rgba(217,119,6,0.35); }
  .tone-bad { color: #dc2626; border-color: rgba(220,38,38,0.35); }
  .tone-info { color: var(--primary, #2563eb); border-color: rgba(37,99,235,0.35); }
  .muted { color: var(--muted-foreground, #6b7280); font-size: 12px; }
  .mono { font-family: var(--font-mono, ui-monospace, monospace); font-size: 11px; }
  .text { margin: 0; }
  .divider { border: 0; border-top: 1px solid var(--border, #e5e7eb); margin: 4px 0; }
  .code { margin: 0; padding: 10px; border-radius: 6px; background: var(--muted, rgba(127,127,127,0.08)); overflow-x: auto; font-family: var(--font-mono, ui-monospace, monospace); font-size: 12px; }
  .diff-add { color: #16a34a; display: inline-block; width: 100%; }
  .diff-del { color: #dc2626; display: inline-block; width: 100%; }
  .table-wrap { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--border, #e5e7eb); }
  th { color: var(--muted-foreground, #6b7280); font-weight: 600; }
  .kv { margin: 0; display: flex; flex-direction: column; gap: 6px; }
  .kv-row { display: flex; justify-content: space-between; gap: 12px; padding-bottom: 4px; border-bottom: 1px solid var(--border, #e5e7eb); }
  .kv-row dt { color: var(--muted-foreground, #6b7280); }
  .kv-row dd { margin: 0; font-weight: 500; }
  .progress-head { display: flex; justify-content: space-between; font-size: 12px; margin-bottom: 4px; }
  .progress-track { height: 7px; border-radius: 999px; background: var(--muted, rgba(127,127,127,0.16)); overflow: hidden; }
  .progress-bar { height: 100%; background: var(--primary, #2563eb); border-radius: 999px; }
  .steps { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 6px; }
  .step-title { font-weight: 600; }
  .pill-static { display: inline-flex; gap: 8px; padding: 4px 10px; border-radius: 8px; border: 1px solid var(--border, #e5e7eb); font-size: 12px; }
  .btn-static { display: inline-flex; padding: 5px 12px; border-radius: 7px; border: 1px solid var(--border, #e5e7eb); font-size: 12px; font-weight: 500; }
  .btn-primary { background: var(--primary, #2563eb); color: var(--primary-foreground, #fff); border-color: transparent; }
  .pie-wrap { display: flex; gap: 14px; align-items: center; flex-wrap: wrap; }
  .legend-col { display: flex; flex-direction: column; gap: 4px; font-size: 12px; }
  .legend-row { display: flex; gap: 12px; flex-wrap: wrap; font-size: 12px; margin-top: 4px; }
  .legend-item { display: inline-flex; align-items: center; gap: 6px; }
  .dot { width: 8px; height: 8px; border-radius: 999px; display: inline-block; }
  .foot-note { margin-top: 10px; font-size: 11px; color: var(--muted-foreground, #6b7280); text-align: right; }
</style>
</head>
<body>
  ${bodyHtml}
  <div class="foot-note">Static inline preview · Open Orca Gen-UI Gallery panel for live interactive controls</div>
</body>
</html>`
}

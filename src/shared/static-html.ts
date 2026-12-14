// Standalone self-contained HTML serializer for Orca's native ::orca-visual inline preview.
// Runs in Node (no DOM required), follows Orca native-chat-visuals layout/theme tokens,
// and ships lightweight zero-dependency inline interactivity (Tabs, Decision weight sliders,
// Plan checklists, Findings severity filters, and code copy buttons).

import { compile, evaluate, initialState } from './core/index.ts'
import {
  estimateTask,
  estimateTotals,
  estimateUnit,
  formatWithUnit,
  rankOptions,
  readDecision,
  readEstimate,
  weightMax,
  weightStep,
} from './core/decisions.ts'
import type { UiNode, Value } from './core/types.ts'

const CHART_PALETTE = [
  'var(--chart-1, #2563eb)',
  'var(--chart-2, #10b981)',
  'var(--chart-3, #f59e0b)',
  'var(--chart-4, #8b5cf6)',
  'var(--chart-5, #ef4444)',
]

interface RenderFlags {
  needsHostPanelNote: boolean
  uid: number
}

function nextId(flags: RenderFlags, prefix: string): string {
  flags.uid += 1
  return `${prefix}-${flags.uid}`
}

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** Escape JSON safely for embedding inside a <script> or HTML attribute. */
function safeJsonScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

/** Safe inline markdown: `code`, **bold**, *italic* on already-escaped text. */
function renderInlineMd(raw: string): string {
  const escaped = esc(raw)
  return escaped
    .replace(/`([^`]+)`/g, '<code class="g-inline-code">$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')
}

function isUiNode(value: Value | undefined): value is UiNode {
  return !!value && typeof value === 'object' && 'kind' in value && value.kind === 'node'
}

function asNodes(value: Value | undefined): UiNode[] {
  if (!Array.isArray(value)) return []
  return value.filter((v): v is UiNode => isUiNode(v))
}

function asRecord(value: Value | undefined): Record<string, Value> {
  if (value && typeof value === 'object' && !Array.isArray(value) && !('kind' in value)) {
    return value as Record<string, Value>
  }
  return {}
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

function asBool(value: Value | undefined, fallback = false): boolean {
  if (typeof value === 'boolean') return value
  if (typeof value === 'object' && value !== null && 'kind' in value && value.kind === 'binding') {
    return asBool(value.value, fallback)
  }
  return fallback
}

function toneClass(tone: Value | undefined): string {
  const t = asStr(tone).toLowerCase()
  if (t === 'good' || t === 'warn' || t === 'bad' || t === 'info') return `tone-${t}`
  return 'tone-neutral'
}

function statusToTone(status: string): string {
  const s = status.toLowerCase().trim()
  if (['done', 'on-track', 'passed', 'good', 'fixed', 'confirmed', 'active', 'low'].includes(s)) {
    return 'tone-good'
  }
  if (['at-risk', 'warn', 'warning', 'medium', 'med', 'current', 'p2'].includes(s)) {
    return 'tone-warn'
  }
  if (['off-track', 'blocked', 'failed', 'bad', 'high', 'critical', 'error', 'p0', 'p1'].includes(s)) {
    return 'tone-bad'
  }
  return 'tone-info'
}

function normalizeSeverity(raw: string): string {
  const s = raw.toLowerCase().trim()
  if (s === 'p0' || s === 'critical') return 'critical'
  if (s === 'p1' || s === 'high' || s === 'error') return 'high'
  if (s === 'p2' || s === 'medium' || s === 'med' || s === 'warn' || s === 'warning') return 'medium'
  if (s === 'p3' || s === 'low') return 'low'
  return 'info'
}

function renderChartSvg(props: Readonly<Record<string, Value>>): string {
  const chartType = asStr(props.type, 'bar').toLowerCase()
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
    const total = Math.max(1e-6, series[0].values.reduce((a, b) => a + Math.max(0, b), 0))
    let angle = -Math.PI / 2
    const cx = 84
    const cy = 84
    const outerR = 66
    const innerR = 38
    const slices = series[0].values
      .map((v, i) => {
        const val = Math.max(0, v)
        const frac = val / total
        const next = angle + frac * Math.PI * 2
        const x1 = cx + outerR * Math.cos(angle)
        const y1 = cy + outerR * Math.sin(angle)
        const x2 = cx + outerR * Math.cos(next)
        const y2 = cy + outerR * Math.sin(next)
        const ix2 = cx + innerR * Math.cos(next)
        const iy2 = cy + innerR * Math.sin(next)
        const ix1 = cx + innerR * Math.cos(angle)
        const iy1 = cy + innerR * Math.sin(angle)
        const large = frac > 0.5 ? 1 : 0
        const d =
          frac >= 0.999
            ? `M ${cx} ${cy - outerR} A ${outerR} ${outerR} 0 1 1 ${cx - 0.01} ${cy - outerR} Z M ${cx} ${cy - innerR} A ${innerR} ${innerR} 0 1 0 ${cx - 0.01} ${cy - innerR} Z`
            : `M ${x1.toFixed(1)} ${y1.toFixed(1)} A ${outerR} ${outerR} 0 ${large} 1 ${x2.toFixed(1)} ${y2.toFixed(1)} L ${ix2.toFixed(1)} ${iy2.toFixed(1)} A ${innerR} ${innerR} 0 ${large} 0 ${ix1.toFixed(1)} ${iy1.toFixed(1)} Z`
        angle = next
        const lbl = labels[i] ?? `Slice ${i + 1}`
        const pct = Math.round(frac * 100)
        return `<path d="${d}" fill="${CHART_PALETTE[i % CHART_PALETTE.length]}" fill-rule="evenodd"><title>${esc(lbl)}: ${esc(val)}${esc(unit)} (${pct}%)</title></path>`
      })
      .join('')
    const legend = series[0].values
      .map((v, i) => {
        const pct = Math.round((Math.max(0, v) / total) * 100)
        const lbl = labels[i] ?? `Item ${i + 1}`
        return `<div class="g-pie-leg-row"><span class="g-legend-item"><span class="g-dot" style="background:${CHART_PALETTE[i % CHART_PALETTE.length]}"></span><span>${esc(lbl)}</span></span><span class="g-num"><strong>${esc(v)}${esc(unit)}</strong> <span class="g-muted">(${pct}%)</span></span></div>`
      })
      .join('')
    return `<div class="g-pie-wrap"><svg width="168" height="168" viewBox="0 0 168 168" aria-label="Pie chart">${slices}<text x="${cx}" y="${cy + 4}" text-anchor="middle" font-size="13" font-weight="700" fill="var(--foreground, #171717)">${esc(Math.round(total))}${esc(unit)}</text></svg><div class="g-pie-legend">${legend}</div></div>`
  }

  if (chartType === 'funnel' && series[0]) {
    const maxV = Math.max(1e-6, ...series[0].values.map((v) => Math.abs(v)))
    const rows = series[0].values
      .map((v, i) => {
        const pct = Math.max(4, Math.min(100, (Math.max(0, v) / maxV) * 100))
        const lbl = labels[i] ?? `Step ${i + 1}`
        return `<div class="g-funnel-row"><div class="g-row-between"><span class="g-label">${esc(lbl)}</span><strong class="g-num">${esc(v)}${esc(unit)} <span class="g-muted">(${Math.round(pct)}%)</span></strong></div><div class="g-bar-track"><div class="g-bar-fill" style="width:${pct.toFixed(1)}%;background:${CHART_PALETTE[i % CHART_PALETTE.length]}"></div></div></div>`
      })
      .join('')
    return `<div class="g-stack">${rows}</div>`
  }

  if (chartType === 'radar' && labels.length >= 3) {
    const size = 260
    const cx = size / 2
    const cy = size / 2
    const r = 86
    const n = labels.length
    const rings = [0.25, 0.5, 0.75, 1]
      .map((f) => {
        const pts = Array.from({ length: n }, (_, i) => {
          const a = -Math.PI / 2 + (i * Math.PI * 2) / n
          return `${(cx + r * f * Math.cos(a)).toFixed(1)},${(cy + r * f * Math.sin(a)).toFixed(1)}`
        }).join(' ')
        return `<polygon points="${pts}" fill="none" stroke="var(--border, #e2e8f0)" stroke-width="1" />`
      })
      .join('')
    const axes = labels
      .map((lbl, i) => {
        const a = -Math.PI / 2 + (i * Math.PI * 2) / n
        const x = cx + r * Math.cos(a)
        const y = cy + r * Math.sin(a)
        const lx = cx + (r + 18) * Math.cos(a)
        const ly = cy + (r + 16) * Math.sin(a)
        const anchor = Math.abs(Math.cos(a)) < 0.2 ? 'middle' : Math.cos(a) > 0 ? 'start' : 'end'
        return `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="var(--border, #e2e8f0)" stroke-width="1" /><text x="${lx.toFixed(1)}" y="${(ly + 3).toFixed(1)}" text-anchor="${anchor}" font-size="10.5" fill="var(--muted-foreground, #64748b)">${esc(lbl.slice(0, 10))}</text>`
      })
      .join('')
    const polys = series
      .map((s) => {
        const pts = Array.from({ length: n }, (_, i) => {
          const v = Math.max(0, s.values[i] ?? 0) / maxVal
          const a = -Math.PI / 2 + (i * Math.PI * 2) / n
          return `${(cx + r * v * Math.cos(a)).toFixed(1)},${(cy + r * v * Math.sin(a)).toFixed(1)}`
        }).join(' ')
        return `<polygon points="${pts}" fill="${s.color}" fill-opacity="0.16" stroke="${s.color}" stroke-width="2" />`
      })
      .join('')
    const legend =
      series.length > 1
        ? `<div class="g-legend-row">${series.map((s) => `<span class="g-legend-item"><span class="g-dot" style="background:${s.color}"></span>${esc(s.name)}</span>`).join('')}</div>`
        : ''
    return `<div class="g-radar-wrap"><svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" aria-label="Radar chart">${rings}${axes}${polys}</svg>${legend}</div>`
  }

  const W = 540
  const H = 205
  const padL = 44
  const padB = 30
  const padT = 18
  const padR = 14
  const plotW = W - padL - padR
  const plotH = H - padT - padB
  const count = Math.max(1, labels.length, ...series.map((s) => s.values.length))

  // Horizontal gridlines & Y-axis ticks
  const gridSteps = 4
  let gridSvg = ''
  for (let i = 0; i <= gridSteps; i++) {
    const frac = i / gridSteps
    const y = padT + plotH * (1 - frac)
    const tick = maxVal * frac
    const tickLabel = Number.isInteger(tick) ? String(tick) : tick >= 10 ? String(Math.round(tick)) : tick.toFixed(1)
    gridSvg += `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="var(--border, #e2e8f0)" stroke-dasharray="${i === 0 ? 'none' : '3 3'}" opacity="${i === 0 ? '1' : '0.75'}" />`
    gridSvg += `<text x="${padL - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--muted-foreground, #64748b)">${esc(tickLabel)}${esc(unit)}</text>`
  }

  let body = ''
  if (chartType === 'line' || chartType === 'area') {
    for (const s of series) {
      const pts = s.values.map((v, i) => {
        const x = padL + (count === 1 ? plotW / 2 : (i / (count - 1)) * plotW)
        const y = padT + plotH - (Math.max(0, v) / maxVal) * plotH
        return { x, y, v, label: labels[i] ?? String(i + 1) }
      })
      const poly = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
      if (chartType === 'area' && pts.length > 0) {
        const area = `M ${pts[0].x.toFixed(1)} ${padT + plotH} L ${pts.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' L ')} L ${pts[pts.length - 1].x.toFixed(1)} ${padT + plotH} Z`
        body += `<path d="${area}" fill="${s.color}" opacity="0.14" />`
      }
      body += `<polyline fill="none" stroke="${s.color}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" points="${poly}" />`
      for (const p of pts) {
        body += `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.4" fill="${s.color}" stroke="var(--card, #ffffff)" stroke-width="1.5"><title>${esc(s.name)} · ${esc(p.label)}: ${esc(p.v)}${esc(unit)}</title></circle>`
      }
    }
  } else {
    const groupW = plotW / count
    const gap = Math.min(12, groupW * 0.22)
    const barW = Math.max(6, Math.min(26, (groupW - gap) / Math.max(1, series.length)))
    const showTopValues = series.length * count <= 12
    series.forEach((s, si) => {
      s.values.forEach((v, i) => {
        const h = (Math.max(0, v) / maxVal) * plotH
        const x = padL + i * groupW + (groupW - barW * series.length) / 2 + si * barW
        const y = padT + plotH - h
        const w = Math.max(3, barW - 2.5)
        const lbl = labels[i] ?? String(i + 1)
        body += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${Math.max(1, h).toFixed(1)}" rx="3.5" fill="${s.color}"><title>${esc(s.name)} · ${esc(lbl)}: ${esc(v)}${esc(unit)}</title></rect>`
        if (showTopValues) {
          body += `<text x="${(x + w / 2).toFixed(1)}" y="${Math.max(padT - 3, y - 4).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="600" fill="var(--muted-foreground, #64748b)">${esc(v)}</text>`
        }
      })
    })
  }

  const xLabels = labels
    .map((l, i) => {
      const x =
        chartType === 'line' || chartType === 'area'
          ? padL + (count === 1 ? plotW / 2 : (i / (count - 1)) * plotW)
          : padL + (i + 0.5) * (plotW / count)
      const short = l.length > 11 ? `${l.slice(0, 10)}…` : l
      return `<text x="${x.toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="10.5" fill="var(--muted-foreground, #64748b)">${esc(short)}</text>`
    })
    .join('')

  const legend =
    series.length > 1
      ? `<div class="g-legend-row">${series.map((s) => `<span class="g-legend-item"><span class="g-dot" style="background:${s.color}"></span>${esc(s.name)}</span>`).join('')}</div>`
      : ''

  return `<div class="g-chart-box"><svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" role="img" aria-label="Chart">${gridSvg}${body}${xLabels}</svg>${legend}</div>`
}

function renderJsonHtml(value: Value, depth = 0): string {
  if (value === null || typeof value !== 'object' || 'kind' in value) {
    const rendered = typeof value === 'string' ? JSON.stringify(value) : String(value)
    return `<span class="g-json-prim">${esc(rendered)}</span>`
  }
  const isArr = Array.isArray(value)
  const entries = isArr ? value.map((v, i) => [String(i), v] as const) : Object.entries(value)
  if (entries.length === 0) return `<span class="g-muted">${isArr ? '[]' : '{}'}</span>`
  const open = depth < 2 ? ' open' : ''
  const summary = isArr ? `Array(${entries.length})` : `Object(${entries.length})`
  const rows = entries
    .map(
      ([k, v]) =>
        `<div class="g-json-row"><span class="g-json-key">${esc(k)}:</span> ${renderJsonHtml(v as Value, depth + 1)}</div>`
    )
    .join('')
  return `<details class="g-json-node"${open}><summary>${esc(summary)}</summary><div class="g-json-children">${rows}</div></details>`
}

function renderDecisionHtml(props: Readonly<Record<string, Value>>, flags: RenderFlags): string {
  const parsed = readDecision(props.options, props.criteria)
  if (!parsed.ok) {
    return `<div class="g-callout tone-warn"><div class="g-callout-title">Decision</div><div>${esc(parsed.error)}</div></div>`
  }
  const { model } = parsed
  const initialWeights = model.criteria.map((c) => c.weight)
  const step = weightStep(initialWeights)
  const maxW = weightMax(initialWeights)
  const ranked = rankOptions(model, initialWeights)
  const weightSum = Math.max(1e-9, initialWeights.reduce((a, b) => a + Math.max(0, b), 0))
  const decisionId = nextId(flags, 'dec')

  const payload = {
    scale: model.scale,
    step,
    max: maxW,
    criteria: model.criteria.map((c) => ({ name: c.name, weight: c.weight, note: c.note })),
    options: model.options.map((o) => ({
      name: o.name,
      scores: o.scores,
      pros: o.pros,
      cons: o.cons,
      note: o.note,
    })),
  }

  const sliderCols = model.criteria
    .map((c, idx) => {
      const pct = Math.round((Math.max(0, c.weight) / weightSum) * 100)
      return `<div class="g-weight-item" title="${esc(c.note ?? '')}"><div class="g-weight-head"><span class="g-weight-name">${esc(c.name)}</span><span class="g-weight-val g-num" data-w-val="${idx}">${esc(c.weight)} <span class="g-muted">(${pct}%)</span></span></div><input type="range" class="g-slider" min="0" max="${maxW}" step="${step}" value="${c.weight}" data-w-idx="${idx}" aria-label="${esc(c.name)} weight" /></div>`
    })
    .join('')

  const gridCols = Math.min(3, Math.max(1, model.options.length))
  const cardsHtml = ranked
    .map((entry, rankIdx) => {
      const opt = model.options[entry.index]
      const isWinner = rankIdx === 0 && model.options.length > 1
      const pct = Math.max(0, Math.min(100, (entry.total / Math.max(1, model.scale)) * 100))
      const color = CHART_PALETTE[entry.index % CHART_PALETTE.length]
      const pros = opt.pros.map((x) => `<li class="g-pro">${renderInlineMd(x)}</li>`).join('')
      const cons = opt.cons.map((x) => `<li class="g-con">${renderInlineMd(x)}</li>`).join('')
      return `<article class="g-opt-card${isWinner ? ' is-winner' : ''}" data-opt-index="${entry.index}">
        <div class="g-row-between">
          <div class="g-opt-name-wrap"><span class="g-dot" style="background:${color}"></span><strong class="g-opt-name">${esc(opt.name)}</strong></div>
          <span class="g-badge ${isWinner ? 'badge-primary' : 'tone-neutral'}">${isWinner ? '推荐 · #1' : `#${rankIdx + 1}`}</span>
        </div>
        <div class="g-score-row">
          <span class="g-score-num g-num">${entry.total.toFixed(2)}</span>
          <span class="g-score-max">/ ${model.scale}</span>
        </div>
        <div class="g-bar-track"><div class="g-bar-fill" style="width:${pct.toFixed(1)}%;background:${color}"></div></div>
        ${opt.note ? `<p class="g-opt-note">${renderInlineMd(opt.note)}</p>` : ''}
        ${pros || cons ? `<ul class="g-procon-list">${pros}${cons}</ul>` : ''}
      </article>`
    })
    .join('')

  // Best score per criterion for subtle emphasis
  const maxPerCrit = model.criteria.map((_, ci) =>
    Math.max(0, ...model.options.map((o) => o.scores[ci] ?? 0))
  )

  const tableHead =
    `<th>方案</th>` +
    model.criteria
      .map((c, ci) => {
        const pct = Math.round((Math.max(0, c.weight) / weightSum) * 100)
        return `<th>${esc(c.name)}<div class="g-th-sub g-num" data-th-pct="${ci}">${pct}%</div></th>`
      })
      .join('') +
    `<th class="g-th-right">加权分</th>`

  const tableBody = ranked
    .map((entry, rankIdx) => {
      const opt = model.options[entry.index]
      const color = CHART_PALETTE[entry.index % CHART_PALETTE.length]
      const cells = model.criteria
        .map((_, ci) => {
          const score = opt.scores[ci]
          const isBest = score !== null && score === maxPerCrit[ci] && maxPerCrit[ci] > 0
          return `<td class="g-num${isBest ? ' g-cell-best' : ''}">${score === null ? '—' : esc(score)}</td>`
        })
        .join('')
      return `<tr${rankIdx === 0 ? ' class="is-winner-row"' : ''}><td><span class="g-opt-cell"><span class="g-dot" style="background:${color}"></span><strong>${esc(opt.name)}</strong></span></td>${cells}<td class="g-num g-td-right"><strong>${entry.total.toFixed(2)}</strong></td></tr>`
    })
    .join('')

  return `<div class="g-decision" id="${decisionId}" data-decision-widget="1">
    <div class="g-panel g-weight-panel">
      <div class="g-panel-head">
        <span class="g-panel-title">权重调节 <span class="g-panel-sub">拖动实时重排评分</span></span>
        <button type="button" class="g-btn-ghost" data-w-reset="1">重置权重</button>
      </div>
      <div class="g-weight-grid">${sliderCols}</div>
    </div>
    <div class="g-opt-grid" style="--opt-cols:${gridCols}" data-dec-cards="1">${cardsHtml}</div>
    <div class="g-panel">
      <div class="g-panel-head"><span class="g-panel-title">分维度评分矩阵 <span class="g-panel-sub">满分 ${model.scale}</span></span></div>
      <div class="g-table-wrap"><table class="g-table"><thead><tr>${tableHead}</tr></thead><tbody data-dec-tbody="1">${tableBody}</tbody></table></div>
    </div>
    <script type="application/json" data-dec-data="1">${safeJsonScript(payload)}</script>
  </div>`
}

function renderEstimateHtml(props: Readonly<Record<string, Value>>): string {
  const { tasks, error } = readEstimate(props.tasks)
  if (error) {
    return `<div class="g-callout tone-warn"><div class="g-callout-title">Estimate</div><div>${esc(error)}</div></div>`
  }
  const unit = estimateUnit(props.unit)
  const estimates = tasks.map(estimateTask)
  const totals = estimateTotals(estimates)
  const maxHigh = Math.max(1e-6, ...estimates.map((e) => e.task.high ?? 0))

  const summaryHtml = `<div class="g-row-grid" style="--row-cols:3">
    <div class="g-metric tone-info"><div class="g-metric-label">P50 期望工时</div><div class="g-metric-value g-num">${esc(formatWithUnit(totals.p50, unit))}</div><div class="g-metric-note">乐观合计 ${esc(formatWithUnit(totals.low, unit))}</div></div>
    <div class="g-metric tone-neutral"><div class="g-metric-label">P80 稳健估算</div><div class="g-metric-value g-num">${esc(formatWithUnit(totals.p80, unit))}</div><div class="g-metric-note">含 +0.84σ 缓冲</div></div>
    <div class="g-metric tone-warn"><div class="g-metric-label">P90 保守承诺</div><div class="g-metric-value g-num">${esc(formatWithUnit(totals.p90, unit))}</div><div class="g-metric-note">悲观上限 ${esc(formatWithUnit(totals.high, unit))}</div></div>
  </div>`

  const rowsHtml = estimates
    .map((e) => {
      if (e.error) {
        return `<tr><td>${esc(e.task.title)}</td><td colspan="5" class="g-muted">${esc(e.error)}</td></tr>`
      }
      const low = e.task.low ?? 0
      const high = e.task.high ?? low
      const leftPct = (low / maxHigh) * 100
      const widthPct = Math.max(3, ((high - low) / maxHigh) * 100)
      const meanPct = (e.mean / maxHigh) * 100
      return `<tr>
        <td><strong>${esc(e.task.title)}</strong></td>
        <td class="g-num">${esc(formatWithUnit(low, unit))}</td>
        <td class="g-num">${esc(formatWithUnit(e.likely, unit))}</td>
        <td class="g-num">${esc(formatWithUnit(high, unit))}</td>
        <td><div class="g-range-bar" title="${esc(formatWithUnit(low, unit))} – ${esc(formatWithUnit(high, unit))}"><div class="g-range-span" style="left:${leftPct.toFixed(1)}%;width:${widthPct.toFixed(1)}%"></div><div class="g-range-dot" style="left:${meanPct.toFixed(1)}%"></div></div></td>
        <td class="g-num g-td-right"><strong>${esc(formatWithUnit(e.mean, unit))}</strong></td>
      </tr>`
    })
    .join('')

  return `<div class="g-stack">${summaryHtml}<div class="g-panel"><div class="g-table-wrap"><table class="g-table"><thead><tr><th>任务</th><th>乐观</th><th>最可能</th><th>悲观</th><th style="width:110px">区间</th><th class="g-th-right">PERT</th></tr></thead><tbody>${rowsHtml}</tbody></table></div></div></div>`
}

function renderNodeHtml(node: UiNode, flags: RenderFlags, isRootTopLevel = false): string {
  const p = node.props
  switch (node.type) {
    case 'Error':
      return `<div class="g-callout tone-bad"><div class="g-callout-title">Error</div><div>${esc(p.message)}</div></div>`
    case 'Loading':
      return `<div class="g-muted">Loading ${esc(p.path)}…</div>`
    case 'Card': {
      const title = asStr(p.title)
      const kids = asNodes(p.children).map((k) => renderNodeHtml(k, flags, false)).join('')
      if (isRootTopLevel) {
        return `<div class="g-root">${title ? `<header class="g-root-header"><h1 class="g-root-title">${esc(title)}</h1></header>` : ''}<div class="g-stack">${kids}</div></div>`
      }
      return `<section class="g-panel">${title ? `<div class="g-panel-head"><span class="g-panel-title">${esc(title)}</span></div>` : ''}<div class="g-stack">${kids}</div></section>`
    }
    case 'Stack':
      return `<div class="g-stack">${asNodes(p.children).map((k) => renderNodeHtml(k, flags)).join('')}</div>`
    case 'Row': {
      const children = asNodes(p.children)
      const cardLike = children.length >= 2 && children.every((c) => c.type === 'Metric' || c.type === 'Gauge' || c.type === 'Card')
      if (cardLike) {
        const cols = Math.min(4, children.length)
        return `<div class="g-row-grid" style="--row-cols:${cols}">${children.map((k) => renderNodeHtml(k, flags)).join('')}</div>`
      }
      return `<div class="g-row">${children.map((k) => renderNodeHtml(k, flags)).join('')}</div>`
    }
    case 'Grid': {
      const cols = Math.max(1, Math.min(6, Math.round(asNum(p.columns, 2))))
      return `<div class="g-row-grid" style="--row-cols:${cols}">${asNodes(p.children).map((k) => renderNodeHtml(k, flags)).join('')}</div>`
    }
    case 'Carousel': {
      const kids = asNodes(p.children)
        .map((k) => `<div class="g-carousel-item">${renderNodeHtml(k, flags)}</div>`)
        .join('')
      return `<div class="g-carousel">${kids}</div>`
    }
    case 'Tabs': {
      const labels = Array.isArray(p.labels) ? p.labels.map((x) => asStr(x)) : []
      const kids = asNodes(p.children)
      if (kids.length === 0) return ''
      const tabGroupId = nextId(flags, 'tabs')
      const buttons = kids
        .map((_, i) => {
          const lbl = labels[i] ?? `Tab ${i + 1}`
          return `<button type="button" role="tab" class="g-tab-btn${i === 0 ? ' is-active' : ''}" aria-selected="${i === 0 ? 'true' : 'false'}" data-tab-idx="${i}">${esc(lbl)}</button>`
        })
        .join('')
      const panels = kids
        .map(
          (k, i) =>
            `<div role="tabpanel" class="g-tab-panel${i === 0 ? ' is-active' : ''}" data-tab-panel="${i}"${i === 0 ? '' : ' hidden'}>${renderNodeHtml(k, flags)}</div>`
        )
        .join('')
      return `<div class="g-tabs" id="${tabGroupId}" data-tabs-widget="1"><div class="g-tabs-bar" role="tablist">${buttons}</div><div class="g-tabs-body">${panels}</div></div>`
    }
    case 'Details':
      return `<details class="g-details"${asBool(p.open) ? ' open' : ''}><summary class="g-details-summary">${esc(asStr(p.title, 'Details'))}</summary><div class="g-stack g-details-body">${asNodes(p.children).map((k) => renderNodeHtml(k, flags)).join('')}</div></details>`
    case 'Divider':
      return `<hr class="g-divider" />`
    case 'Text': {
      const lines = asStr(p.text)
        .split('\n')
        .map((line) => renderInlineMd(line))
        .join('<br />')
      return `<p class="g-text ${toneClass(p.tone)}">${lines}</p>`
    }
    case 'Callout':
      return `<div class="g-callout ${toneClass(p.tone)}">${p.title ? `<div class="g-callout-title">${esc(asStr(p.title))}</div>` : ''}<div class="g-callout-body">${renderInlineMd(asStr(p.text))}</div></div>`
    case 'Draft': {
      const copyId = nextId(flags, 'copy')
      const text = asStr(p.markdown)
      return `<div class="g-code-wrap"><div class="g-code-head"><span class="g-panel-title">${esc(asStr(p.title, 'Draft'))}</span><button type="button" class="g-btn-ghost" data-copy-target="${copyId}">复制</button></div><pre class="g-code" id="${copyId}">${esc(text)}</pre></div>`
    }
    case 'Metric':
      return `<div class="g-metric ${toneClass(p.tone)}"><div class="g-metric-label">${esc(asStr(p.label))}</div><div class="g-metric-value g-num">${esc(asStr(p.value))}</div>${p.note ? `<div class="g-metric-note">${renderInlineMd(asStr(p.note))}</div>` : ''}</div>`
    case 'Badge':
      return `<span class="g-badge ${toneClass(p.tone)}">${esc(asStr(p.text))}</span>`
    case 'Icon':
      return `<span class="g-badge ${toneClass(p.tone)}">${esc(asStr(p.name))}</span>`
    case 'File': {
      const pathStr = asStr(p.path)
      const lineStr = p.line !== undefined ? `:${asStr(p.line)}` : ''
      return `<span class="g-file-chip">${esc(pathStr)}${esc(lineStr)}</span>`
    }
    case 'KeyValue': {
      const pairs: Array<[string, Value]> = []
      if (Array.isArray(p.pairs)) {
        for (const item of p.pairs) {
          if (Array.isArray(item) && item.length >= 2) pairs.push([asStr(item[0]), item[1]])
        }
      } else {
        for (const [k, v] of Object.entries(asRecord(p.pairs))) pairs.push([k, v])
      }
      const rows = pairs
        .map(([k, v]) => {
          const valHtml = isUiNode(v) ? renderNodeHtml(v, flags) : renderInlineMd(asStr(v))
          return `<div class="g-kv-row"><dt>${esc(k)}</dt><dd>${valHtml}</dd></div>`
        })
        .join('')
      return `<div class="g-panel"><dl class="g-kv">${rows}</dl></div>`
    }
    case 'List': {
      const items = Array.isArray(p.items) ? p.items : []
      if (items.length === 0) return ''
      const rows = items
        .map((raw) => {
          const obj = asRecord(raw)
          const title = obj.title !== undefined ? asStr(obj.title) : asStr(raw)
          const detail = obj.detail !== undefined ? asStr(obj.detail) : ''
          const val = obj.value !== undefined ? `<span class="g-badge ${toneClass(obj.tone)}">${esc(asStr(obj.value))}</span>` : ''
          return `<div class="g-list-row"><div class="g-list-main"><div class="g-list-title">${renderInlineMd(title)}</div>${detail ? `<div class="g-muted">${renderInlineMd(detail)}</div>` : ''}</div>${val}</div>`
        })
        .join('')
      return `<div class="g-list">${rows}</div>`
    }
    case 'Sources': {
      const links = Array.isArray(p.links) ? p.links : []
      if (links.length === 0) return ''
      const rows = links
        .map((raw) => {
          const obj = asRecord(raw)
          const url = typeof raw === 'string' ? raw : asStr(obj.url)
          const title = typeof raw === 'string' ? raw : asStr(obj.title, url)
          const note = typeof raw === 'string' ? '' : asStr(obj.note)
          const safeHref = /^https?:\/\//i.test(url) ? url : ''
          const inner = `<div class="g-list-main"><div class="g-list-title">${esc(title)}</div>${note ? `<div class="g-muted">${esc(note)}</div>` : ''}</div><span class="g-muted">↗</span>`
          return safeHref
            ? `<a class="g-list-row g-source-link" href="${esc(safeHref)}" target="_blank" rel="noopener noreferrer">${inner}</a>`
            : `<div class="g-list-row">${inner}</div>`
        })
        .join('')
      return `<div class="g-list">${rows}</div>`
    }
    case 'Table': {
      const cols = Array.isArray(p.columns) ? p.columns.map((c) => asStr(c)) : []
      const rows = Array.isArray(p.rows) ? p.rows : []
      const head = cols.map((c) => `<th>${esc(c)}</th>`).join('')
      const body = rows
        .map((r) => {
          const cells = Array.isArray(r) ? r : []
          return `<tr>${cells
            .map((cell, ci) => {
              if (isUiNode(cell)) return `<td>${renderNodeHtml(cell, flags)}</td>`
              return `<td${ci === 0 ? ' class="g-col-lead"' : ''}>${renderInlineMd(asStr(cell))}</td>`
            })
            .join('')}</tr>`
        })
        .join('')
      return `<div class="g-panel"><div class="g-table-wrap"><table class="g-table"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div></div>`
    }
    case 'Chart':
      return `<div class="g-panel">${renderChartSvg(p)}</div>`
    case 'Sparkline': {
      const vals = Array.isArray(p.values) ? p.values.map((v) => asNum(v)) : []
      const min = Math.min(...vals, 0)
      const max = Math.max(...vals, 1)
      const span = Math.max(1e-6, max - min)
      const W = 200
      const H = 40
      const pts = vals
        .map((v, i) => {
          const x = vals.length === 1 ? W / 2 : (i / (vals.length - 1)) * (W - 8) + 4
          const y = H - 5 - ((v - min) / span) * (H - 10)
          return `${x.toFixed(1)},${y.toFixed(1)}`
        })
        .join(' ')
      const latest = vals.length > 0 ? vals[vals.length - 1] : null
      return `<div class="g-sparkline-box ${toneClass(p.tone)}"><svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><polyline fill="none" stroke="var(--chart-1, #2563eb)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" points="${pts}" /></svg>${latest !== null ? `<span class="g-num g-muted">${esc(latest)}</span>` : ''}</div>`
    }
    case 'Progress': {
      const val = asNum(p.value, 0)
      const max = asNum(p.max, 100)
      const pct = Math.max(0, Math.min(100, (val / Math.max(1e-6, max)) * 100))
      return `<div class="g-progress"><div class="g-row-between"><span class="g-label">${esc(asStr(p.label))}</span><span class="g-num g-muted">${Math.round(pct)}%</span></div><div class="g-bar-track"><div class="g-bar-fill ${toneClass(p.tone)}" style="width:${pct.toFixed(1)}%"></div></div></div>`
    }
    case 'Gauge': {
      const min = asNum(p.min, 0)
      const max = asNum(p.max, 100)
      const val = asNum(p.value, min)
      const frac = Math.max(0, Math.min(1, (val - min) / Math.max(1e-6, max - min)))
      const r = 44
      const circ = Math.PI * r
      return `<div class="g-metric g-gauge-card ${toneClass(p.tone)}"><svg width="116" height="68" viewBox="0 0 116 68"><path d="M 14 58 A 44 44 0 0 1 102 58" fill="none" stroke="var(--muted, #e2e8f0)" stroke-width="8" stroke-linecap="round" /><path d="M 14 58 A 44 44 0 0 1 102 58" fill="none" stroke="var(--primary, #2563eb)" stroke-width="8" stroke-linecap="round" stroke-dasharray="${(frac * circ).toFixed(1)} ${circ.toFixed(1)}" /><text x="58" y="55" text-anchor="middle" font-size="16" font-weight="700" fill="var(--foreground, #171717)">${esc(val)}</text></svg>${p.label ? `<div class="g-metric-label">${esc(asStr(p.label))}</div>` : ''}</div>`
    }
    case 'SegmentedBar': {
      const parts = Array.isArray(p.parts) ? p.parts.map(asRecord) : []
      const unit = asStr(p.unit)
      const total = Math.max(1e-6, parts.reduce((sum, item) => sum + Math.max(0, asNum(item.value)), 0))
      const segs = parts
        .map((item, idx) => {
          const val = Math.max(0, asNum(item.value))
          const pct = (val / total) * 100
          return `<div class="g-seg-part" style="width:${pct.toFixed(2)}%;background:${CHART_PALETTE[idx % CHART_PALETTE.length]}" title="${esc(asStr(item.label))}: ${esc(val)}${esc(unit)} (${Math.round(pct)}%)"></div>`
        })
        .join('')
      const legend = parts
        .map((item, idx) => {
          const val = Math.max(0, asNum(item.value))
          const pct = Math.round((val / total) * 100)
          return `<span class="g-legend-item"><span class="g-dot" style="background:${CHART_PALETTE[idx % CHART_PALETTE.length]}"></span>${esc(asStr(item.label))} <strong class="g-num">${esc(val)}${esc(unit)}</strong> <span class="g-muted">(${pct}%)</span></span>`
        })
        .join('')
      return `<div class="g-panel"><div class="g-seg-track">${segs}</div><div class="g-legend-row">${legend}</div></div>`
    }
    case 'Steps': {
      const items = Array.isArray(p.items) ? p.items.map(asRecord) : []
      const rows = items
        .map((it, idx) => {
          const status = asStr(it.status, 'pending')
          const tone = statusToTone(status)
          return `<div class="g-step-row"><span class="g-step-dot ${tone}">${status === 'done' ? '✓' : idx + 1}</span><div class="g-list-main"><div class="g-list-title">${renderInlineMd(asStr(it.title))}</div>${it.detail ? `<div class="g-muted">${renderInlineMd(asStr(it.detail))}</div>` : ''}</div></div>`
        })
        .join('')
      return `<div class="g-panel"><div class="g-steps">${rows}</div></div>`
    }
    case 'Timeline': {
      const items = Array.isArray(p.items) ? p.items.map(asRecord) : []
      const rows = items
        .map((it) => {
          const time = asStr(it.time)
          return `<div class="g-tl-row"><div class="g-tl-rail"><span class="g-tl-dot ${toneClass(it.tone)}"></span></div><div class="g-list-main"><div class="g-row-between"><strong class="g-list-title">${renderInlineMd(asStr(it.title))}</strong>${time ? `<span class="g-badge ${toneClass(it.tone)}">${esc(time)}</span>` : ''}</div>${it.detail ? `<div class="g-muted">${renderInlineMd(asStr(it.detail))}</div>` : ''}</div></div>`
        })
        .join('')
      return `<div class="g-panel"><div class="g-timeline">${rows}</div></div>`
    }
    case 'Code': {
      const copyId = nextId(flags, 'copy')
      const lang = asStr(p.language, 'text')
      return `<div class="g-code-wrap"><div class="g-code-head"><span class="g-muted g-mono">${esc(lang)}</span><button type="button" class="g-btn-ghost" data-copy-target="${copyId}">复制</button></div><pre class="g-code" id="${copyId}"><code>${esc(asStr(p.code))}</code></pre></div>`
    }
    case 'Diff': {
      const lines = asStr(p.patch)
        .split('\n')
        .map((line) => {
          const cls =
            line.startsWith('+') && !line.startsWith('+++')
              ? 'g-diff-add'
              : line.startsWith('-') && !line.startsWith('---')
                ? 'g-diff-del'
                : line.startsWith('@@')
                  ? 'g-diff-hunk'
                  : 'g-diff-ctx'
          return `<div class="${cls}">${esc(line || ' ')}</div>`
        })
        .join('')
      return `<div class="g-code-wrap"><pre class="g-code g-diff">${lines}</pre></div>`
    }
    case 'Plan': {
      const steps = Array.isArray(p.steps) ? p.steps.map(asRecord) : []
      const planId = nextId(flags, 'plan')
      const rows = steps
        .map((s, idx) => {
          const risk = asStr(s.risk)
          const est = asStr(s.estimate)
          const optional = asBool(s.optional)
          const files = Array.isArray(s.files)
            ? s.files.map((f) => `<span class="g-file-chip">${esc(asStr(f))}</span>`).join('')
            : ''
          return `<label class="g-plan-item${optional ? ' is-optional' : ''}">
            <input type="checkbox" class="g-plan-cb" ${optional ? '' : 'checked'} data-plan-cb="1" />
            <div class="g-plan-body">
              <div class="g-row-between">
                <strong class="g-plan-title">${idx + 1}. ${esc(asStr(s.title))}</strong>
                <span class="g-chip-row">
                  ${optional ? `<span class="g-badge tone-neutral">可选</span>` : ''}
                  ${risk ? `<span class="g-badge ${statusToTone(risk)}">risk: ${esc(risk)}</span>` : ''}
                  ${est ? `<span class="g-badge tone-info g-num">${esc(est)}</span>` : ''}
                </span>
              </div>
              ${s.detail ? `<div class="g-muted">${renderInlineMd(asStr(s.detail))}</div>` : ''}
              ${files ? `<div class="g-chip-row g-files-row">${files}</div>` : ''}
            </div>
          </label>`
        })
        .join('')
      const initialChecked = steps.filter((s) => !asBool(s.optional)).length
      return `<div class="g-panel g-plan" id="${planId}" data-plan-widget="1">
        <div class="g-panel-head">
          <span class="g-panel-title">实施步骤 <span class="g-panel-sub">可勾选调整范围</span></span>
          <span class="g-badge tone-info g-num" data-plan-count="1">已选 ${initialChecked} / ${steps.length}</span>
        </div>
        <div class="g-plan-list">${rows}</div>
      </div>`
    }
    case 'Decision':
      return renderDecisionHtml(p, flags)
    case 'Findings': {
      const items = Array.isArray(p.items) ? p.items.map(asRecord) : []
      const findingsId = nextId(flags, 'find')
      const counts: Record<string, number> = {}
      const normalized = items.map((it) => {
        const rawSev = asStr(it.severity, 'info')
        const sev = normalizeSeverity(rawSev)
        counts[sev] = (counts[sev] ?? 0) + 1
        return { it, rawSev, sev }
      })
      const order = ['critical', 'high', 'medium', 'low', 'info']
      const present = order.filter((s) => (counts[s] ?? 0) > 0)
      const filterBar =
        present.length > 1
          ? `<div class="g-filter-bar"><button type="button" class="g-filter-btn is-active" data-sev-filter="all">全部 (${items.length})</button>${present.map((s) => `<button type="button" class="g-filter-btn" data-sev-filter="${s}">${esc(s)} (${counts[s]})</button>`).join('')}</div>`
          : ''
      const cards = normalized
        .map(({ it, rawSev, sev }) => {
          const tone = statusToTone(sev)
          const fileLoc = it.file ? `${asStr(it.file)}${it.line ? `:${asStr(it.line)}` : ''}` : ''
          return `<div class="g-finding-item ${tone}" data-sev="${sev}">
            <div class="g-row-between">
              <strong class="g-list-title">${esc(asStr(it.title, 'Finding'))}</strong>
              <span class="g-badge ${tone}">${esc(rawSev)}</span>
            </div>
            ${fileLoc ? `<div class="g-files-row"><span class="g-file-chip">${esc(fileLoc)}</span></div>` : ''}
            ${it.detail ? `<div class="g-finding-detail">${renderInlineMd(asStr(it.detail))}</div>` : ''}
            ${it.fix ? `<div class="g-finding-fix"><strong>建议修复：</strong>${renderInlineMd(asStr(it.fix))}</div>` : ''}
          </div>`
        })
        .join('')
      return `<div class="g-panel" id="${findingsId}" data-findings-widget="1">
        ${p.title || filterBar ? `<div class="g-panel-head">${p.title ? `<span class="g-panel-title">${esc(asStr(p.title))}</span>` : '<span class="g-panel-title">审查发现</span>'}${filterBar}</div>` : ''}
        <div class="g-stack">${cards}</div>
      </div>`
    }
    case 'Estimate':
      return renderEstimateHtml(p)
    case 'Status': {
      const items = Array.isArray(p.items) ? p.items.map(asRecord) : []
      const rows = items
        .map((it) => {
          const status = asStr(it.status, 'info')
          const tone = statusToTone(status)
          const hasProg = it.progress !== undefined
          const pct = hasProg ? Math.max(0, Math.min(100, asNum(it.progress, 0))) : 0
          const meta = [it.owner && `Owner: ${asStr(it.owner)}`, it.due && `Due: ${asStr(it.due)}`, it.note && asStr(it.note)]
            .filter(Boolean)
            .join(' · ')
          return `<div class="g-status-item">
            <div class="g-row-between"><strong>${esc(asStr(it.name))}</strong><span class="g-badge ${tone}">${esc(status)}</span></div>
            ${hasProg ? `<div class="g-bar-track"><div class="g-bar-fill ${tone}" style="width:${pct}%"></div></div>` : ''}
            ${meta ? `<div class="g-muted">${esc(meta)}</div>` : ''}
          </div>`
        })
        .join('')
      return `<div class="g-panel"><div class="g-stack">${rows}</div></div>`
    }
    case 'Roadmap': {
      const items = Array.isArray(p.items) ? p.items.map(asRecord) : []
      const parsedDates = items.map((it) => ({
        start: Date.parse(asStr(it.start)),
        end: Date.parse(asStr(it.end)),
      }))
      const validStarts = parsedDates.map((d) => d.start).filter(Number.isFinite)
      const validEnds = parsedDates.map((d) => d.end).filter(Number.isFinite)
      const minT = validStarts.length ? Math.min(...validStarts) : 0
      const maxT = validEnds.length ? Math.max(...validEnds) : 0
      const span = maxT > minT ? maxT - minT : 0

      const rows = items
        .map((it, idx) => {
          const status = asStr(it.status, 'planned')
          const tone = statusToTone(status)
          const d = parsedDates[idx]
          const hasBar = span > 0 && Number.isFinite(d.start) && Number.isFinite(d.end)
          const left = hasBar ? Math.max(0, ((d.start - minT) / span) * 100) : 0
          const width = hasBar ? Math.max(4, Math.min(100 - left, ((Math.max(d.end, d.start) - d.start) / span) * 100)) : 0
          return `<div class="g-status-item">
            <div class="g-row-between">
              <span class="g-row"><strong>${esc(asStr(it.title))}</strong>${it.lane ? `<span class="g-badge tone-neutral">${esc(asStr(it.lane))}</span>` : ''}</span>
              <span class="g-badge ${tone} g-num">${esc(asStr(it.start))} → ${esc(asStr(it.end))}</span>
            </div>
            ${hasBar ? `<div class="g-range-bar"><div class="g-range-span ${tone}" style="left:${left.toFixed(1)}%;width:${width.toFixed(1)}%"></div></div>` : ''}
          </div>`
        })
        .join('')
      return `<div class="g-panel"><div class="g-stack">${rows}</div></div>`
    }
    case 'Json':
      return `<div class="g-panel">${p.label ? `<div class="g-panel-head"><span class="g-panel-title">${esc(asStr(p.label))}</span></div>` : ''}${renderJsonHtml(p.value ?? null)}</div>`
    case 'Slider':
    case 'Stepper':
    case 'Toggle':
    case 'Choice':
    case 'Radio':
    case 'Select':
    case 'Checklist':
    case 'Input':
    case 'DateInput':
    case 'TextArea':
    case 'Rating':
    case 'Swatches':
    case 'Form':
    case 'Other':
    case 'FollowUps': {
      flags.needsHostPanelNote = true
      const kids = asNodes(p.children).map((k) => renderNodeHtml(k, flags)).join('')
      if (node.type === 'Form' && kids) {
        return `<div class="g-panel"><div class="g-stack">${kids}</div></div>`
      }
      if (node.type === 'FollowUps' && Array.isArray(p.prompts)) {
        return `<div class="g-chip-row">${p.prompts.map((x) => `<span class="g-pill-static">↳ ${esc(asStr(x))}</span>`).join('')}</div>`
      }
      const valText = Array.isArray(p.value) ? p.value.map((v) => asStr(v)).join(', ') : asStr(p.value)
      return `<div class="g-pill-static"><span class="g-muted">${esc(asStr(p.label, node.type))}</span>${valText ? `<strong>${esc(valText)}</strong>` : ''}</div>`
    }
    case 'Button':
      return `<span class="g-btn-static ${asStr(p.variant) === 'primary' ? 'is-primary' : ''}">${esc(asStr(p.label))}</span>`
    default: {
      flags.needsHostPanelNote = true
      const kids = asNodes(p.children).map((k) => renderNodeHtml(k, flags)).join('')
      return `<div class="g-panel"><div class="g-row-between"><span class="g-badge tone-info">${esc(node.type)}</span><span class="g-muted">Open Gen-UI Gallery for full view</span></div>${kids ? `<div class="g-stack" style="margin-top:8px">${kids}</div>` : ''}</div>`
    }
  }
}

const INLINE_SCRIPT = `(() => {
  const PALETTE = [
    'var(--chart-1, #2563eb)',
    'var(--chart-2, #10b981)',
    'var(--chart-3, #f59e0b)',
    'var(--chart-4, #8b5cf6)',
    'var(--chart-5, #ef4444)'
  ];

  // Tabs switching
  document.querySelectorAll('[data-tabs-widget]').forEach((root) => {
    const btns = Array.from(root.querySelectorAll(':scope > .g-tabs-bar > [data-tab-idx]'));
    const panels = Array.from(root.querySelectorAll(':scope > .g-tabs-body > [data-tab-panel]'));
    const activate = (idx) => {
      btns.forEach((b, i) => {
        const on = i === idx;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-selected', on ? 'true' : 'false');
      });
      panels.forEach((p, i) => {
        const on = i === idx;
        p.classList.toggle('is-active', on);
        p.hidden = !on;
      });
    };
    btns.forEach((b, i) => b.addEventListener('click', () => activate(i)));
  });

  // Decision live weight sliders & re-ranking
  document.querySelectorAll('[data-decision-widget]').forEach((root) => {
    const dataEl = root.querySelector('[data-dec-data]');
    if (!dataEl) return;
    let model;
    try { model = JSON.parse(dataEl.textContent || '{}'); } catch { return; }
    const sliders = Array.from(root.querySelectorAll('[data-w-idx]'));
    const cardsHost = root.querySelector('[data-dec-cards]');
    const tbody = root.querySelector('[data-dec-tbody]');
    const resetBtn = root.querySelector('[data-w-reset]');
    const cardMap = new Map();
    if (cardsHost) {
      Array.from(cardsHost.children).forEach((el) => {
        const idx = Number(el.getAttribute('data-opt-index'));
        if (Number.isFinite(idx)) cardMap.set(idx, el);
      });
    }
    const maxPerCrit = model.criteria.map((_, ci) =>
      Math.max(0, ...model.options.map((o) => (o.scores[ci] == null ? 0 : o.scores[ci])))
    );

    const update = () => {
      const weights = sliders.map((s) => Math.max(0, Number(s.value) || 0));
      const wSum = weights.reduce((a, b) => a + b, 0);
      weights.forEach((w, i) => {
        const pct = wSum > 0 ? Math.round((w / wSum) * 100) : 0;
        const valEl = root.querySelector('[data-w-val="' + i + '"]');
        if (valEl) valEl.innerHTML = w + ' <span class="g-muted">(' + pct + '%)</span>';
        const thEl = root.querySelector('[data-th-pct="' + i + '"]');
        if (thEl) thEl.textContent = pct + '%';
      });
      const ranked = model.options.map((opt, index) => {
        const total = wSum === 0 ? 0 : opt.scores.reduce((acc, sc, ci) => acc + weights[ci] * (sc == null ? 0 : sc), 0) / wSum;
        return { index, opt, total };
      }).sort((a, b) => b.total - a.total || a.index - b.index);

      if (cardsHost) {
        ranked.forEach((entry, rankIdx) => {
          const card = cardMap.get(entry.index);
          if (!card) return;
          const isWinner = rankIdx === 0 && model.options.length > 1;
          card.classList.toggle('is-winner', isWinner);
          const badge = card.querySelector('.g-badge');
          if (badge) {
            badge.className = 'g-badge ' + (isWinner ? 'badge-primary' : 'tone-neutral');
            badge.textContent = isWinner ? '推荐 · #1' : '#' + (rankIdx + 1);
          }
          const scoreEl = card.querySelector('.g-score-num');
          if (scoreEl) scoreEl.textContent = entry.total.toFixed(2);
          const barEl = card.querySelector('.g-bar-fill');
          if (barEl) {
            const pct = Math.max(0, Math.min(100, (entry.total / Math.max(1, model.scale)) * 100));
            barEl.style.width = pct.toFixed(1) + '%';
          }
          cardsHost.appendChild(card);
        });
      }

      if (tbody) {
        tbody.textContent = '';
        ranked.forEach((entry, rankIdx) => {
          const tr = document.createElement('tr');
          if (rankIdx === 0) tr.className = 'is-winner-row';
          const tdName = document.createElement('td');
          const wrap = document.createElement('span');
          wrap.className = 'g-opt-cell';
          const dot = document.createElement('span');
          dot.className = 'g-dot';
          dot.style.background = PALETTE[entry.index % PALETTE.length];
          const strong = document.createElement('strong');
          strong.textContent = entry.opt.name;
          wrap.append(dot, strong);
          tdName.appendChild(wrap);
          tr.appendChild(tdName);
          model.criteria.forEach((_, ci) => {
            const td = document.createElement('td');
            const sc = entry.opt.scores[ci];
            const isBest = sc != null && sc === maxPerCrit[ci] && maxPerCrit[ci] > 0;
            td.className = 'g-num' + (isBest ? ' g-cell-best' : '');
            td.textContent = sc == null ? '—' : String(sc);
            tr.appendChild(td);
          });
          const tdTot = document.createElement('td');
          tdTot.className = 'g-num g-td-right';
          const totStrong = document.createElement('strong');
          totStrong.textContent = entry.total.toFixed(2);
          tdTot.appendChild(totStrong);
          tr.appendChild(tdTot);
          tbody.appendChild(tr);
        });
      }
    };

    sliders.forEach((s) => s.addEventListener('input', update));
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        sliders.forEach((s, i) => { s.value = String(model.criteria[i]?.weight ?? 1); });
        update();
      });
    }
  });

  // Plan checklist counter
  document.querySelectorAll('[data-plan-widget]').forEach((root) => {
    const cbs = Array.from(root.querySelectorAll('[data-plan-cb]'));
    const countEl = root.querySelector('[data-plan-count]');
    const sync = () => {
      const checked = cbs.filter((c) => c.checked).length;
      if (countEl) countEl.textContent = '已选 ' + checked + ' / ' + cbs.length;
    };
    cbs.forEach((c) => c.addEventListener('change', sync));
  });

  // Findings severity filter
  document.querySelectorAll('[data-findings-widget]').forEach((root) => {
    const btns = Array.from(root.querySelectorAll('[data-sev-filter]'));
    const items = Array.from(root.querySelectorAll('[data-sev]'));
    btns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const sev = btn.getAttribute('data-sev-filter');
        btns.forEach((b) => b.classList.toggle('is-active', b === btn));
        items.forEach((it) => {
          it.hidden = sev !== 'all' && it.getAttribute('data-sev') !== sev;
        });
      });
    });
  });

  // Copy buttons
  document.querySelectorAll('[data-copy-target]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-copy-target');
      const target = id && document.getElementById(id);
      if (!target || !navigator.clipboard) return;
      navigator.clipboard.writeText(target.textContent || '').then(() => {
        const orig = btn.textContent;
        btn.textContent = '已复制';
        setTimeout(() => { btn.textContent = orig; }, 1400);
      }).catch(() => {});
    });
  });
})();`

export function renderSpecToStandaloneHtml(source: string, title?: string): string {
  const { program, diagnostics } = compile(source)
  const heading = title?.trim() || 'Generative UI'
  const flags: RenderFlags = { needsHostPanelNote: false, uid: 0 }

  let bodyHtml = ''
  if (!program) {
    bodyHtml = `<div class="g-callout tone-bad"><div class="g-callout-title">Spec diagnostics</div><pre class="g-code">${esc(diagnostics.map((d) => `${d.line}:${d.column} ${d.severity}: ${d.message}`).join('\n'))}</pre></div>`
  } else {
    const state = initialState(program)
    const { roots } = evaluate(program, state, new Map())
    const singleRootCard = roots.length === 1 && roots[0].type === 'Card'
    bodyHtml = singleRootCard
      ? renderNodeHtml(roots[0], flags, true)
      : `<div class="g-root"><div class="g-stack">${roots.map((r) => renderNodeHtml(r, flags, false)).join('')}</div></div>`
  }

  const footNote = flags.needsHostPanelNote
    ? `<div class="g-foot-note">部分 $state 表单控件支持在右侧栏 Gen-UI Gallery 面板完整联动</div>`
    : ''

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(heading)}</title>
<style>
  *, *::before, *::after { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: var(--background, #ffffff);
    color: var(--foreground, #171717);
    font-family: var(--font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif);
    font-size: 13px;
    line-height: 1.5;
    -webkit-font-smoothing: antialiased;
  }

  .g-root { width: 100%; display: flex; flex-direction: column; gap: 12px; }
  .g-root-header { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; }
  .g-root-title { margin: 0; font-size: 15px; font-weight: 700; letter-spacing: -0.01em; color: var(--foreground, #171717); }

  .g-stack { display: flex; flex-direction: column; gap: 12px; }
  .g-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .g-row-between { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
  .g-row-grid { display: grid; grid-template-columns: repeat(var(--row-cols, 2), minmax(0, 1fr)); gap: 10px; }
  @media (max-width: 640px) {
    .g-row-grid { grid-template-columns: 1fr; }
  }

  .g-panel {
    background: var(--card, #f8fafc);
    color: var(--card-foreground, #171717);
    border: 1px solid var(--border, #e2e8f0);
    border-radius: var(--radius, 8px);
    padding: 16px;
  }
  .g-panel-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
    margin-bottom: 10px;
  }
  .g-panel-title { font-size: 13px; font-weight: 700; color: var(--card-foreground, #171717); }
  .g-panel-sub { font-size: 11.5px; font-weight: 400; color: var(--muted-foreground, #64748b); margin-left: 6px; }

  /* Metric */
  .g-metric {
    background: var(--card, #f8fafc);
    color: var(--card-foreground, #171717);
    border: 1px solid var(--border, #e2e8f0);
    border-radius: var(--radius, 8px);
    padding: 14px 16px;
    display: flex;
    flex-direction: column;
    gap: 4px;
    position: relative;
    overflow: hidden;
  }
  .g-metric::before {
    content: "";
    position: absolute;
    inset: 0 0 auto 0;
    height: 2.5px;
    background: transparent;
  }
  .g-metric.tone-good::before { background: var(--chart-2, #10b981); }
  .g-metric.tone-warn::before { background: var(--chart-3, #f59e0b); }
  .g-metric.tone-bad::before { background: var(--destructive, #dc2626); }
  .g-metric.tone-info::before { background: var(--primary, #2563eb); }
  .g-metric-label { font-size: 11.5px; font-weight: 500; color: var(--muted-foreground, #64748b); }
  .g-metric-value { font-size: 22px; font-weight: 700; letter-spacing: -0.02em; line-height: 1.2; color: var(--foreground, #171717); }
  .g-metric.tone-good .g-metric-value { color: var(--chart-2, #059669); }
  .g-metric.tone-warn .g-metric-value { color: var(--chart-3, #d97706); }
  .g-metric.tone-bad .g-metric-value { color: var(--destructive, #dc2626); }
  .g-metric.tone-info .g-metric-value { color: var(--primary, #2563eb); }
  .g-metric-note { font-size: 11.5px; color: var(--muted-foreground, #64748b); line-height: 1.4; }
  .g-gauge-card { align-items: center; text-align: center; }

  /* Tabs */
  .g-tabs { display: flex; flex-direction: column; gap: 12px; }
  .g-tabs-bar {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    border-bottom: 1px solid var(--border, #e2e8f0);
    padding-bottom: 8px;
  }
  .g-tab-btn {
    appearance: none;
    border: 1px solid var(--border, #e2e8f0);
    background: var(--card, #f8fafc);
    color: var(--muted-foreground, #64748b);
    border-radius: calc(var(--radius, 8px) - 2px);
    padding: 5px 12px;
    font: inherit;
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
  }
  .g-tab-btn:hover { background: var(--accent, #f1f5f9); color: var(--accent-foreground, #0f172a); }
  .g-tab-btn.is-active {
    background: var(--primary, #2563eb);
    color: var(--primary-foreground, #ffffff);
    border-color: var(--primary, #2563eb);
    font-weight: 600;
  }

  /* Decision */
  .g-decision { display: flex; flex-direction: column; gap: 12px; }
  .g-weight-panel { padding: 14px 16px; }
  .g-weight-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px 14px; }
  .g-weight-item { display: flex; flex-direction: column; gap: 4px; }
  .g-weight-head { display: flex; justify-content: space-between; align-items: baseline; gap: 6px; font-size: 12px; }
  .g-weight-name { font-weight: 600; color: var(--foreground, #171717); }
  .g-weight-val { font-size: 11px; color: var(--foreground, #171717); white-space: nowrap; }
  .g-slider { width: 100%; accent-color: var(--primary, #2563eb); cursor: pointer; margin: 0; }

  .g-opt-grid { display: grid; grid-template-columns: repeat(var(--opt-cols, 3), minmax(0, 1fr)); gap: 12px; }
  @media (max-width: 680px) { .g-opt-grid { grid-template-columns: 1fr; } }
  .g-opt-card {
    background: var(--card, #f8fafc);
    color: var(--card-foreground, #171717);
    border: 1px solid var(--border, #e2e8f0);
    border-radius: var(--radius, 8px);
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    transition: border-color 0.2s ease, box-shadow 0.2s ease;
  }
  .g-opt-card.is-winner {
    border-color: var(--primary, #2563eb);
    box-shadow: 0 0 0 1px var(--primary, #2563eb);
  }
  .g-opt-name-wrap { display: flex; align-items: center; gap: 7px; min-width: 0; }
  .g-opt-name { font-size: 14px; font-weight: 700; line-height: 1.3; }
  .g-score-row { display: flex; align-items: baseline; gap: 4px; }
  .g-score-num { font-size: 26px; font-weight: 700; letter-spacing: -0.02em; line-height: 1.1; }
  .g-score-max { font-size: 12px; color: var(--muted-foreground, #64748b); }
  .g-opt-note { margin: 2px 0 0; font-size: 12px; color: var(--muted-foreground, #64748b); padding-top: 6px; border-top: 1px solid var(--border, #e2e8f0); }
  .g-procon-list { margin: 2px 0 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 4px; font-size: 12px; }
  .g-pro, .g-con { padding-left: 14px; position: relative; line-height: 1.45; }
  .g-pro::before { content: "+"; position: absolute; left: 0; font-weight: 700; color: var(--chart-2, #059669); }
  .g-con::before { content: "−"; position: absolute; left: 0; font-weight: 700; color: var(--destructive, #dc2626); }
  .g-opt-cell { display: inline-flex; align-items: center; gap: 7px; }
  .g-th-sub { font-size: 10.5px; font-weight: 500; color: var(--muted-foreground, #64748b); margin-top: 1px; }
  .g-cell-best { color: var(--primary, #2563eb); font-weight: 700; }
  .is-winner-row td { background: color-mix(in srgb, var(--primary, #2563eb) 6%, transparent); }

  /* Callout */
  .g-callout {
    border: 1px solid var(--border, #e2e8f0);
    border-left: 3px solid var(--primary, #2563eb);
    border-radius: var(--radius, 8px);
    padding: 12px 14px;
    background: var(--card, #f8fafc);
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .g-callout.tone-good { border-left-color: var(--chart-2, #10b981); }
  .g-callout.tone-warn { border-left-color: var(--chart-3, #f59e0b); }
  .g-callout.tone-bad { border-left-color: var(--destructive, #dc2626); }
  .g-callout.tone-info { border-left-color: var(--primary, #2563eb); }
  .g-callout-title { font-weight: 700; font-size: 12.5px; color: var(--foreground, #171717); }
  .g-callout-body { color: var(--card-foreground, #171717); font-size: 12.5px; }

  /* Badges & chips */
  .g-badge {
    display: inline-flex;
    align-items: center;
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
    white-space: nowrap;
    background: var(--secondary, #e2e8f0);
    color: var(--secondary-foreground, #334155);
  }
  .g-badge.badge-primary { background: var(--primary, #2563eb); color: var(--primary-foreground, #ffffff); }
  .g-badge.tone-good { background: rgba(16, 185, 129, 0.14); color: var(--chart-2, #059669); }
  .g-badge.tone-warn { background: rgba(245, 158, 11, 0.16); color: var(--chart-3, #b45309); }
  .g-badge.tone-bad { background: rgba(239, 68, 68, 0.14); color: var(--destructive, #dc2626); }
  .g-badge.tone-info { background: rgba(37, 99, 235, 0.12); color: var(--primary, #2563eb); }

  .g-chip-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .g-files-row { margin-top: 4px; }
  .g-file-chip {
    display: inline-flex;
    padding: 1px 6px;
    border-radius: 5px;
    font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
    font-size: 11px;
    background: var(--muted, #e2e8f0);
    color: var(--foreground, #171717);
  }
  .g-inline-code {
    font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
    font-size: 0.9em;
    padding: 1px 4px;
    border-radius: 4px;
    background: var(--muted, #e2e8f0);
  }

  /* Typography & utilities */
  .g-num { font-variant-numeric: tabular-nums; font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace); }
  .g-mono { font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace); font-size: 11.5px; }
  .g-muted { color: var(--muted-foreground, #64748b); font-size: 12px; }
  .g-label { font-size: 12px; font-weight: 500; }
  .g-text { margin: 0; }
  .g-text.tone-good { color: var(--chart-2, #059669); }
  .g-text.tone-warn { color: var(--chart-3, #b45309); }
  .g-text.tone-bad { color: var(--destructive, #dc2626); }
  .g-text.tone-info { color: var(--primary, #2563eb); }
  .g-divider { border: 0; border-top: 1px solid var(--border, #e2e8f0); margin: 2px 0; }
  .g-dot { width: 9px; height: 9px; border-radius: 999px; display: inline-block; flex-shrink: 0; }

  /* Buttons */
  .g-btn-ghost {
    appearance: none;
    border: 1px solid var(--border, #e2e8f0);
    background: transparent;
    color: var(--muted-foreground, #64748b);
    border-radius: calc(var(--radius, 8px) - 2px);
    padding: 3px 9px;
    font: inherit;
    font-size: 11.5px;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s ease, color 0.15s ease;
  }
  .g-btn-ghost:hover { background: var(--accent, #f1f5f9); color: var(--accent-foreground, #0f172a); }
  .g-btn-static {
    display: inline-flex;
    padding: 5px 12px;
    border-radius: calc(var(--radius, 8px) - 2px);
    border: 1px solid var(--border, #e2e8f0);
    background: var(--card, #f8fafc);
    font-size: 12px;
    font-weight: 500;
  }
  .g-btn-static.is-primary { background: var(--primary, #2563eb); color: var(--primary-foreground, #ffffff); border-color: transparent; }
  .g-pill-static {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 5px 10px;
    border-radius: calc(var(--radius, 8px) - 2px);
    border: 1px solid var(--border, #e2e8f0);
    background: var(--card, #f8fafc);
    font-size: 12px;
  }

  /* Tables */
  .g-table-wrap { overflow-x: auto; }
  .g-table { width: 100%; border-collapse: collapse; font-size: 12px; }
  .g-table th, .g-table td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--border, #e2e8f0); vertical-align: top; }
  .g-table th { font-weight: 600; color: var(--muted-foreground, #64748b); white-space: nowrap; }
  .g-table tbody tr:last-child td { border-bottom: none; }
  .g-table tbody tr:hover td { background: color-mix(in srgb, var(--accent, #f1f5f9) 45%, transparent); }
  .g-col-lead { font-weight: 600; white-space: nowrap; }
  .g-th-right, .g-td-right { text-align: right; }

  /* Bars & progress */
  .g-progress { display: flex; flex-direction: column; gap: 5px; }
  .g-bar-track { height: 7px; border-radius: 999px; background: var(--muted, #e2e8f0); overflow: hidden; }
  .g-bar-fill { height: 100%; border-radius: 999px; background: var(--primary, #2563eb); transition: width 0.25s ease; }
  .g-bar-fill.tone-good { background: var(--chart-2, #10b981); }
  .g-bar-fill.tone-warn { background: var(--chart-3, #f59e0b); }
  .g-bar-fill.tone-bad { background: var(--destructive, #dc2626); }
  .g-range-bar { position: relative; height: 8px; border-radius: 999px; background: var(--muted, #e2e8f0); min-width: 80px; }
  .g-range-span { position: absolute; top: 0; bottom: 0; border-radius: 999px; background: color-mix(in srgb, var(--primary, #2563eb) 35%, transparent); }
  .g-range-span.tone-good { background: var(--chart-2, #10b981); }
  .g-range-span.tone-warn { background: var(--chart-3, #f59e0b); }
  .g-range-span.tone-bad { background: var(--destructive, #dc2626); }
  .g-range-span.tone-info { background: var(--primary, #2563eb); }
  .g-range-dot { position: absolute; top: 50%; width: 8px; height: 8px; border-radius: 999px; background: var(--primary, #2563eb); transform: translate(-50%, -50%); }
  .g-seg-track { display: flex; height: 10px; border-radius: 999px; overflow: hidden; gap: 2px; }
  .g-seg-part { height: 100%; }

  /* Charts */
  .g-chart-box { display: flex; flex-direction: column; gap: 8px; }
  .g-pie-wrap { display: flex; gap: 18px; align-items: center; flex-wrap: wrap; }
  .g-pie-legend { flex: 1; min-width: 180px; display: flex; flex-direction: column; gap: 6px; font-size: 12px; }
  .g-pie-leg-row { display: flex; justify-content: space-between; align-items: center; gap: 10px; }
  .g-radar-wrap { display: flex; flex-direction: column; align-items: center; gap: 8px; }
  .g-legend-row { display: flex; flex-wrap: wrap; gap: 14px; font-size: 12px; color: var(--muted-foreground, #64748b); }
  .g-legend-item { display: inline-flex; align-items: center; gap: 6px; }
  .g-sparkline-box { display: inline-flex; align-items: center; gap: 10px; }
  .g-funnel-row { display: flex; flex-direction: column; gap: 4px; }

  /* Lists, KV, Steps, Timeline, Status */
  .g-kv { margin: 0; display: flex; flex-direction: column; gap: 8px; }
  .g-kv-row { display: flex; justify-content: space-between; gap: 14px; padding-bottom: 7px; border-bottom: 1px solid var(--border, #e2e8f0); }
  .g-kv-row:last-child { padding-bottom: 0; border-bottom: none; }
  .g-kv-row dt { color: var(--muted-foreground, #64748b); }
  .g-kv-row dd { margin: 0; font-weight: 500; text-align: right; }

  .g-list { display: flex; flex-direction: column; gap: 8px; }
  .g-list-row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    padding: 11px 14px;
    border: 1px solid var(--border, #e2e8f0);
    border-radius: var(--radius, 8px);
    background: var(--card, #f8fafc);
    color: inherit;
    text-decoration: none;
  }
  .g-source-link:hover { background: var(--accent, #f1f5f9); color: var(--accent-foreground, #0f172a); }
  .g-list-main { display: flex; flex-direction: column; gap: 3px; min-width: 0; flex: 1; }
  .g-list-title { font-weight: 600; color: var(--foreground, #171717); }

  .g-steps, .g-timeline { display: flex; flex-direction: column; gap: 10px; }
  .g-step-row, .g-tl-row { display: flex; align-items: flex-start; gap: 10px; }
  .g-step-dot {
    width: 22px;
    height: 22px;
    border-radius: 999px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 11px;
    font-weight: 700;
    flex-shrink: 0;
    background: var(--secondary, #e2e8f0);
    color: var(--secondary-foreground, #334155);
  }
  .g-step-dot.tone-good { background: rgba(16, 185, 129, 0.16); color: var(--chart-2, #059669); }
  .g-step-dot.tone-warn { background: rgba(245, 158, 11, 0.16); color: var(--chart-3, #b45309); }
  .g-step-dot.tone-bad { background: rgba(239, 68, 68, 0.16); color: var(--destructive, #dc2626); }
  .g-step-dot.tone-info { background: rgba(37, 99, 235, 0.14); color: var(--primary, #2563eb); }
  .g-tl-rail { padding-top: 5px; display: flex; flex-direction: column; align-items: center; }
  .g-tl-dot { width: 9px; height: 9px; border-radius: 999px; background: var(--primary, #2563eb); }
  .g-tl-dot.tone-good { background: var(--chart-2, #10b981); }
  .g-tl-dot.tone-warn { background: var(--chart-3, #f59e0b); }
  .g-tl-dot.tone-bad { background: var(--destructive, #dc2626); }

  .g-status-item { display: flex; flex-direction: column; gap: 6px; padding-bottom: 10px; border-bottom: 1px solid var(--border, #e2e8f0); }
  .g-status-item:last-child { padding-bottom: 0; border-bottom: none; }

  /* Plan */
  .g-plan-list { display: flex; flex-direction: column; gap: 8px; }
  .g-plan-item {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    padding: 10px 12px;
    border: 1px solid var(--border, #e2e8f0);
    border-radius: calc(var(--radius, 8px) - 2px);
    background: var(--background, #ffffff);
    cursor: pointer;
  }
  .g-plan-item.is-optional { border-style: dashed; }
  .g-plan-cb { margin-top: 3px; accent-color: var(--primary, #2563eb); cursor: pointer; flex-shrink: 0; }
  .g-plan-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
  .g-plan-title { font-size: 12.5px; color: var(--foreground, #171717); }

  /* Findings */
  .g-filter-bar { display: flex; flex-wrap: wrap; gap: 5px; }
  .g-filter-btn {
    appearance: none;
    border: 1px solid var(--border, #e2e8f0);
    background: var(--background, #ffffff);
    color: var(--muted-foreground, #64748b);
    border-radius: 999px;
    padding: 2px 9px;
    font: inherit;
    font-size: 11px;
    font-weight: 500;
    cursor: pointer;
  }
  .g-filter-btn.is-active { background: var(--primary, #2563eb); color: var(--primary-foreground, #ffffff); border-color: var(--primary, #2563eb); }
  .g-finding-item {
    padding: 11px 13px;
    border: 1px solid var(--border, #e2e8f0);
    border-left: 3px solid var(--primary, #2563eb);
    border-radius: calc(var(--radius, 8px) - 2px);
    background: var(--background, #ffffff);
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .g-finding-item.tone-bad { border-left-color: var(--destructive, #dc2626); }
  .g-finding-item.tone-warn { border-left-color: var(--chart-3, #f59e0b); }
  .g-finding-item.tone-good { border-left-color: var(--chart-2, #10b981); }
  .g-finding-detail { font-size: 12.5px; }
  .g-finding-fix { font-size: 12px; color: var(--muted-foreground, #64748b); padding-top: 4px; border-top: 1px dashed var(--border, #e2e8f0); }

  /* Code & Diff */
  .g-code-wrap { border: 1px solid var(--border, #e2e8f0); border-radius: var(--radius, 8px); overflow: hidden; background: var(--card, #f8fafc); }
  .g-code-head { display: flex; align-items: center; justify-content: space-between; padding: 6px 12px; border-bottom: 1px solid var(--border, #e2e8f0); }
  .g-code { margin: 0; padding: 12px; overflow-x: auto; font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace); font-size: 12px; line-height: 1.5; background: var(--background, #ffffff); }
  .g-diff-add { color: var(--chart-2, #059669); background: rgba(16, 185, 129, 0.08); padding: 0 4px; }
  .g-diff-del { color: var(--destructive, #dc2626); background: rgba(239, 68, 68, 0.08); padding: 0 4px; }
  .g-diff-hunk { color: var(--primary, #2563eb); padding: 0 4px; }
  .g-diff-ctx { padding: 0 4px; }

  /* Details, Carousel, Json */
  .g-details { border: 1px solid var(--border, #e2e8f0); border-radius: var(--radius, 8px); padding: 10px 14px; background: var(--card, #f8fafc); }
  .g-details-summary { cursor: pointer; font-weight: 600; font-size: 12.5px; }
  .g-details-body { margin-top: 10px; }
  .g-carousel { display: flex; gap: 10px; overflow-x: auto; padding-bottom: 4px; }
  .g-carousel-item { flex: 0 0 260px; }
  .g-json-node { font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace); font-size: 11.5px; }
  .g-json-node summary { cursor: pointer; color: var(--muted-foreground, #64748b); }
  .g-json-children { padding-left: 14px; }
  .g-json-key { color: var(--primary, #2563eb); }

  .g-foot-note { margin-top: 10px; font-size: 11px; color: var(--muted-foreground, #64748b); text-align: right; }
</style>
</head>
<body>
${bodyHtml}
${footNote}
<script>${INLINE_SCRIPT}</script>
</body>
</html>`
}

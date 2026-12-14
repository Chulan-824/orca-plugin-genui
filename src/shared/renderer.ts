// Interactive pure-DOM renderer for the GenUI DSL AST.
// Zero external dependencies, styled strictly via --orca-* tokens, safe against HTML injection.

import { compile, compileStreaming, evaluate, formMessage, initialState } from './core/index.ts'
import {
  decisionMessage,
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
import type { Action, Binding, Diagnostic, UiNode, UiState, Value } from './core/types.ts'

export interface RenderOptions {
  streaming?: boolean
  onAction?: (action: Action) => void
  onDiagnostics?: (diagnostics: readonly Diagnostic[]) => void
}

export interface MountedSpec {
  update(source: string): void
  destroy(): void
}

const CHART_COLORS = [
  '#3b82f6',
  '#10b981',
  '#f59e0b',
  '#8b5cf6',
  '#ef4444',
  '#06b6d4',
]

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs?: Record<string, string | number>
): SVGElementTagNameMap[K] {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag)
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v))
  }
  return node
}

function isUiNode(value: Value | undefined): value is UiNode {
  return !!value && typeof value === 'object' && 'kind' in value && value.kind === 'node'
}

function asNodes(value: Value | undefined): UiNode[] {
  if (!Array.isArray(value)) return []
  return value.filter((v): v is UiNode => isUiNode(v))
}

function asBinding(value: Value | undefined): Binding | null {
  if (value && typeof value === 'object' && 'kind' in value && value.kind === 'binding' && 'name' in value) {
    return value as Binding
  }
  return null
}

function asActions(value: Value | undefined): Action[] {
  if (!Array.isArray(value)) return []
  return value.filter((v): v is Action => !!v && typeof v === 'object' && 'kind' in v && v.kind === 'action')
}

function asStr(value: Value | undefined, fallback = ''): string {
  if (value === null || value === undefined) return fallback
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  const b = asBinding(value)
  if (b) return asStr(b.value, fallback)
  return fallback
}

function asNum(value: Value | undefined, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  const b = asBinding(value)
  if (b) return asNum(b.value, fallback)
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

function asBool(value: Value | undefined, fallback = false): boolean {
  if (typeof value === 'boolean') return value
  const b = asBinding(value)
  if (b) return asBool(b.value, fallback)
  return fallback
}

function asRecord(value: Value | undefined): Record<string, Value> {
  if (value && typeof value === 'object' && !Array.isArray(value) && !('kind' in value)) {
    return value as Record<string, Value>
  }
  return {}
}

function toneClass(tone: Value | undefined): string {
  const t = asStr(tone)
  if (t === 'good' || t === 'warn' || t === 'bad' || t === 'info') return `genui-tone-${t}`
  return 'genui-tone-neutral'
}

function statusToTone(status: string): string {
  const s = status.toLowerCase()
  if (s === 'done' || s === 'on-track' || s === 'passed' || s === 'good' || s === 'fixed' || s === 'confirmed') {
    return 'genui-tone-good'
  }
  if (s === 'at-risk' || s === 'warn' || s === 'warning' || s === 'medium' || s === 'current') {
    return 'genui-tone-warn'
  }
  if (s === 'off-track' || s === 'blocked' || s === 'failed' || s === 'bad' || s === 'high' || s === 'critical' || s === 'error') {
    return 'genui-tone-bad'
  }
  return 'genui-tone-info'
}

interface RenderCtx {
  state: Record<string, Value>
  localState: Map<string, unknown>
  setState: (name: string, value: Value, focusKey?: string) => void
  dispatch: (actions: readonly Action[]) => void
  rerender: () => void
}

function renderInlineMarkdown(text: string): DocumentFragment {
  const frag = document.createDocumentFragment()
  // Safe lightweight inline markdown: `code`, **bold**, *italic*
  const tokenRe = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g
  let last = 0
  for (const m of text.matchAll(tokenRe)) {
    const idx = m.index ?? 0
    if (idx > last) frag.appendChild(document.createTextNode(text.slice(last, idx)))
    const tok = m[0]
    if (tok.startsWith('`')) {
      frag.appendChild(el('code', 'genui-inline-code', tok.slice(1, -1)))
    } else if (tok.startsWith('**')) {
      frag.appendChild(el('strong', undefined, tok.slice(2, -2)))
    } else {
      frag.appendChild(el('em', undefined, tok.slice(1, -1)))
    }
    last = idx + tok.length
  }
  if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)))
  return frag
}

function renderChart(node: UiNode): HTMLElement {
  const p = node.props
  const type = asStr(p.type, 'bar')
  const labels = Array.isArray(p.labels) ? p.labels.map((x) => asStr(x)) : []
  const unit = asStr(p.unit)
  const rawSeries = p.series

  const series: Array<{ name: string; values: number[]; color: string }> = []
  if (Array.isArray(rawSeries)) {
    series.push({ name: 'Value', values: rawSeries.map((v) => asNum(v)), color: CHART_COLORS[0] })
  } else {
    const rec = asRecord(rawSeries)
    let idx = 0
    for (const [name, entry] of Object.entries(rec)) {
      const vals = Array.isArray(entry)
        ? entry.map((v) => asNum(v))
        : Array.isArray(asRecord(entry).values)
          ? (asRecord(entry).values as Value[]).map((v) => asNum(v))
          : []
      series.push({ name, values: vals, color: CHART_COLORS[idx % CHART_COLORS.length] })
      idx++
    }
  }

  const wrap = el('div', 'genui-chart')

  if (type === 'pie' && series[0]) {
    const total = Math.max(1e-6, series[0].values.reduce((a, b) => a + Math.max(0, b), 0))
    const row = el('div', 'genui-pie-wrap')
    const svg = svgEl('svg', { width: 148, height: 148, viewBox: '0 0 148 148' })
    let angle = -Math.PI / 2
    const cx = 74
    const cy = 74
    const r = 60
    series[0].values.forEach((v, i) => {
      const frac = Math.max(0, v) / total
      const next = angle + frac * Math.PI * 2
      const x1 = cx + r * Math.cos(angle)
      const y1 = cy + r * Math.sin(angle)
      const x2 = cx + r * Math.cos(next)
      const y2 = cy + r * Math.sin(next)
      const large = frac > 0.5 ? 1 : 0
      const d = `M ${cx} ${cy} L ${x1.toFixed(1)} ${y1.toFixed(1)} A ${r} ${r} 0 ${large} 1 ${x2.toFixed(1)} ${y2.toFixed(1)} Z`
      svg.appendChild(svgEl('path', { d, fill: CHART_COLORS[i % CHART_COLORS.length] }))
      angle = next
    })
    row.appendChild(svg)

    const legend = el('div', 'genui-legend-col')
    labels.forEach((l, i) => {
      const item = el('div', 'genui-legend-item')
      const dot = el('span', 'genui-dot')
      dot.style.background = CHART_COLORS[i % CHART_COLORS.length]
      item.append(dot, el('span', undefined, `${l}: ${series[0].values[i] ?? 0}${unit}`))
      legend.appendChild(item)
    })
    row.appendChild(legend)
    wrap.appendChild(row)
    return wrap
  }

  if (type === 'funnel' && series[0]) {
    const maxV = Math.max(1, ...series[0].values.map((v) => Math.abs(v)))
    const list = el('div', 'genui-stack')
    series[0].values.forEach((v, i) => {
      const pct = Math.max(6, (Math.max(0, v) / maxV) * 100)
      const row = el('div', 'genui-funnel-row')
      const lbl = el('div', 'genui-funnel-head')
      lbl.append(el('span', undefined, labels[i] ?? `Step ${i + 1}`), el('strong', undefined, `${v}${unit}`))
      const barWrap = el('div', 'genui-progress-track')
      const bar = el('div', 'genui-progress-bar')
      bar.style.width = `${pct}%`
      bar.style.background = CHART_COLORS[i % CHART_COLORS.length]
      barWrap.appendChild(bar)
      row.append(lbl, barWrap)
      list.appendChild(row)
    })
    wrap.appendChild(list)
    return wrap
  }

  const W = 440
  const H = 176
  const padL = 36
  const padR = 12
  const padT = 14
  const padB = 26
  const plotW = W - padL - padR
  const plotH = H - padT - padB
  const allVals = series.flatMap((s) => s.values)
  const maxVal = Math.max(1, ...allVals.map((v) => Math.abs(v)))
  const count = Math.max(1, labels.length, ...series.map((s) => s.values.length))

  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'genui-chart-svg' })
  // Gridlines
  for (let t = 0; t <= 2; t++) {
    const y = padT + (plotH * t) / 2
    svg.appendChild(svgEl('line', { x1: padL, y1: y, x2: W - padR, y2: y, stroke: 'var(--orca-border)', 'stroke-opacity': '0.6' }))
    const tickVal = Math.round(maxVal * (1 - t / 2))
    const txt = svgEl('text', { x: padL - 6, y: y + 3, 'text-anchor': 'end', 'font-size': 9, fill: 'var(--orca-muted-foreground)' })
    txt.textContent = `${tickVal}${unit}`
    svg.appendChild(txt)
  }

  if (type === 'line' || type === 'area') {
    for (const s of series) {
      const pts = s.values.map((v, i) => ({
        x: padL + (count === 1 ? plotW / 2 : (i / (count - 1)) * plotW),
        y: padT + plotH - (Math.max(0, v) / maxVal) * plotH,
      }))
      if (type === 'area' && pts.length > 0) {
        const d = `M ${pts[0].x.toFixed(1)} ${padT + plotH} ${pts.map((pt) => `L ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`).join(' ')} L ${pts[pts.length - 1].x.toFixed(1)} ${padT + plotH} Z`
        svg.appendChild(svgEl('path', { d, fill: s.color, opacity: 0.16 }))
      }
      svg.appendChild(
        svgEl('polyline', {
          fill: 'none',
          stroke: s.color,
          'stroke-width': 2.2,
          points: pts.map((pt) => `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' '),
        })
      )
      for (const pt of pts) {
        svg.appendChild(svgEl('circle', { cx: pt.x.toFixed(1), cy: pt.y.toFixed(1), r: 3, fill: s.color }))
      }
    }
  } else {
    const groupW = plotW / count
    const barW = Math.max(5, Math.min(26, (groupW - 6) / Math.max(1, series.length)))
    series.forEach((s, si) => {
      s.values.forEach((v, i) => {
        const h = (Math.max(0, v) / maxVal) * plotH
        const x = padL + i * groupW + (groupW - barW * series.length) / 2 + si * barW
        const y = padT + plotH - h
        svg.appendChild(
          svgEl('rect', {
            x: x.toFixed(1),
            y: y.toFixed(1),
            width: Math.max(2, barW - 2).toFixed(1),
            height: Math.max(1, h).toFixed(1),
            rx: 3,
            fill: s.color,
          })
        )
      })
    })
  }

  labels.forEach((l, i) => {
    const x = padL + (i + 0.5) * (plotW / count)
    const txt = svgEl('text', {
      x: x.toFixed(1),
      y: H - 8,
      'text-anchor': 'middle',
      'font-size': 9,
      fill: 'var(--orca-muted-foreground)',
    })
    txt.textContent = l.length > 10 ? `${l.slice(0, 9)}…` : l
    svg.appendChild(txt)
  })

  wrap.appendChild(svg)

  if (series.length > 1) {
    const legend = el('div', 'genui-legend-row')
    for (const s of series) {
      const item = el('span', 'genui-legend-item')
      const dot = el('span', 'genui-dot')
      dot.style.background = s.color
      item.append(dot, el('span', undefined, s.name))
      legend.appendChild(item)
    }
    wrap.appendChild(legend)
  }

  return wrap
}

function renderJsonTree(value: Value, depth = 0): HTMLElement {
  if (value === null || typeof value !== 'object' || ('kind' in value)) {
    const span = el('span', 'genui-json-prim')
    span.textContent = typeof value === 'string' ? JSON.stringify(value) : String(value)
    return span
  }
  const isArr = Array.isArray(value)
  const entries = isArr ? value.map((v, i) => [String(i), v] as const) : Object.entries(value)
  if (entries.length === 0) return el('span', 'genui-muted', isArr ? '[]' : '{}')

  const details = el('details', 'genui-json-node')
  details.open = depth < 2
  const summary = el('summary', 'genui-json-summary', isArr ? `Array(${entries.length})` : `Object(${entries.length})`)
  details.appendChild(summary)
  const body = el('div', 'genui-json-children')
  for (const [k, v] of entries) {
    const row = el('div', 'genui-json-row')
    row.append(el('span', 'genui-json-key', `${k}: `), renderJsonTree(v as Value, depth + 1))
    body.appendChild(row)
  }
  details.appendChild(body)
  return details
}

function renderNode(node: UiNode, ctx: RenderCtx): HTMLElement {
  const p = node.props

  switch (node.type) {
    case 'Error': {
      const box = el('div', 'genui-callout genui-tone-bad')
      box.append(el('div', 'genui-callout-title', 'Evaluation Error'), el('div', undefined, asStr(p.message)))
      return box
    }
    case 'Loading': {
      return el('div', 'genui-muted', `Loading ${asStr(p.path)}… (Phase 2 file loader)`)
    }
    case 'Card': {
      const card = el('section', 'genui-card')
      const title = asStr(p.title)
      if (title) card.appendChild(el('header', 'genui-card-title', title))
      const body = el('div', 'genui-stack')
      for (const child of asNodes(p.children)) body.appendChild(renderNode(child, ctx))
      card.appendChild(body)
      return card
    }
    case 'Stack': {
      const div = el('div', 'genui-stack')
      for (const child of asNodes(p.children)) div.appendChild(renderNode(child, ctx))
      return div
    }
    case 'Row': {
      const children = asNodes(p.children)
      const metricLike = children.length >= 2 && children.every((c) => c.type === 'Metric' || c.type === 'Gauge')
      const div = el('div', metricLike ? 'genui-row-metrics' : 'genui-row')
      for (const child of children) div.appendChild(renderNode(child, ctx))
      return div
    }
    case 'Grid': {
      const cols = Math.max(1, Math.min(6, Math.round(asNum(p.columns, 2))))
      const div = el('div', 'genui-grid')
      div.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`
      for (const child of asNodes(p.children)) div.appendChild(renderNode(child, ctx))
      return div
    }
    case 'Carousel': {
      const div = el('div', 'genui-carousel')
      for (const child of asNodes(p.children)) {
        const item = el('div', 'genui-carousel-item')
        item.appendChild(renderNode(child, ctx))
        div.appendChild(item)
      }
      return div
    }
    case 'Tabs': {
      const labels = Array.isArray(p.labels) ? p.labels.map((x) => asStr(x)) : []
      const children = asNodes(p.children)
      const tabKey = `tabs:${node.key}`
      const active = Math.min(Math.max(0, Number(ctx.localState.get(tabKey) ?? 0)), Math.max(0, children.length - 1))
      const wrap = el('div', 'genui-tabs')
      const bar = el('div', 'genui-tabs-bar')
      labels.forEach((lbl, idx) => {
        const btn = el('button', `genui-tab-btn${idx === active ? ' is-active' : ''}`, lbl)
        btn.type = 'button'
        btn.addEventListener('click', () => {
          ctx.localState.set(tabKey, idx)
          ctx.rerender()
        })
        bar.appendChild(btn)
      })
      wrap.appendChild(bar)
      if (children[active]) {
        const body = el('div', 'genui-tabs-body')
        body.appendChild(renderNode(children[active], ctx))
        wrap.appendChild(body)
      }
      return wrap
    }
    case 'Details': {
      const details = el('details', 'genui-details')
      details.open = asBool(p.open, false)
      details.appendChild(el('summary', 'genui-details-summary', asStr(p.title, 'Details')))
      const body = el('div', 'genui-stack genui-details-body')
      for (const child of asNodes(p.children)) body.appendChild(renderNode(child, ctx))
      details.appendChild(body)
      return details
    }
    case 'Divider':
      return el('hr', 'genui-divider')
    case 'Text': {
      const div = el('div', `genui-text ${toneClass(p.tone)}`)
      const lines = asStr(p.text).split('\n')
      lines.forEach((line, idx) => {
        if (idx > 0) div.appendChild(document.createElement('br'))
        div.appendChild(renderInlineMarkdown(line))
      })
      return div
    }
    case 'Callout': {
      const box = el('div', `genui-callout ${toneClass(p.tone)}`)
      const title = asStr(p.title)
      if (title) box.appendChild(el('div', 'genui-callout-title', title))
      const body = el('div', 'genui-callout-body')
      body.appendChild(renderInlineMarkdown(asStr(p.text)))
      box.appendChild(body)
      return box
    }
    case 'Draft': {
      const box = el('div', 'genui-subcard')
      const head = el('div', 'genui-row-between')
      head.appendChild(el('strong', undefined, asStr(p.title, 'Draft')))
      const copyBtn = el('button', 'genui-btn genui-btn-sm', 'Copy')
      copyBtn.type = 'button'
      copyBtn.addEventListener('click', () => {
        ctx.dispatch([{ kind: 'action', type: 'copy', text: asStr(p.markdown) }])
      })
      head.appendChild(copyBtn)
      box.append(head, el('pre', 'genui-code', asStr(p.markdown)))
      return box
    }
    case 'Metric': {
      const box = el('div', `genui-metric ${toneClass(p.tone)}`)
      box.append(
        el('div', 'genui-metric-label', asStr(p.label)),
        el('div', 'genui-metric-value', asStr(p.value))
      )
      const note = asStr(p.note)
      if (note) box.appendChild(el('div', 'genui-metric-note', note))
      return box
    }
    case 'Badge':
      return el('span', `genui-badge ${toneClass(p.tone)}`, asStr(p.text))
    case 'Icon':
      return el('span', `genui-badge ${toneClass(p.tone)}`, asStr(p.name))
    case 'File': {
      const pathStr = asStr(p.path)
      const lineStr = p.line !== undefined ? `:${asStr(p.line)}` : ''
      return el('span', 'genui-file-chip', `${pathStr}${lineStr}`)
    }
    case 'KeyValue': {
      const dl = el('dl', 'genui-kv')
      const pairs: Array<[string, Value]> = []
      if (Array.isArray(p.pairs)) {
        for (const row of p.pairs) {
          if (Array.isArray(row) && row.length >= 2) pairs.push([asStr(row[0]), row[1]])
        }
      } else {
        for (const [k, v] of Object.entries(asRecord(p.pairs))) pairs.push([k, v])
      }
      for (const [k, v] of pairs) {
        const row = el('div', 'genui-kv-row')
        row.appendChild(el('dt', undefined, k))
        const dd = el('dd')
        if (isUiNode(v)) {
          dd.appendChild(renderNode(v, ctx))
        } else {
          dd.textContent = asStr(v)
        }
        row.appendChild(dd)
        dl.appendChild(row)
      }
      return dl
    }
    case 'List': {
      const items = Array.isArray(p.items) ? p.items : []
      const ul = el('div', 'genui-list')
      for (const raw of items) {
        const obj = asRecord(raw)
        const row = el('div', 'genui-list-row')
        const left = el('div', 'genui-list-main')
        left.appendChild(el('div', 'genui-list-title', asStr(obj.title, asStr(raw))))
        if (obj.detail) left.appendChild(el('div', 'genui-muted', asStr(obj.detail)))
        row.appendChild(left)
        if (obj.value !== undefined) {
          row.appendChild(el('span', `genui-badge ${toneClass(obj.tone)}`, asStr(obj.value)))
        }
        const actions = asActions(obj.action)
        if (actions.length > 0) {
          row.classList.add('is-clickable')
          row.addEventListener('click', () => ctx.dispatch(actions))
        }
        ul.appendChild(row)
      }
      return ul
    }
    case 'Sources': {
      const links = Array.isArray(p.links) ? p.links : []
      const box = el('div', 'genui-list')
      for (const raw of links) {
        const url = typeof raw === 'string' ? raw : asStr(asRecord(raw).url)
        const title = typeof raw === 'string' ? raw : asStr(asRecord(raw).title, url)
        const note = typeof raw === 'string' ? '' : asStr(asRecord(raw).note)
        const btn = el('button', 'genui-list-row is-clickable genui-source-btn')
        btn.type = 'button'
        const left = el('div', 'genui-list-main')
        left.appendChild(el('div', 'genui-list-title', title))
        if (note) left.appendChild(el('div', 'genui-muted', note))
        btn.append(left, el('span', 'genui-muted', '↗'))
        btn.addEventListener('click', () => {
          if (url) ctx.dispatch([{ kind: 'action', type: 'openUrl', url }])
        })
        box.appendChild(btn)
      }
      return box
    }
    case 'Table': {
      const cols = Array.isArray(p.columns) ? p.columns.map((c) => asStr(c)) : []
      const rows = Array.isArray(p.rows) ? p.rows : []
      const wrap = el('div', 'genui-table-wrap')
      const table = el('table', 'genui-table')
      const thead = el('thead')
      const trH = el('tr')
      for (const c of cols) trH.appendChild(el('th', undefined, c))
      thead.appendChild(trH)
      table.appendChild(thead)

      const tbody = el('tbody')
      for (const r of rows) {
        const cells = Array.isArray(r) ? r : []
        const tr = el('tr')
        for (const cell of cells) {
          const td = el('td')
          if (cell && typeof cell === 'object' && 'kind' in cell && cell.kind === 'node') {
            td.appendChild(renderNode(cell, ctx))
          } else {
            td.textContent = asStr(cell)
          }
          tr.appendChild(td)
        }
        tbody.appendChild(tr)
      }
      table.appendChild(tbody)
      wrap.appendChild(table)
      return wrap
    }
    case 'Chart':
      return renderChart(node)
    case 'Sparkline': {
      const vals = Array.isArray(p.values) ? p.values.map((v) => asNum(v)) : []
      const min = Math.min(...vals, 0)
      const max = Math.max(...vals, 1)
      const span = Math.max(1e-6, max - min)
      const W = 180
      const H = 36
      const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'genui-sparkline' })
      if (vals.length > 0) {
        const pts = vals
          .map((v, i) => {
            const x = vals.length === 1 ? W / 2 : (i / (vals.length - 1)) * (W - 6) + 3
            const y = H - 4 - ((v - min) / span) * (H - 8)
            return `${x.toFixed(1)},${y.toFixed(1)}`
          })
          .join(' ')
        svg.appendChild(svgEl('polyline', { fill: 'none', stroke: 'var(--orca-primary)', 'stroke-width': 2, points: pts }))
      }
      const box = el('div', `genui-sparkline-wrap ${toneClass(p.tone)}`)
      box.appendChild(svg)
      return box
    }
    case 'Progress': {
      const val = asNum(p.value, 0)
      const max = asNum(p.max, 100)
      const pct = Math.max(0, Math.min(100, (val / Math.max(1e-6, max)) * 100))
      const wrap = el('div', 'genui-progress')
      const head = el('div', 'genui-row-between')
      head.append(el('span', 'genui-label', asStr(p.label)), el('span', 'genui-muted', `${Math.round(pct)}%`))
      const track = el('div', 'genui-progress-track')
      const bar = el('div', `genui-progress-bar ${toneClass(p.tone)}`)
      bar.style.width = `${pct}%`
      track.appendChild(bar)
      wrap.append(head, track)
      return wrap
    }
    case 'Gauge': {
      const min = asNum(p.min, 0)
      const max = asNum(p.max, 100)
      const val = asNum(p.value, min)
      const frac = Math.max(0, Math.min(1, (val - min) / Math.max(1e-6, max - min)))
      const r = 42
      const circ = Math.PI * r
      const wrap = el('div', `genui-gauge ${toneClass(p.tone)}`)
      const svg = svgEl('svg', { width: 112, height: 66, viewBox: '0 0 112 66' })
      svg.appendChild(
        svgEl('path', {
          d: 'M 14 56 A 42 42 0 0 1 98 56',
          fill: 'none',
          stroke: 'var(--orca-border)',
          'stroke-width': 8,
          'stroke-linecap': 'round',
        })
      )
      svg.appendChild(
        svgEl('path', {
          d: 'M 14 56 A 42 42 0 0 1 98 56',
          fill: 'none',
          stroke: 'var(--orca-primary)',
          'stroke-width': 8,
          'stroke-linecap': 'round',
          'stroke-dasharray': `${(frac * circ).toFixed(1)} ${circ.toFixed(1)}`,
        })
      )
      const txt = svgEl('text', { x: 56, y: 54, 'text-anchor': 'middle', 'font-size': 15, 'font-weight': 700, fill: 'var(--orca-foreground)' })
      txt.textContent = String(val)
      svg.appendChild(txt)
      wrap.appendChild(svg)
      if (p.label) wrap.appendChild(el('div', 'genui-muted', asStr(p.label)))
      return wrap
    }
    case 'SegmentedBar': {
      const parts = Array.isArray(p.parts) ? p.parts.map(asRecord) : []
      const unit = asStr(p.unit)
      const total = Math.max(1e-6, parts.reduce((sum, item) => sum + Math.max(0, asNum(item.value)), 0))
      const wrap = el('div', 'genui-stack')
      const track = el('div', 'genui-segmented-track')
      parts.forEach((item, idx) => {
        const pct = (Math.max(0, asNum(item.value)) / total) * 100
        const seg = el('div', 'genui-segmented-part')
        seg.style.width = `${pct}%`
        seg.style.background = CHART_COLORS[idx % CHART_COLORS.length]
        seg.title = `${asStr(item.label)}: ${asNum(item.value)}${unit}`
        track.appendChild(seg)
      })
      const legend = el('div', 'genui-legend-row')
      parts.forEach((item, idx) => {
        const leg = el('span', 'genui-legend-item')
        const dot = el('span', 'genui-dot')
        dot.style.background = CHART_COLORS[idx % CHART_COLORS.length]
        leg.append(dot, el('span', undefined, `${asStr(item.label)} (${asNum(item.value)}${unit})`))
        legend.appendChild(leg)
      })
      wrap.append(track, legend)
      return wrap
    }
    case 'Steps': {
      const items = Array.isArray(p.items) ? p.items.map(asRecord) : []
      const list = el('div', 'genui-steps')
      items.forEach((it, idx) => {
        const status = asStr(it.status, 'pending')
        const row = el('div', 'genui-step')
        const dot = el('span', `genui-step-dot ${statusToTone(status)}`, status === 'done' ? '✓' : String(idx + 1))
        const body = el('div', 'genui-list-main')
        body.appendChild(el('div', 'genui-list-title', asStr(it.title)))
        if (it.detail) body.appendChild(el('div', 'genui-muted', asStr(it.detail)))
        row.append(dot, body)
        list.appendChild(row)
      })
      return list
    }
    case 'Timeline': {
      const items = Array.isArray(p.items) ? p.items.map(asRecord) : []
      const list = el('div', 'genui-steps')
      for (const it of items) {
        const row = el('div', 'genui-step')
        row.appendChild(el('span', `genui-badge ${toneClass(it.tone)}`, asStr(it.time)))
        const body = el('div', 'genui-list-main')
        body.appendChild(el('div', 'genui-list-title', asStr(it.title)))
        if (it.detail) body.appendChild(el('div', 'genui-muted', asStr(it.detail)))
        row.appendChild(body)
        list.appendChild(row)
      }
      return list
    }
    case 'Code': {
      const wrap = el('div', 'genui-code-wrap')
      const head = el('div', 'genui-code-head')
      head.appendChild(el('span', 'genui-muted', asStr(p.language, 'text')))
      const copyBtn = el('button', 'genui-btn genui-btn-sm', 'Copy')
      copyBtn.type = 'button'
      copyBtn.addEventListener('click', () => ctx.dispatch([{ kind: 'action', type: 'copy', text: asStr(p.code) }]))
      head.appendChild(copyBtn)
      wrap.append(head, el('pre', 'genui-code', asStr(p.code)))
      return wrap
    }
    case 'Diff': {
      const pre = el('pre', 'genui-code genui-diff')
      for (const line of asStr(p.patch).split('\n')) {
        const cls = line.startsWith('+') && !line.startsWith('+++')
          ? 'genui-diff-add'
          : line.startsWith('-') && !line.startsWith('---')
            ? 'genui-diff-del'
            : line.startsWith('@@')
              ? 'genui-diff-hunk'
              : ''
        pre.appendChild(el('div', cls, line || ' '))
      }
      return pre
    }
    case 'Slider': {
      const b = asBinding(p.value)
      const val = asNum(p.value, asNum(p.min, 0))
      const min = asNum(p.min, 0)
      const max = asNum(p.max, 100)
      const step = asNum(p.step, 1)
      const field = el('div', 'genui-field')
      const head = el('div', 'genui-row-between')
      head.append(el('label', 'genui-label', asStr(p.label, b?.name ?? 'Value')), el('strong', 'genui-mono', String(val)))
      const input = el('input', 'genui-slider')
      input.type = 'range'
      input.min = String(min)
      input.max = String(max)
      input.step = String(step)
      input.value = String(val)
      if (b) {
        input.dataset.bindKey = `slider:${b.name}:${node.key}`
        input.addEventListener('input', () => {
          ctx.setState(b.name, Number(input.value), input.dataset.bindKey)
        })
      }
      field.append(head, input)
      return field
    }
    case 'Stepper': {
      const b = asBinding(p.value)
      const val = asNum(p.value, 0)
      const min = p.min !== undefined ? asNum(p.min) : -Infinity
      const max = p.max !== undefined ? asNum(p.max) : Infinity
      const step = asNum(p.step, 1)
      const field = el('div', 'genui-field')
      if (p.label) field.appendChild(el('label', 'genui-label', asStr(p.label)))
      const row = el('div', 'genui-row')
      const minus = el('button', 'genui-btn genui-btn-sm', '−')
      minus.type = 'button'
      const num = el('strong', 'genui-mono', String(val))
      const plus = el('button', 'genui-btn genui-btn-sm', '+')
      plus.type = 'button'
      if (b) {
        minus.addEventListener('click', () => ctx.setState(b.name, Math.max(min, val - step)))
        plus.addEventListener('click', () => ctx.setState(b.name, Math.min(max, val + step)))
      }
      row.append(minus, num, plus)
      field.appendChild(row)
      return field
    }
    case 'Toggle': {
      const b = asBinding(p.value)
      const checked = asBool(p.value, false)
      const label = el('label', 'genui-toggle')
      const input = el('input')
      input.type = 'checkbox'
      input.checked = checked
      if (b) {
        input.addEventListener('change', () => ctx.setState(b.name, input.checked))
      }
      label.append(input, el('span', undefined, asStr(p.label, b?.name ?? 'Toggle')))
      return label
    }
    case 'Choice': {
      const b = asBinding(p.value)
      const cur = asStr(p.value)
      const opts = Array.isArray(p.options) ? p.options : []
      const field = el('div', 'genui-field')
      if (p.label) field.appendChild(el('label', 'genui-label', asStr(p.label)))
      const row = el('div', 'genui-chip-row')
      for (const opt of opts) {
        const text = asStr(opt)
        const btn = el('button', `genui-chip${cur === text ? ' is-selected' : ''}`, text)
        btn.type = 'button'
        if (b) btn.addEventListener('click', () => ctx.setState(b.name, opt))
        row.appendChild(btn)
      }
      field.appendChild(row)
      return field
    }
    case 'Radio': {
      const b = asBinding(p.value)
      const cur = asStr(p.value)
      const opts = Array.isArray(p.options) ? p.options : []
      const field = el('div', 'genui-field')
      if (p.label) field.appendChild(el('label', 'genui-label', asStr(p.label)))
      const list = el('div', 'genui-stack')
      for (const raw of opts) {
        const obj = asRecord(raw)
        const val = obj.value !== undefined ? obj.value : raw
        const text = asStr(val)
        const detail = asStr(obj.detail)
        const item = el('button', `genui-radio-item${cur === text ? ' is-selected' : ''}`)
        item.type = 'button'
        item.appendChild(el('div', 'genui-list-title', text))
        if (detail) item.appendChild(el('div', 'genui-muted', detail))
        if (b) item.addEventListener('click', () => ctx.setState(b.name, val))
        list.appendChild(item)
      }
      field.appendChild(list)
      return field
    }
    case 'Select': {
      const b = asBinding(p.value)
      const cur = asStr(p.value)
      const opts = Array.isArray(p.options) ? p.options : []
      const field = el('div', 'genui-field')
      if (p.label) field.appendChild(el('label', 'genui-label', asStr(p.label)))
      const select = el('select', 'genui-input')
      for (const opt of opts) {
        const text = asStr(opt)
        const o = el('option', undefined, text)
        o.value = text
        o.selected = cur === text
        select.appendChild(o)
      }
      if (b) {
        select.addEventListener('change', () => {
          const match = opts.find((x) => asStr(x) === select.value)
          ctx.setState(b.name, match !== undefined ? match : select.value)
        })
      }
      field.appendChild(select)
      return field
    }
    case 'Checklist': {
      const b = asBinding(p.value)
      const selected = new Set(Array.isArray(b?.value) ? b.value.map((x) => asStr(x)) : [])
      const opts = Array.isArray(p.options) ? p.options : []
      const field = el('div', 'genui-field')
      if (p.label) field.appendChild(el('label', 'genui-label', asStr(p.label)))
      const list = el('div', 'genui-stack')
      for (const opt of opts) {
        const text = asStr(opt)
        const row = el('label', 'genui-toggle')
        const cb = el('input')
        cb.type = 'checkbox'
        cb.checked = selected.has(text)
        if (b) {
          cb.addEventListener('change', () => {
            const next = new Set(selected)
            if (cb.checked) next.add(text)
            else next.delete(text)
            ctx.setState(b.name, [...next])
          })
        }
        row.append(cb, el('span', undefined, text))
        list.appendChild(row)
      }
      field.appendChild(list)
      return field
    }
    case 'Input':
    case 'DateInput': {
      const b = asBinding(p.value)
      const field = el('div', 'genui-field')
      if (p.label) field.appendChild(el('label', 'genui-label', asStr(p.label)))
      const input = el('input', 'genui-input')
      input.type = node.type === 'DateInput' ? 'date' : 'text'
      input.value = asStr(p.value)
      if (p.placeholder) input.placeholder = asStr(p.placeholder)
      if (b) {
        input.dataset.bindKey = `input:${b.name}:${node.key}`
        input.addEventListener('input', () => ctx.setState(b.name, input.value, input.dataset.bindKey))
      }
      field.appendChild(input)
      return field
    }
    case 'TextArea': {
      const b = asBinding(p.value)
      const field = el('div', 'genui-field')
      if (p.label) field.appendChild(el('label', 'genui-label', asStr(p.label)))
      const ta = el('textarea', 'genui-input genui-textarea')
      ta.rows = 3
      ta.value = asStr(p.value)
      if (p.placeholder) ta.placeholder = asStr(p.placeholder)
      if (b) {
        ta.dataset.bindKey = `textarea:${b.name}:${node.key}`
        ta.addEventListener('input', () => ctx.setState(b.name, ta.value, ta.dataset.bindKey))
      }
      field.appendChild(ta)
      return field
    }
    case 'Rating': {
      const b = asBinding(p.value)
      const cur = Math.round(asNum(p.value, 0))
      const max = Math.max(1, Math.min(10, Math.round(asNum(p.max, 5))))
      const field = el('div', 'genui-field')
      if (p.label) field.appendChild(el('label', 'genui-label', asStr(p.label)))
      const row = el('div', 'genui-chip-row')
      for (let i = 1; i <= max; i++) {
        const star = el('button', `genui-star${i <= cur ? ' is-filled' : ''}`, i <= cur ? '★' : '☆')
        star.type = 'button'
        if (b) star.addEventListener('click', () => ctx.setState(b.name, i))
        row.appendChild(star)
      }
      field.appendChild(row)
      return field
    }
    case 'Swatches': {
      const b = asBinding(p.value)
      const cur = asStr(p.value)
      const colors = Array.isArray(p.colors) ? p.colors : []
      const field = el('div', 'genui-field')
      if (p.label) field.appendChild(el('label', 'genui-label', asStr(p.label)))
      const row = el('div', 'genui-chip-row')
      for (const c of colors) {
        const obj = asRecord(c)
        const val = typeof c === 'string' ? c : asStr(obj.value)
        const name = typeof c === 'string' ? c : asStr(obj.name, val)
        const btn = el('button', `genui-swatch${cur === val ? ' is-selected' : ''}`)
        btn.type = 'button'
        btn.title = name
        const dot = el('span', 'genui-swatch-dot')
        dot.style.background = val
        btn.append(dot, el('span', undefined, name))
        if (b) btn.addEventListener('click', () => ctx.setState(b.name, val))
        row.appendChild(btn)
      }
      field.appendChild(row)
      return field
    }
    case 'Button': {
      const label = asStr(p.label, 'Action')
      const variant = asStr(p.variant, 'secondary')
      const actions = asActions(p.action)
      const btn = el('button', `genui-btn genui-btn-${variant}`, label)
      btn.type = 'button'
      btn.addEventListener('click', () => {
        if (actions.length > 0) ctx.dispatch(actions)
        else ctx.dispatch([{ kind: 'action', type: 'send', text: label }])
      })
      return btn
    }
    case 'Form': {
      const children = asNodes(p.children)
      const submitLabel = asStr(p.submit, 'Submit')
      const form = el('form', 'genui-stack')
      for (const child of children) form.appendChild(renderNode(child, ctx))
      const submit = el('button', 'genui-btn genui-btn-primary', submitLabel)
      submit.type = 'submit'
      form.appendChild(submit)
      form.addEventListener('submit', (ev) => {
        ev.preventDefault()
        const msg = formMessage(node)
        ctx.dispatch([{ kind: 'action', type: 'send', text: msg || submitLabel }])
      })
      return form
    }
    case 'Other': {
      const openKey = `other-open:${node.key}`
      const textKey = `other-text:${node.key}`
      const isOpen = Boolean(ctx.localState.get(openKey))
      const wrap = el('div', 'genui-stack')
      if (!isOpen) {
        const btn = el('button', 'genui-btn genui-btn-secondary', asStr(p.label, 'Other…'))
        btn.type = 'button'
        btn.addEventListener('click', () => {
          ctx.localState.set(openKey, true)
          ctx.rerender()
        })
        wrap.appendChild(btn)
      } else {
        const row = el('div', 'genui-row')
        const input = el('input', 'genui-input')
        input.placeholder = asStr(p.placeholder, 'Add a note to queue…')
        input.value = String(ctx.localState.get(textKey) ?? '')
        input.addEventListener('input', () => ctx.localState.set(textKey, input.value))
        const addBtn = el('button', 'genui-btn genui-btn-primary', 'Queue')
        addBtn.type = 'button'
        addBtn.addEventListener('click', () => {
          const val = input.value.trim()
          if (val) ctx.dispatch([{ kind: 'action', type: 'queue', text: val }])
          ctx.localState.set(textKey, '')
          ctx.localState.set(openKey, false)
          ctx.rerender()
        })
        row.append(input, addBtn)
        wrap.appendChild(row)
      }
      return wrap
    }
    case 'FollowUps': {
      const prompts = Array.isArray(p.prompts) ? p.prompts.map((x) => asStr(x)) : []
      const row = el('div', 'genui-chip-row')
      for (const prompt of prompts) {
        const btn = el('button', 'genui-chip', `↳ ${prompt}`)
        btn.type = 'button'
        btn.addEventListener('click', () => ctx.dispatch([{ kind: 'action', type: 'send', text: prompt }]))
        row.appendChild(btn)
      }
      return row
    }
    case 'Json': {
      const wrap = el('div', 'genui-subcard')
      if (p.label) wrap.appendChild(el('div', 'genui-subcard-title', asStr(p.label)))
      wrap.appendChild(renderJsonTree(p.value ?? null))
      return wrap
    }
    case 'Findings': {
      const items = Array.isArray(p.items) ? p.items.map(asRecord) : []
      const box = el('div', 'genui-stack')
      if (p.title) box.appendChild(el('strong', undefined, asStr(p.title)))
      for (const it of items) {
        const card = el('div', 'genui-subcard')
        const head = el('div', 'genui-row-between')
        head.append(
          el('strong', undefined, asStr(it.title, 'Finding')),
          el('span', `genui-badge ${statusToTone(asStr(it.severity, 'info'))}`, asStr(it.severity, 'info'))
        )
        card.appendChild(head)
        if (it.file) {
          card.appendChild(el('div', 'genui-mono genui-muted', `${asStr(it.file)}${it.line ? `:${asStr(it.line)}` : ''}`))
        }
        if (it.detail) card.appendChild(el('div', undefined, asStr(it.detail)))
        if (it.fix) card.appendChild(el('div', 'genui-muted', `Fix: ${asStr(it.fix)}`))
        box.appendChild(card)
      }
      return box
    }
    case 'Plan': {
      const steps = Array.isArray(p.steps) ? p.steps.map(asRecord) : []
      const wrap = el('div', 'genui-stack')
      steps.forEach((s, idx) => {
        const card = el('div', 'genui-subcard')
        const head = el('div', 'genui-row-between')
        head.appendChild(el('strong', undefined, `${idx + 1}. ${asStr(s.title)}`))
        const badges = el('div', 'genui-chip-row')
        if (s.risk) badges.appendChild(el('span', `genui-badge ${statusToTone(asStr(s.risk))}`, `risk: ${asStr(s.risk)}`))
        if (s.estimate) badges.appendChild(el('span', 'genui-badge genui-tone-info', asStr(s.estimate)))
        head.appendChild(badges)
        card.appendChild(head)
        if (s.detail) card.appendChild(el('div', 'genui-muted', asStr(s.detail)))
        if (Array.isArray(s.files) && s.files.length > 0) {
          const filesRow = el('div', 'genui-chip-row')
          for (const f of s.files) filesRow.appendChild(el('span', 'genui-file-chip', asStr(f)))
          card.appendChild(filesRow)
        }
        wrap.appendChild(card)
      })
      const submitText = asStr(p.submit, 'Approve plan')
      const btn = el('button', 'genui-btn genui-btn-primary', submitText)
      btn.type = 'button'
      btn.addEventListener('click', () => ctx.dispatch([{ kind: 'action', type: 'send', text: submitText }]))
      wrap.appendChild(btn)
      return wrap
    }
    case 'Decision': {
      const parsed = readDecision(p.options, p.criteria)
      if (!parsed.ok) {
        const box = el('div', 'genui-callout genui-tone-warn')
        box.append(el('div', 'genui-callout-title', 'Decision'), el('div', undefined, parsed.error))
        return box
      }
      const { model } = parsed
      const weightKey = `decision-w:${node.key}`
      const saved = ctx.localState.get(weightKey) as number[] | undefined
      const weights: number[] =
        saved && saved.length === model.criteria.length ? saved : model.criteria.map((c) => c.weight)
      const step = weightStep(model.criteria.map((c) => c.weight))
      const maxW = weightMax(model.criteria.map((c) => c.weight))
      const wSum = weights.reduce((a, b) => a + Math.max(0, b), 0)

      const wrap = el('div', 'genui-stack')
      if (model.criteria.length > 0) {
        const sliders = el('div', 'genui-decision-weights')
        model.criteria.forEach((c, idx) => {
          const row = el('div', 'genui-field')
          if (c.note) row.title = c.note
          const head = el('div', 'genui-row-between')
          const curW = weights[idx] ?? c.weight
          const pct = wSum > 0 ? Math.round((Math.max(0, curW) / wSum) * 100) : 0
          head.append(
            el('span', 'genui-label', c.name),
            el('span', 'genui-mono genui-muted', `${curW} (${pct}%)`)
          )
          const slider = el('input', 'genui-slider')
          slider.type = 'range'
          slider.min = '0'
          slider.max = String(maxW)
          slider.step = String(step)
          slider.value = String(curW)
          slider.addEventListener('input', () => {
            const next = [...weights]
            next[idx] = Number(slider.value)
            ctx.localState.set(weightKey, next)
            ctx.rerender()
          })
          row.append(head, slider)
          sliders.appendChild(row)
        })
        wrap.appendChild(sliders)
      }

      const ranked = rankOptions(model, weights)
      for (const [rankIdx, entry] of ranked.entries()) {
        const opt = model.options[entry.index]
        const card = el('div', `genui-subcard${rankIdx === 0 ? ' is-winner' : ''}`)
        const head = el('div', 'genui-row-between')
        head.append(
          el('strong', undefined, `${rankIdx === 0 ? '★ ' : ''}${opt.name}`),
          el(
            'span',
            `genui-badge ${rankIdx === 0 ? 'genui-tone-good' : 'genui-tone-neutral'}`,
            `${entry.total.toFixed(2)} / ${model.scale}`
          )
        )
        card.appendChild(head)
        if (opt.note) card.appendChild(el('div', 'genui-muted', opt.note))
        if (opt.pros.length) card.appendChild(el('div', 'genui-tone-good genui-small', `+ ${opt.pros.join(' · ')}`))
        if (opt.cons.length) card.appendChild(el('div', 'genui-tone-bad genui-small', `− ${opt.cons.join(' · ')}`))
        const pick = el('button', 'genui-btn genui-btn-sm', `Pick ${opt.name}`)
        pick.type = 'button'
        pick.addEventListener('click', () =>
          ctx.dispatch([{ kind: 'action', type: 'send', text: decisionMessage(model, entry.index, weights) }])
        )
        card.appendChild(pick)
        wrap.appendChild(card)
      }
      return wrap
    }
    case 'Status': {
      const items = Array.isArray(p.items) ? p.items.map(asRecord) : []
      const box = el('div', 'genui-stack')
      for (const it of items) {
        const row = el('div', 'genui-subcard')
        const head = el('div', 'genui-row-between')
        head.append(
          el('strong', undefined, asStr(it.name)),
          el('span', `genui-badge ${statusToTone(asStr(it.status, 'info'))}`, asStr(it.status))
        )
        row.appendChild(head)
        const meta = [it.owner && `Owner: ${asStr(it.owner)}`, it.due && `Due: ${asStr(it.due)}`, it.note && asStr(it.note)]
          .filter(Boolean)
          .join(' · ')
        if (meta) row.appendChild(el('div', 'genui-muted', meta))
        box.appendChild(row)
      }
      return box
    }
    case 'Estimate': {
      const { tasks, error } = readEstimate(p.tasks)
      if (error) {
        const box = el('div', 'genui-callout genui-tone-warn')
        box.append(el('div', 'genui-callout-title', 'Estimate'), el('div', undefined, error))
        return box
      }
      const unit = estimateUnit(p.unit)
      const estimates = tasks.map(estimateTask)
      const totals = estimateTotals(estimates)
      const wrap = el('div', 'genui-stack')
      const table = el('table', 'genui-table')
      const thead = el('thead')
      const hr = el('tr')
      for (const h of ['Task', 'Low', 'Likely', 'High', 'PERT']) hr.appendChild(el('th', undefined, h))
      thead.appendChild(hr)
      table.appendChild(thead)
      const tbody = el('tbody')
      for (const est of estimates) {
        const tr = el('tr')
        if (est.error) {
          tr.append(el('td', undefined, est.task.title))
          const tdErr = el('td', 'genui-muted', est.error)
          tdErr.colSpan = 4
          tr.appendChild(tdErr)
        } else {
          tr.append(
            el('td', undefined, est.task.title),
            el('td', 'genui-mono', formatWithUnit(est.task.low ?? 0, unit)),
            el('td', 'genui-mono', formatWithUnit(est.likely, unit)),
            el('td', 'genui-mono', formatWithUnit(est.task.high ?? 0, unit)),
            el('td', 'genui-mono', formatWithUnit(est.mean, unit))
          )
        }
        tbody.appendChild(tr)
      }
      table.appendChild(tbody)
      const tableWrap = el('div', 'genui-table-wrap')
      tableWrap.appendChild(table)
      const summary = el('div', 'genui-row')
      summary.append(
        el('span', 'genui-badge genui-tone-info', `P50 ≈ ${formatWithUnit(totals.p50, unit)}`),
        el('span', 'genui-badge genui-tone-neutral', `P80 ≈ ${formatWithUnit(totals.p80, unit)}`),
        el('span', 'genui-badge genui-tone-warn', `P90 ≈ ${formatWithUnit(totals.p90, unit)}`)
      )
      wrap.append(tableWrap, summary)
      return wrap
    }
    case 'Roadmap': {
      const items = Array.isArray(p.items) ? p.items.map(asRecord) : []
      const wrap = el('div', 'genui-stack')
      for (const it of items) {
        const card = el('div', 'genui-subcard')
        const head = el('div', 'genui-row-between')
        head.append(
          el('strong', undefined, asStr(it.title)),
          el('span', `genui-badge ${statusToTone(asStr(it.status, 'info'))}`, `${asStr(it.start)} → ${asStr(it.end)}`)
        )
        card.appendChild(head)
        if (it.lane) card.appendChild(el('div', 'genui-muted', `Lane: ${asStr(it.lane)}`))
        wrap.appendChild(card)
      }
      return wrap
    }
    default: {
      // Graceful fallback for Phase 2 components (Map, Diagram, Changes, Commits, etc.)
      const card = el('div', 'genui-subcard genui-fallback')
      const head = el('div', 'genui-row-between')
      head.append(
        el('strong', undefined, node.type),
        el('span', 'genui-badge genui-tone-info', 'Phase 2 preview')
      )
      card.appendChild(head)
      const kids = asNodes(p.children)
      if (kids.length > 0) {
        const body = el('div', 'genui-stack')
        for (const k of kids) body.appendChild(renderNode(k, ctx))
        card.appendChild(body)
      } else {
        const previewEntries = Object.entries(p)
          .filter(([k]) => k !== 'children')
          .slice(0, 4)
        if (previewEntries.length > 0) {
          const pre = el('pre', 'genui-code')
          pre.textContent = JSON.stringify(
            Object.fromEntries(previewEntries),
            (_k, v) => (v && typeof v === 'object' && 'kind' in v && v.kind === 'binding' ? v.value : v),
            2
          ).slice(0, 500)
          card.appendChild(pre)
        }
      }
      return card
    }
  }
}

export function mountSpec(
  container: HTMLElement,
  initialSource: string,
  options: RenderOptions = {}
): MountedSpec {
  let source = initialSource
  let state: Record<string, Value> = {}
  const localState = new Map<string, unknown>()
  let lastSourceSignature = ''

  const render = (restoreFocusKey?: string) => {
    const compiled = options.streaming ? compileStreaming(source) : compile(source)
    options.onDiagnostics?.(compiled.diagnostics)

    container.textContent = ''

    if (!compiled.program) {
      const box = el('div', 'genui-callout genui-tone-bad')
      box.appendChild(el('div', 'genui-callout-title', 'Compile Diagnostics'))
      const pre = el('pre', 'genui-code')
      pre.textContent = compiled.diagnostics
        .map((d) => `${d.line}:${d.column} ${d.severity}: ${d.message}`)
        .join('\n')
      box.appendChild(pre)
      container.appendChild(box)
      return
    }

    const defaults: UiState = initialState(compiled.program)
    if (lastSourceSignature !== source) {
      // Preserve existing user values for matching $state keys while seeding new defaults.
      const merged: Record<string, Value> = { ...defaults }
      for (const [k, v] of Object.entries(state)) {
        if (k in merged) merged[k] = v
      }
      state = merged
      lastSourceSignature = source
    }

    const evaluated = evaluate(compiled.program, state, new Map())
    const allDiags = [...compiled.diagnostics, ...evaluated.diagnostics]
    options.onDiagnostics?.(allDiags)

    const ctx: RenderCtx = {
      state,
      localState,
      setState(name, value, focusKey) {
        state = { ...state, [name]: value }
        render(focusKey)
      },
      dispatch(actions) {
        for (const action of actions) {
          if (action.type === 'set') {
            state = { ...state, [action.name]: action.value }
            render()
          } else {
            options.onAction?.(action)
          }
        }
      },
      rerender() {
        render()
      },
    }

    const root = el('div', 'genui-root genui-stack')
    for (const node of evaluated.roots) {
      root.appendChild(renderNode(node, ctx))
    }
    container.appendChild(root)

    if (restoreFocusKey) {
      const target = container.querySelector<HTMLElement>(`[data-bind-key="${CSS.escape(restoreFocusKey)}"]`)
      if (target) {
        target.focus()
        if (target instanceof HTMLInputElement && target.type === 'text') {
          const len = target.value.length
          target.setSelectionRange(len, len)
        }
      }
    }
  }

  render()

  return {
    update(nextSource: string) {
      source = nextSource
      render()
    },
    destroy() {
      container.textContent = ''
      localState.clear()
    },
  }
}

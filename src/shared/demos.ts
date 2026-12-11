import {
  ACTIONS,
  callSignature,
  COMPONENTS,
  componentSignature,
  type ComponentGroup,
  type ComponentName,
} from './core/catalog.ts'

export const DEFAULT_PLAYGROUND_SPEC = `$seats = 12
$plan = "Pro"
$annual = true
base = $plan == "Pro" ? 29 : $plan == "Team" ? 49 : 12
rate = $annual ? round(base * 0.8, 2) : base
total = round(rate * $seats, 2)

Card("Seat Pricing Estimator", [
  Row([
    Choice($plan, ["Starter", "Pro", "Team"], label: "Plan"),
    Toggle($annual, "Annual (-20%)")
  ]),
  Slider($seats, 1, 100, label: "Seats"),
  Grid([
    Metric("Per seat", "$" + fmt(rate, 2), note: $annual ? "annual rate" : "monthly rate"),
    Metric("Monthly", "$" + fmt(total, 2), note: $seats + " seats", tone: "good"),
    Metric("Yearly", "$" + fmt(total * 12, 0), tone: "info")
  ], columns: 3),
  Row([
    Button("Queue quote", Queue("Use " + $plan + " for " + $seats + " seats ($" + fmt(total, 2) + "/mo)")),
    Button("Approve", Send("Proceed with " + $plan + " for " + $seats + " seats"), variant: "primary")
  ])
])`

export const DEMO_PRESETS: Record<
  'pricing' | 'decision' | 'plan',
  { title: string; answer: string; spec: string }
> = {
  pricing: {
    title: 'Seat Pricing Estimator',
    answer: 'Interactive pricing calculator with live seat count and annual billing toggle.',
    spec: DEFAULT_PLAYGROUND_SPEC,
  },
  decision: {
    title: 'Queue Backend Decision Matrix',
    answer: 'Compare pg-boss, BullMQ, and Temporal across throughput, ops overhead, and durability.',
    spec: `Card("Which job queue should we adopt?", [
  Decision([
    { name: "pg-boss", scores: [3, 5, 4], pros: ["Reuses existing Postgres", "Zero extra infra"], cons: ["Lower ceiling >5k jobs/s"] },
    { name: "BullMQ", scores: [5, 3, 4], pros: ["High throughput", "Rich retries & flows"], cons: ["Requires Redis ops"] },
    { name: "Temporal", scores: [4, 2, 5], pros: ["Durable workflows", "Long-running timers"], cons: ["Heavier deployment"] }
  ], ["Throughput", "Ops simplicity", "Durability"]),
  FollowUps(["Benchmark pg-boss at 1k jobs/s", "Draft Redis sizing for BullMQ"])
])`,
  },
  plan: {
    title: 'Migration Rollout Plan',
    answer: 'Three-step rollout plan with effort estimate and risk callout.',
    spec: `Card("Audit Log Rollout Plan", [
  Callout("Append-only table stays backward compatible during dual-write.", tone: "info", title: "Zero-downtime"),
  Plan([
    { title: "Create append-only audit_events table", files: ["db/migrations/0012_audit.sql"], risk: "low", estimate: "2h" },
    { title: "Emit events from admin write routes", files: ["src/routes/admin.ts", "src/audit/writer.ts"], risk: "medium", estimate: "3h" },
    { title: "Backfill last 30 days & enable retention job", files: ["scripts/backfill-audit.ts"], risk: "medium", estimate: "2h" }
  ], submit: "Approve rollout"),
  Estimate([
    { title: "Schema & indexes", low: 1, likely: 2, high: 3 },
    { title: "Route instrumentation", low: 2, likely: 3, high: 5 },
    { title: "Verification & rollout", low: 1, likely: 2, high: 4 }
  ], "h")
])`,
  },
}

/** Phase 1 natively rendered components (others render via structured fallback). */
export const PHASE1_NATIVE_COMPONENTS: ReadonlySet<ComponentName> = new Set<ComponentName>([
  'Card',
  'Row',
  'Stack',
  'Grid',
  'Tabs',
  'Details',
  'Divider',
  'Carousel',
  'Text',
  'Callout',
  'Draft',
  'Metric',
  'Badge',
  'Icon',
  'KeyValue',
  'List',
  'Sources',
  'File',
  'Table',
  'Chart',
  'Sparkline',
  'Progress',
  'Gauge',
  'SegmentedBar',
  'Steps',
  'Timeline',
  'Code',
  'Diff',
  'Slider',
  'Stepper',
  'Toggle',
  'Choice',
  'Radio',
  'Select',
  'Checklist',
  'Input',
  'TextArea',
  'DateInput',
  'Rating',
  'Button',
  'Form',
  'Other',
  'FollowUps',
  'Swatches',
  'Json',
  'Findings',
  'Plan',
  'Decision',
  'Status',
  'Estimate',
  'Roadmap',
])

export function formatComponentDirectory(group?: string, query?: string): string {
  const q = (query ?? '').trim().toLowerCase()
  const g = (group ?? '').trim().toLowerCase()
  const grouped = new Map<ComponentGroup, string[]>()

  for (const name of Object.keys(COMPONENTS) as ComponentName[]) {
    const spec = COMPONENTS[name]
    if (g && spec.group.toLowerCase() !== g) continue
    const sig = componentSignature(name)
    if (q && !name.toLowerCase().includes(q) && !sig.toLowerCase().includes(q) && !spec.group.toLowerCase().includes(q)) {
      continue
    }
    const list = grouped.get(spec.group) ?? []
    const tag = PHASE1_NATIVE_COMPONENTS.has(name) ? '' : ' [fallback]'
    list.push(`${sig}${tag}`)
    grouped.set(spec.group, list)
  }

  const actions = Object.entries(ACTIONS)
    .map(([name, spec]) => callSignature(name, spec))
    .join(' · ')

  const sections = [...grouped.entries()].map(
    ([grp, items]) => `## ${grp} (${items.length})\n${items.map((x) => `- ${x}`).join('\n')}`
  )

  return [
    '# Orca Generative UI DSL Reference',
    'Syntax: one statement per line. `$x = 8` declares reactive state; `name = expr` binds a value; bare expressions render.',
    'Wrap your spec in `Card("Title", [...])`. Named args go last: `Slider($n, 1, 50, label: "Seats")`.',
    `Actions: ${actions}`,
    '',
    sections.length > 0 ? sections.join('\n\n') : 'No matching components found.',
  ].join('\n')
}

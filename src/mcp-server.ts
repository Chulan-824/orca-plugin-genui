// Lightweight stateless Streamable HTTP MCP server embedded inside the Orca plugin worker.
// Zero external dependencies (node:http + JSON-RPC 2.0).

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { compile, evaluate, formatDiagnostics, initialState } from './shared/core/index.ts'
import { formatComponentDirectory } from './shared/demos.ts'
import { renderSpecToStandaloneHtml } from './shared/static-html.ts'
import type { LiveEntry } from './protocol.ts'

const MAX_BODY_BYTES = 2 * 1024 * 1024
const MAX_VISUAL_HTML_BYTES = 524_288
const SAFE_VISUAL_NAME = /^[\p{L}\p{N}][\p{L}\p{M}\p{N}._-]{0,122}\.html$/u

export interface McpBridge {
  saveLiveEntry(input: { title: string; answer: string; spec: string; visualFile: string | null }): Promise<LiveEntry>
  getGalleryExample(componentOrFile: string): { file: string; source: string } | null
  shouldWriteVisualPreview(): Promise<boolean>
  log(message: string): void
}

interface JsonRpcRequest {
  jsonrpc?: string
  id?: string | number | null
  method?: string
  params?: Record<string, unknown>
}

const SERVER_INSTRUCTIONS = [
  'Orca Generative UI (genui) is active in this session.',
  'Division of labor with Orca native inline HTML (orca-chat-visuals):',
  '- Use Orca native inline HTML instead of genui for bespoke infographics, multi-dimensional radar charts with custom composite layouts, architecture/flow diagrams, or high-fidelity UI mockups/prototypes.',
  '- Use genui (render_ui) for structured interactive widgets & cards worth keeping in the right-sidebar Gen-UI Gallery:',
  '  - Weighted option comparisons or tradeoffs -> Decision(options, criteria) or Table',
  '  - Implementation plans or PERT effort -> Plan(steps) and Estimate(tasks, unit)',
  '  - Calculators, pricing, or what-if models -> reactive $state with Slider/Choice/Toggle + Metric',
  '  - Standard numeric trends or proportions -> Chart(type, labels, series), SegmentedBar, Sparkline, or Gauge',
  '  - Code reviews, lint/type issues, or patches -> Findings(items) and Diff(patch)',
  '  - Multi-question clarification -> Form(children, submit)',
  'Wrap specs in Card("Title", [...]). Valid tone values are neutral, good, warn, bad, info. Call list_genui_components or get_genui_example when unsure about DSL syntax.',
  'When ORCA_CHAT_SCRATCH_DIR is available in your environment, pass it as scratchDir to render_ui, then echo the returned ::orca-visual{file="..." title="..."} line verbatim at the top level of your reply (the generated inline HTML supports interactive Tabs, Decision weight sliders, Plan checklists, and Findings filters).',
  'If render_ui returns isError: true, fix the reported line:col diagnostics and call render_ui again in the same turn.',
].join('\n')

const TOOLS = [
  {
    name: 'render_ui',
    description:
      'Render an interactive Generative UI card in Orca Gen-UI Gallery (with interactive ::orca-visual chat preview when scratchDir is passed) ' +
      'for weighted comparisons (Decision/Table), plans (Plan/Estimate), calculators ($state + Slider/Choice/Toggle + Metric), ' +
      'standard charts (Chart/SegmentedBar), code reviews (Findings/Diff), or structured forms (Form). ' +
      'Prefer Orca native inline HTML (orca-chat-visuals) instead for bespoke infographics, custom radar dashboards, architecture diagrams, or high-fidelity UI mockups. ' +
      'Validates DSL synchronously (returns line:col diagnostics on error for same-turn retry).',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Short card title shown in Live feed and inline visual.' },
        answer: { type: 'string', description: 'One-sentence summary of the answer.' },
        spec: { type: 'string', description: 'Generative UI DSL source (usually wrapped in Card("Title", [...])).' },
        scratchDir: {
          type: 'string',
          description: 'Optional ORCA_CHAT_SCRATCH_DIR path where a standalone ::orca-visual HTML preview will be written.',
        },
        visualFile: {
          type: 'string',
          description: 'Optional .html filename inside scratchDir (default: genui-<shortId>.html).',
        },
      },
      required: ['answer', 'spec'],
    },
  },
  {
    name: 'list_genui_components',
    description: 'List Generative UI DSL syntax, actions, and component signatures (optionally filtered by group or query). Call before render_ui when unsure about exact parameter names.',
    inputSchema: {
      type: 'object',
      properties: {
        group: {
          type: 'string',
          description: 'Optional group filter: Layout, Content, Media, Data, Inputs, Widgets, Project, Dev, Manage, Evidence.',
        },
        query: { type: 'string', description: 'Optional substring filter on component name or signature.' },
      },
    },
  },
  {
    name: 'get_genui_example',
    description: 'Fetch a live .ui example specification from the bundled Gen-UI Gallery by component name or filename.',
    inputSchema: {
      type: 'object',
      properties: {
        component: { type: 'string', description: 'Component name (e.g. "Chart", "Decision", "Plan") or exact filename (e.g. "Chart-line.ui").' },
      },
      required: ['component'],
    },
  },
]

const PROMPTS = [
  {
    name: 'genui',
    description: 'Answer using an interactive Orca Generative UI card via render_ui (plus inline ::orca-visual preview).',
    arguments: [
      {
        name: 'topic',
        description: 'Optional topic, question, or UI to generate.',
        required: false,
      },
    ],
  },
  {
    name: 'genui-review',
    description: 'Present a code review or technical audit as interactive Findings, Diff, and Plan cards.',
    arguments: [
      {
        name: 'focus',
        description: 'Optional file, diff, or review focus area.',
        required: false,
      },
    ],
  },
]

function buildPromptMessages(name: string, args: Record<string, unknown>): {
  description: string
  messages: Array<{ role: 'user'; content: { type: 'text'; text: string } }>
} | null {
  if (name === 'genui') {
    const topic = typeof args.topic === 'string' && args.topic.trim() ? args.topic.trim() : null
    const text = [
      SERVER_INSTRUCTIONS,
      '',
      topic
        ? `Task: ${topic}\nBuild an interactive GenUI spec for this task and publish it with render_ui.`
        : 'For the current task, build an interactive GenUI spec and publish it with render_ui.',
    ].join('\n')
    return {
      description: 'Generate an interactive Generative UI card via render_ui.',
      messages: [{ role: 'user', content: { type: 'text', text } }],
    }
  }
  if (name === 'genui-review') {
    const focus = typeof args.focus === 'string' && args.focus.trim() ? args.focus.trim() : null
    const text = [
      SERVER_INSTRUCTIONS,
      '',
      focus
        ? `Review focus: ${focus}`
        : 'Review the current changes or target code.',
      'Publish the review via render_ui using Card + Findings([{severity, title, file, line, detail, fix}]) and (when actionable) Plan(steps).',
    ].join('\n')
    return {
      description: 'Render structured code review findings as interactive GenUI cards.',
      messages: [{ role: 'user', content: { type: 'text', text } }],
    }
  }
  return null
}

function sanitizeVisualFilename(raw: string | undefined, fallbackId: string): string {
  const base = raw ? basename(raw.trim()) : `genui-${fallbackId.slice(0, 8)}.html`
  const withExt = base.endsWith('.html') ? base : `${base}.html`
  if (SAFE_VISUAL_NAME.test(withExt) && !withExt.includes('..')) return withExt
  return `genui-${fallbackId.slice(0, 8)}.html`
}

function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolveBody, rejectBody) => {
    const chunks: string[] = []
    let size = 0
    req.on('data', (chunk) => {
      const str = typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk)
      size += str.length
      if (size > MAX_BODY_BYTES) {
        rejectBody(new Error('Request body exceeds 2 MiB limit'))
        return
      }
      chunks.push(str)
    })
    req.on('end', () => {
      try {
        resolveBody(JSON.parse(chunks.join('') || '{}'))
      } catch (err) {
        rejectBody(err)
      }
    })
    req.on('error', rejectBody)
  })
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(JSON.stringify(payload))
}

async function handleToolCall(
  name: string,
  args: Record<string, unknown>,
  bridge: McpBridge
): Promise<{ content: Array<{ type: 'text'; text: string }>; isError?: boolean }> {
  if (name === 'list_genui_components') {
    const group = typeof args.group === 'string' ? args.group : undefined
    const query = typeof args.query === 'string' ? args.query : undefined
    return {
      content: [{ type: 'text', text: formatComponentDirectory(group, query) }],
    }
  }

  if (name === 'get_genui_example') {
    const component = typeof args.component === 'string' ? args.component.trim() : ''
    if (!component) {
      return { content: [{ type: 'text', text: 'Missing required argument: component' }], isError: true }
    }
    const found = bridge.getGalleryExample(component)
    if (!found) {
      return {
        content: [{ type: 'text', text: `No bundled gallery example found for "${component}". Call list_genui_components first.` }],
        isError: true,
      }
    }
    return {
      content: [{ type: 'text', text: `# Example: ${found.file}\n\n\`\`\`ui\n${found.source.trim()}\n\`\`\`` }],
    }
  }

  if (name === 'render_ui') {
    const answer = typeof args.answer === 'string' ? args.answer.trim() : ''
    const spec = typeof args.spec === 'string' ? args.spec : ''
    const title = typeof args.title === 'string' && args.title.trim() ? args.title.trim() : 'Generative UI'
    const scratchDir = typeof args.scratchDir === 'string' && args.scratchDir.trim() ? args.scratchDir.trim() : null
    const requestedVisualFile = typeof args.visualFile === 'string' ? args.visualFile : undefined

    if (!spec.trim()) {
      return { content: [{ type: 'text', text: 'Missing required argument: spec' }], isError: true }
    }

    const compiled = compile(spec)
    if (!compiled.program) {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: `Spec compilation failed. Fix these diagnostics and call render_ui again:\n${formatDiagnostics(compiled.diagnostics)}`,
          },
        ],
      }
    }

    const evaluated = evaluate(compiled.program, initialState(compiled.program), new Map())
    const evalErrors = evaluated.diagnostics.filter((d) => d.severity === 'error')
    if (evalErrors.length > 0) {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: `Spec evaluation failed. Fix these diagnostics and call render_ui again:\n${formatDiagnostics(evalErrors)}`,
          },
        ],
      }
    }

    let writtenVisualFile: string | null = null
    let visualNote = ''

    const shouldWrite = await bridge.shouldWriteVisualPreview()
    if (shouldWrite && scratchDir) {
      try {
        const resolvedDir = resolve(scratchDir)
        if (!existsSync(resolvedDir)) mkdirSync(resolvedDir, { recursive: true })
        const fileName = sanitizeVisualFilename(requestedVisualFile, String(Date.now()))
        const html = renderSpecToStandaloneHtml(spec, title)
        if (html.length <= MAX_VISUAL_HTML_BYTES) {
          writeFileSync(join(resolvedDir, fileName), html, 'utf8')
          writtenVisualFile = fileName
          const safeTitleAttr = title.replace(/"/g, "'").slice(0, 100)
          visualNote = `\nInline chat preview written: ${fileName}\nInclude this exact top-level line in your chat reply:\n::orca-visual{file="${fileName}" title="${safeTitleAttr}"}`
        } else {
          visualNote = '\nSkipped inline visual preview because generated HTML exceeded 512 KB.'
        }
      } catch (err) {
        bridge.log(`Failed to write visual preview: ${String(err)}`)
      }
    }

    const entry = await bridge.saveLiveEntry({
      title,
      answer,
      spec,
      visualFile: writtenVisualFile,
    })

    return {
      content: [
        {
          type: 'text',
          text:
            `Rendered live interactive UI in Orca Gen-UI Gallery panel (entry id: ${entry.id}, title: "${entry.title}").` +
            visualNote,
        },
      ],
    }
  }

  return {
    isError: true,
    content: [{ type: 'text', text: `Unknown tool: ${name}` }],
  }
}

export function startEmbeddedMcpServer(
  port: number,
  bridge: McpBridge
): Promise<{ server: Server; url: string }> {
  return new Promise((resolveStart, rejectStart) => {
    const server = createServer((req, res) => {
      const urlPath = (req.url ?? '/').split('?')[0]
      if (urlPath !== '/mcp' && urlPath !== '/') {
        sendJson(res, 404, { error: 'Not found' })
        return
      }

      if (req.method === 'DELETE') {
        res.writeHead(200)
        res.end()
        return
      }

      if (req.method !== 'POST') {
        res.writeHead(405, { Allow: 'POST, DELETE' })
        res.end()
        return
      }

      void (async () => {
        let body: JsonRpcRequest
        try {
          body = (await readJsonBody(req)) as JsonRpcRequest
        } catch {
          sendJson(res, 400, {
            jsonrpc: '2.0',
            id: null,
            error: { code: -32700, message: 'Parse error' },
          })
          return
        }

        const id = body.id ?? null
        const method = body.method ?? ''

        if (method === 'notifications/initialized' || method.startsWith('notifications/')) {
          res.writeHead(202)
          res.end()
          return
        }

        if (method === 'initialize') {
          sendJson(res, 200, {
            jsonrpc: '2.0',
            id,
            result: {
              protocolVersion: '2025-03-26',
              capabilities: { tools: {}, prompts: {} },
              serverInfo: { name: 'orca-plugin-genui', version: '0.1.3' },
              instructions: SERVER_INSTRUCTIONS,
            },
          })
          return
        }

        if (method === 'ping') {
          sendJson(res, 200, { jsonrpc: '2.0', id, result: {} })
          return
        }

        if (method === 'tools/list') {
          sendJson(res, 200, { jsonrpc: '2.0', id, result: { tools: TOOLS } })
          return
        }

        if (method === 'prompts/list') {
          sendJson(res, 200, { jsonrpc: '2.0', id, result: { prompts: PROMPTS } })
          return
        }

        if (method === 'prompts/get') {
          const params = body.params ?? {}
          const promptName = typeof params.name === 'string' ? params.name : ''
          const promptArgs =
            params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
              ? (params.arguments as Record<string, unknown>)
              : {}
          const built = buildPromptMessages(promptName, promptArgs)
          if (!built) {
            sendJson(res, 200, {
              jsonrpc: '2.0',
              id,
              error: { code: -32602, message: `Unknown prompt: ${promptName}` },
            })
            return
          }
          sendJson(res, 200, { jsonrpc: '2.0', id, result: built })
          return
        }

        if (method === 'tools/call') {
          const params = body.params ?? {}
          const toolName = typeof params.name === 'string' ? params.name : ''
          const toolArgs =
            params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
              ? (params.arguments as Record<string, unknown>)
              : {}
          try {
            const result = await handleToolCall(toolName, toolArgs, bridge)
            sendJson(res, 200, { jsonrpc: '2.0', id, result })
          } catch (err) {
            sendJson(res, 200, {
              jsonrpc: '2.0',
              id,
              result: {
                isError: true,
                content: [{ type: 'text', text: `Tool error: ${String(err)}` }],
              },
            })
          }
          return
        }

        sendJson(res, 200, {
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Method not found: ${method}` },
        })
      })()
    })

    server.on('error', (err) => {
      rejectStart(err)
    })

    server.listen(port, '127.0.0.1', () => {
      resolveStart({ server, url: `http://127.0.0.1:${port}/mcp` })
    })
  })
}

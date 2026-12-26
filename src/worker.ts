// Orca trusted-worker entry for Generative UI.
// Hosts bundled gallery/*.ui access, persistent Live feed storage, commands, status bar updates,
// and the embedded local Streamable HTTP MCP server for render_ui / list_genui_components / get_genui_example.

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import type { Server } from 'node:http'
import type { OrcaWorkerApi } from 'orca/worker'
import type { GalleryExampleMeta, LiveEntry, McpStatus } from './protocol.ts'
import { DEMO_PRESETS } from './shared/demos.ts'
import { validateLiveSpec } from './shared/validate-live.ts'
import { startEmbeddedMcpServer } from './mcp-server.ts'

const LIVE_STORAGE_KEY = 'live.entries.v1'
const MAX_LIVE_ENTRIES = 50
const DEFAULT_MCP_PORT = 41927

const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const GALLERY_DIR = join(PLUGIN_ROOT, 'gallery')

let activeMcpServer: Server | null = null

function listBundledExamples(): GalleryExampleMeta[] {
  if (!existsSync(GALLERY_DIR)) return []
  return readdirSync(GALLERY_DIR)
    .filter((f) => f.endsWith('.ui'))
    .sort((a, b) => a.localeCompare(b))
    .map((file) => {
      const stem = file.slice(0, -3)
      const dash = stem.indexOf('-')
      return {
        file,
        component: dash === -1 ? stem : stem.slice(0, dash),
        variant: dash === -1 ? null : stem.slice(dash + 1),
      }
    })
}

function readBundledExample(fileOrComponent: string): { file: string; source: string } | null {
  if (!existsSync(GALLERY_DIR)) return null
  const clean = basename(fileOrComponent.trim())
  const candidates = clean.endsWith('.ui') ? [clean] : [`${clean}.ui`]
  for (const name of candidates) {
    const full = join(GALLERY_DIR, name)
    if (full.startsWith(GALLERY_DIR) && existsSync(full)) {
      return { file: name, source: readFileSync(full, 'utf8') }
    }
  }
  // Case-insensitive lookup by component name
  const lower = clean.replace(/\.ui$/i, '').toLowerCase()
  const match = listBundledExamples().find(
    (item) => item.component.toLowerCase() === lower && item.variant === null
  )
  if (match) {
    return { file: match.file, source: readFileSync(join(GALLERY_DIR, match.file), 'utf8') }
  }
  return null
}

async function readLiveEntries(orca: OrcaWorkerApi): Promise<LiveEntry[]> {
  const raw = await orca.storage.get(LIVE_STORAGE_KEY)
  if (!Array.isArray(raw)) return []
  return raw as unknown as LiveEntry[]
}

async function writeLiveEntries(orca: OrcaWorkerApi, entries: LiveEntry[]): Promise<void> {
  const trimmed = entries.slice(0, MAX_LIVE_ENTRIES)
  await orca.storage.set(LIVE_STORAGE_KEY, trimmed as unknown as Parameters<typeof orca.storage.set>[1])
}

async function readFocusedWorkspaceName(orca: OrcaWorkerApi): Promise<string | null> {
  try {
    const ctx = await orca.host.call('workspace.readContext', {})
    const rec = ctx as unknown as { workspace?: { name?: string }; name?: string } | null
    return rec?.workspace?.name ?? rec?.name ?? null
  } catch {
    return null
  }
}

async function updateStatusBar(orca: OrcaWorkerApi, count: number, status: McpStatus): Promise<void> {
  try {
    await orca.host.call('statusBar.update', {
      id: 'genui-status',
      text: count > 0 ? `GenUI (${count})` : 'GenUI',
      tone: status.running ? 'neutral' : 'warning',
      tooltip: status.running
        ? `Generative UI · MCP ready at ${status.url}`
        : `Generative UI · MCP offline (${status.error ?? 'stopped'})`,
    })
  } catch {
    // Status bar update is best-effort
  }
}

export default async function activate(orca: OrcaWorkerApi): Promise<void> {
  const configuredPort = await orca.settings.get('mcpPort')
  const port =
    typeof configuredPort === 'number' && configuredPort >= 1024 && configuredPort <= 65535
      ? Math.round(configuredPort)
      : DEFAULT_MCP_PORT

  let mcpStatus: McpStatus = {
    running: false,
    port,
    url: `http://127.0.0.1:${port}/mcp`,
    error: null,
  }

  const pushLive = async (entries: LiveEntry[], latestId: string | null) => {
    orca.panels.post('live.updated', { entries, latestId })
    await updateStatusBar(orca, entries.length, mcpStatus)
  }

  const saveEntry = async (input: {
    title: string
    answer: string
    spec: string
    visualFile: string | null
  }): Promise<{ entry: LiveEntry; entries: LiveEntry[] }> => {
    const existing = await readLiveEntries(orca)
    const entry: LiveEntry = {
      id: randomUUID(),
      title: input.title.trim() || 'Generative UI',
      answer: input.answer.trim(),
      spec: input.spec,
      createdAt: Date.now(),
      workspaceName: await readFocusedWorkspaceName(orca),
      visualFile: input.visualFile,
    }
    const entries = [entry, ...existing].slice(0, MAX_LIVE_ENTRIES)
    await writeLiveEntries(orca, entries)
    await pushLive(entries, entry.id)
    return { entry, entries }
  }

  // Start embedded Streamable HTTP MCP server
  try {
    const started = await startEmbeddedMcpServer(port, {
      async saveLiveEntry(input) {
        const { entry } = await saveEntry(input)
        return entry
      },
      getGalleryExample(componentOrFile) {
        return readBundledExample(componentOrFile)
      },
      async shouldWriteVisualPreview() {
        const v = await orca.settings.get('autoVisualPreview')
        return v !== false
      },
      log(message) {
        orca.log(message)
      },
    })
    activeMcpServer = started.server
    mcpStatus = { running: true, port, url: started.url, error: null }
    orca.log(`Embedded GenUI MCP server listening on ${started.url}`)
  } catch (err) {
    mcpStatus = {
      running: false,
      port,
      url: `http://127.0.0.1:${port}/mcp`,
      error: err instanceof Error ? err.message : String(err),
    }
    orca.log(`Failed to bind embedded MCP server on port ${port}: ${mcpStatus.error}`)
  }

  const initialEntries = await readLiveEntries(orca)
  await updateStatusBar(orca, initialEntries.length, mcpStatus)
  orca.panels.post('mcp.status', mcpStatus)

  // Panel / Editor RPC handlers
  orca.panels.handle('gallery.list', async () => ({
    examples: listBundledExamples(),
  }))

  orca.panels.handle('gallery.get', async ({ file }) => {
    const found = readBundledExample(file)
    if (!found) {
      const err = new Error(`Gallery example not found: ${file}`) as Error & { code?: string }
      err.code = 'invalid_params'
      throw err
    }
    return found
  })

  orca.panels.handle('live.list', async () => ({
    entries: await readLiveEntries(orca),
  }))

  orca.panels.handle('live.add', async ({ title, answer, spec }) => {
    const failure = validateLiveSpec(typeof spec === 'string' ? spec : '')
    if (failure) {
      throw Object.assign(new Error(failure.diagnostics), { code: 'invalid_params' })
    }
    return saveEntry({
      title,
      answer: answer ?? '',
      spec,
      visualFile: null,
    })
  })

  orca.panels.handle('live.delete', async ({ id }) => {
    const entries = (await readLiveEntries(orca)).filter((item) => item.id !== id)
    await writeLiveEntries(orca, entries)
    await pushLive(entries, entries[0]?.id ?? null)
    return { entries }
  })

  orca.panels.handle('live.clear', async () => {
    await writeLiveEntries(orca, [])
    await pushLive([], null)
    return { entries: [] }
  })

  orca.panels.handle('demo.insert', async ({ preset }) => {
    const pick = DEMO_PRESETS[preset ?? 'pricing'] ?? DEMO_PRESETS.pricing
    return saveEntry({
      title: pick.title,
      answer: pick.answer,
      spec: pick.spec,
      visualFile: null,
    })
  })

  orca.panels.handle('mcp.status', async () => mcpStatus)

  // Commands
  orca.commands.register('show-status', async () => {
    const entries = await readLiveEntries(orca)
    const msg = mcpStatus.running
      ? `GenUI MCP listening on ${mcpStatus.url} · ${entries.length} live card(s)`
      : `GenUI MCP offline on port ${mcpStatus.port}: ${mcpStatus.error ?? 'unknown error'}`
    try {
      await orca.host.call('notifications.show', {
        title: 'Generative UI',
        body: msg,
      })
    } catch {
      // Ignore if notification capability was declined
    }
    return msg
  })

  orca.commands.register('insert-demo', async () => {
    const { entry } = await saveEntry({
      title: DEMO_PRESETS.pricing.title,
      answer: DEMO_PRESETS.pricing.answer,
      spec: DEMO_PRESETS.pricing.spec,
      visualFile: null,
    })
    return `Inserted demo card "${entry.title}" into Gen-UI Gallery Live feed.`
  })

  orca.commands.register('clear-live', async () => {
    await writeLiveEntries(orca, [])
    await pushLive([], null)
    return 'Cleared Gen-UI Gallery Live feed.'
  })
}

export async function deactivate(): Promise<void> {
  if (!activeMcpServer) return
  const srv = activeMcpServer
  activeMcpServer = null
  await new Promise<void>((resolveClose) => {
    srv.close(() => resolveClose())
  })
}

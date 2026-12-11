// Panel/Editor <-> Worker typed RPC and push event contract.
export {}

export interface GalleryExampleMeta {
  /** Filename without directory, e.g. "Card.ui" or "Chart-line.ui". */
  file: string
  /** Component name before the first "-", e.g. "Card" or "Chart". */
  component: string
  /** Variant label after "-", or null for the primary example. */
  variant: string | null
}

export interface LiveEntry {
  id: string
  title: string
  answer: string
  spec: string
  createdAt: number
  workspaceName: string | null
  visualFile: string | null
}

export interface McpStatus {
  running: boolean
  port: number
  url: string
  error: string | null
}

declare module 'orca' {
  interface PluginRequests {
    'gallery.list': {
      output: {
        examples: GalleryExampleMeta[]
      }
    }
    'gallery.get': {
      input: { file: string }
      output: { file: string; source: string }
    }
    'live.list': {
      output: { entries: LiveEntry[] }
    }
    'live.add': {
      input: { title: string; answer?: string; spec: string }
      output: { entry: LiveEntry; entries: LiveEntry[] }
    }
    'live.delete': {
      input: { id: string }
      output: { entries: LiveEntry[] }
    }
    'live.clear': {
      output: { entries: LiveEntry[] }
    }
    'demo.insert': {
      input: { preset?: 'pricing' | 'decision' | 'plan' }
      output: { entry: LiveEntry; entries: LiveEntry[] }
    }
    'mcp.status': {
      output: McpStatus
    }
  }

  interface PluginPanelEvents {
    'live.updated': { entries: LiveEntry[]; latestId: string | null }
    'mcp.status': McpStatus
  }
}

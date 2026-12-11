// Custom Editor for .genui (default) and .ui (option) files in Orca's main editor area.
import './protocol.ts'
import type { Action, Diagnostic } from './shared/core/types.ts'
import { mountSpec, type MountedSpec } from './shared/renderer.ts'

type ViewMode = 'split' | 'preview' | 'source'

const app = document.getElementById('editor-app')!
const toastEl = document.getElementById('toast')!

let viewMode: ViewMode = 'split'
let mounted: MountedSpec | null = null
let toastTimer: number | null = null

function showToast(message: string): void {
  toastEl.textContent = message
  toastEl.classList.add('is-visible')
  if (toastTimer !== null) window.clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => {
    toastEl.classList.remove('is-visible')
  }, 2400)
}

function handleAction(action: Action): void {
  if (action.type === 'copy') {
    void navigator.clipboard.writeText(action.text).then(() => showToast('Copied to clipboard'))
    return
  }
  if (action.type === 'openUrl') {
    if (orca.shell?.openExternal) void orca.shell.openExternal(action.url)
    else showToast(`URL: ${action.url}`)
    return
  }
  if (action.type === 'queue') {
    showToast(`Queued: ${action.text.slice(0, 70)}`)
    return
  }
  if (action.type === 'send') {
    showToast(`Would send: ${action.text.slice(0, 70)}`)
  }
}

function createEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

async function boot(): Promise<void> {
  if (!orca.document) {
    app.textContent = 'Editor document API unavailable.'
    return
  }

  const session = await orca.document.session<string>({
    decode: (content) => (content.kind === 'text' ? content.text : ''),
    encode: (text) => ({ kind: 'text', text }),
    merge: (_base, outside, mine) => (mine === outside ? outside : mine),
  })

  const topbar = createEl('header', 'topbar')
  const tabs = createEl('div', 'nav-tabs')
  const modeButtons = new Map<ViewMode, HTMLButtonElement>()
  for (const mode of ['split', 'preview', 'source'] as const) {
    const label = mode === 'split' ? 'Split' : mode === 'preview' ? 'Preview' : 'Source'
    const btn = createEl('button', `nav-tab${viewMode === mode ? ' is-active' : ''}`, label)
    btn.type = 'button'
    btn.addEventListener('click', () => {
      viewMode = mode
      applyMode()
    })
    modeButtons.set(mode, btn)
    tabs.appendChild(btn)
  }

  const diagBadge = createEl('span', 'mcp-pill', 'Ready')
  topbar.append(tabs, diagBadge)

  const split = createEl('div', 'editor-split')
  const sourcePane = createEl('div', 'editor-pane editor-pane-source')
  const textarea = createEl('textarea', 'spec-editor-area')
  textarea.value = session.value
  textarea.readOnly = session.readOnly
  textarea.spellcheck = false
  sourcePane.appendChild(textarea)

  const previewPane = createEl('div', 'editor-pane editor-pane-preview')
  const previewHost = createEl('div')
  previewPane.appendChild(previewHost)

  split.append(sourcePane, previewPane)
  app.append(topbar, split)

  const updateDiagnostics = (diags: readonly Diagnostic[]) => {
    if (diags.length === 0) {
      diagBadge.textContent = 'OK · 0 issues'
    } else {
      diagBadge.textContent = `${diags.length} issue(s) · L${diags[0].line}`
    }
  }

  mounted = mountSpec(previewHost, session.value, {
    streaming: true,
    onDiagnostics: updateDiagnostics,
    onAction: handleAction,
  })

  const applyMode = () => {
    split.className = `editor-split mode-${viewMode}`
    sourcePane.style.display = viewMode === 'preview' ? 'none' : 'flex'
    previewPane.style.display = viewMode === 'source' ? 'none' : 'flex'
    for (const [m, b] of modeButtons) {
      b.classList.toggle('is-active', m === viewMode)
    }
  }
  applyMode()

  textarea.addEventListener('input', () => {
    session.change(textarea.value)
    mounted?.update(textarea.value)
  })

  session.onReplace((nextText) => {
    if (textarea.value !== nextText) {
      textarea.value = nextText
      mounted?.update(nextText)
    }
  })
}

void boot()

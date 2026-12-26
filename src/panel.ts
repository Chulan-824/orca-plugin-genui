// Right-sidebar Gen-UI Gallery Panel: Live Feed + 88-Component Gallery + Spec Playground.
import './protocol.ts'
import type { GalleryExampleMeta, LiveEntry, McpStatus } from './protocol.ts'
import { COMPONENTS, componentSignature, type ComponentGroup, type ComponentName } from './shared/core/catalog.ts'
import type { Action, Diagnostic } from './shared/core/types.ts'
import { componentsIn, GALLERY_GROUPS, GALLERY_ORDER, searchComponents } from './shared/logic/gallery-search.ts'
import { DEFAULT_PLAYGROUND_SPEC, PHASE1_NATIVE_COMPONENTS } from './shared/demos.ts'
import { mountSpec, type MountedSpec } from './shared/renderer.ts'

type TabId = 'live' | 'gallery' | 'playground'

const PLAYGROUND_STORAGE_KEY = 'playground.draft.v1'

const app = document.getElementById('app')!
const toastEl = document.getElementById('toast')!

let activeTab: TabId = 'gallery'
let liveEntries: LiveEntry[] = []
let selectedLiveId: string | null = null
let examples: GalleryExampleMeta[] = []
const exampleSourceCache = new Map<string, string>()

let searchQuery = ''
let selectedGroup: ComponentGroup | 'All' = 'Layout'
let selectedComponent: ComponentName | null = null
let showAllVariants = false
let playgroundSource = DEFAULT_PLAYGROUND_SPEC
let mcpStatus: McpStatus = { running: false, port: 41927, url: 'http://127.0.0.1:41927/mcp', error: null }

const replyQueue: Array<{ id: string; text: string }> = []
let mountedInstances: MountedSpec[] = []
let toastTimer: number | null = null

function showToast(message: string): void {
  toastEl.textContent = message
  toastEl.classList.add('is-visible')
  if (toastTimer !== null) window.clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => {
    toastEl.classList.remove('is-visible')
  }, 2600)
}

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    showToast('Copied to clipboard')
  } catch {
    showToast('Copy unavailable in this frame')
  }
}

function handleCardAction(action: Action, mode: 'live' | 'sandbox'): void {
  if (action.type === 'copy') {
    void copyText(action.text)
    return
  }
  if (action.type === 'openUrl') {
    if (orca.shell?.openExternal) {
      void orca.shell.openExternal(action.url)
    } else {
      showToast(`URL: ${action.url}`)
    }
    return
  }
  if (action.type === 'queue') {
    replyQueue.push({ id: `${Date.now()}-${Math.random()}`, text: action.text })
    renderQueueBar()
    showToast(`Queued (${replyQueue.length}): ${action.text.slice(0, 60)}`)
    return
  }
  if (action.type === 'send') {
    const merged = [...replyQueue.map((q) => q.text), action.text].join('\n')
    if (mode === 'sandbox') {
      showToast(`Would send: ${merged.slice(0, 90)}`)
    } else {
      replyQueue.length = 0
      renderQueueBar()
      void copyText(merged)
      showToast('Reply copied — paste into active Orca chat')
    }
  }
}

function clearMounted(): void {
  for (const m of mountedInstances) m.destroy()
  mountedInstances = []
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

function renderTopbar(): HTMLElement {
  const bar = createEl('header', 'topbar')
  const tabs = createEl('div', 'nav-tabs')

  const defs: Array<{ id: TabId; label: string }> = [
    { id: 'live', label: liveEntries.length > 0 ? `Live (${liveEntries.length})` : 'Live' },
    { id: 'gallery', label: 'Gallery' },
    { id: 'playground', label: 'Playground' },
  ]

  for (const d of defs) {
    const btn = createEl('button', `nav-tab${activeTab === d.id ? ' is-active' : ''}`, d.label)
    btn.type = 'button'
    btn.addEventListener('click', () => {
      activeTab = d.id
      renderApp()
    })
    tabs.appendChild(btn)
  }

  const pill = createEl('div', 'mcp-pill')
  pill.title = mcpStatus.running ? `MCP Streamable HTTP: ${mcpStatus.url}` : `MCP offline: ${mcpStatus.error ?? 'not started'}`
  const dot = createEl('span', `mcp-dot ${mcpStatus.running ? 'is-online' : 'is-offline'}`)
  pill.append(dot, createEl('span', undefined, mcpStatus.running ? `MCP :${mcpStatus.port}` : 'MCP off'))

  bar.append(tabs, pill)
  return bar
}

function renderLiveTab(scroll: HTMLElement): void {
  const toolbar = createEl('div', 'genui-row-between')
  const demoRow = createEl('div', 'genui-row')
  for (const preset of ['pricing', 'decision', 'plan'] as const) {
    const btn = createEl('button', 'genui-btn genui-btn-sm', `+ ${preset}`)
    btn.type = 'button'
    btn.addEventListener('click', () => {
      void orca.plugin.request('demo.insert', { preset }).then(({ entry, entries }) => {
        liveEntries = entries
        selectedLiveId = entry.id
        renderApp()
      })
    })
    demoRow.appendChild(btn)
  }
  toolbar.appendChild(demoRow)

  if (liveEntries.length > 0) {
    const clearBtn = createEl('button', 'genui-btn genui-btn-sm', 'Clear')
    clearBtn.type = 'button'
    clearBtn.addEventListener('click', () => {
      void orca.plugin.request('live.clear', undefined).then(() => {
        liveEntries = []
        selectedLiveId = null
        renderApp()
      })
    })
    toolbar.appendChild(clearBtn)
  }
  scroll.appendChild(toolbar)

  if (liveEntries.length === 0) {
    const empty = createEl('div', 'empty-state')
    empty.append(
      createEl('strong', undefined, 'No live Generative UI cards yet'),
      createEl(
        'div',
        'genui-muted',
        'Ask an Orca agent to call MCP tool render_ui, or insert a demo card above to try live interactive controls.'
      )
    )
    scroll.appendChild(empty)
    return
  }

  // Selector strip for multiple live cards
  if (liveEntries.length > 1) {
    const strip = createEl('div', 'pill-strip')
    for (const entry of liveEntries) {
      const isCur = (selectedLiveId ?? liveEntries[0].id) === entry.id
      const btn = createEl('button', `pill-btn${isCur ? ' is-active' : ''}`, entry.title)
      btn.type = 'button'
      btn.addEventListener('click', () => {
        selectedLiveId = entry.id
        renderApp()
      })
      strip.appendChild(btn)
    }
    scroll.appendChild(strip)
  }

  const current = liveEntries.find((e) => e.id === selectedLiveId) ?? liveEntries[0]
  if (current.answer) {
    scroll.appendChild(createEl('div', 'genui-muted', current.answer))
  }

  const mountHost = createEl('div')
  mountedInstances.push(
    mountSpec(mountHost, current.spec, {
      onAction: (action) => handleCardAction(action, 'live'),
    })
  )
  scroll.appendChild(mountHost)

  const footer = createEl('div', 'genui-row-between')
  const metaText = [
    current.workspaceName && `Workspace: ${current.workspaceName}`,
    current.visualFile && `Visual: ${current.visualFile}`,
  ]
    .filter(Boolean)
    .join(' · ')
  footer.appendChild(createEl('span', 'genui-muted', metaText || new Date(current.createdAt).toLocaleTimeString()))

  const acts = createEl('div', 'genui-row')
  const editBtn = createEl('button', 'genui-btn genui-btn-sm', 'Playground')
  editBtn.type = 'button'
  editBtn.addEventListener('click', () => {
    playgroundSource = current.spec
    activeTab = 'playground'
    void orca.storage.set(PLAYGROUND_STORAGE_KEY, playgroundSource)
    renderApp()
  })
  const copyBtn = createEl('button', 'genui-btn genui-btn-sm', 'Copy spec')
  copyBtn.type = 'button'
  copyBtn.addEventListener('click', () => void copyText(current.spec))
  const delBtn = createEl('button', 'genui-btn genui-btn-sm', 'Delete')
  delBtn.type = 'button'
  delBtn.addEventListener('click', () => {
    void orca.plugin.request('live.delete', { id: current.id }).then(({ entries }) => {
      liveEntries = entries
      selectedLiveId = entries[0]?.id ?? null
      renderApp()
    })
  })
  acts.append(editBtn, copyBtn, delBtn)
  footer.appendChild(acts)
  scroll.appendChild(footer)
}

async function loadExampleSource(file: string): Promise<string> {
  const cached = exampleSourceCache.get(file)
  if (cached !== undefined) return cached
  const res = await orca.plugin.request('gallery.get', { file })
  exampleSourceCache.set(file, res.source)
  return res.source
}

function renderGalleryCard(component: ComponentName, fileList: GalleryExampleMeta[]): HTMLElement {
  const section = createEl('section', 'gallery-section')
  const meta = createEl('div', 'gallery-meta')
  meta.append(
    createEl('strong', undefined, component),
    createEl(
      'span',
      `genui-badge ${PHASE1_NATIVE_COMPONENTS.has(component) ? 'genui-tone-good' : 'genui-tone-info'}`,
      PHASE1_NATIVE_COMPONENTS.has(component) ? COMPONENTS[component].group : `${COMPONENTS[component].group} · Phase 2`
    )
  )
  section.append(meta, createEl('div', 'gallery-sig', componentSignature(component)))

  if (fileList.length === 0) {
    section.appendChild(createEl('div', 'genui-muted', 'No bundled .ui example for this component.'))
    return section
  }

  const primary = fileList.find((item) => item.variant === null) ?? fileList[0]
  for (const item of showAllVariants ? fileList : [primary]) {
    const cardWrap = createEl('div', 'genui-stack')
    if (item.variant) {
      cardWrap.appendChild(createEl('div', 'genui-muted', `Variant: ${item.variant}`))
    }

    const previewBox = createEl('div', 'genui-muted', 'Loading example…')
    const sourcePre = createEl('pre', 'genui-code')
    sourcePre.style.display = 'none'

    const actions = createEl('div', 'gallery-actions')
    const toggleSrcBtn = createEl('button', 'genui-btn genui-btn-sm', 'Source')
    toggleSrcBtn.type = 'button'
    const copyBtn = createEl('button', 'genui-btn genui-btn-sm', 'Copy')
    copyBtn.type = 'button'
    const playBtn = createEl('button', 'genui-btn genui-btn-sm', 'Open in Playground')
    playBtn.type = 'button'
    actions.append(toggleSrcBtn, copyBtn, playBtn)

    cardWrap.append(previewBox, actions, sourcePre)
    section.appendChild(cardWrap)

    void loadExampleSource(item.file)
      .then((src) => {
        if (!previewBox.isConnected) return
        sourcePre.textContent = src
        mountedInstances.push(
          mountSpec(previewBox, src, {
            onAction: (action) => handleCardAction(action, 'sandbox'),
          })
        )
        toggleSrcBtn.addEventListener('click', () => {
          sourcePre.style.display = sourcePre.style.display === 'none' ? 'block' : 'none'
        })
        copyBtn.addEventListener('click', () => void copyText(src))
        playBtn.addEventListener('click', () => {
          playgroundSource = src
          activeTab = 'playground'
          void orca.storage.set(PLAYGROUND_STORAGE_KEY, playgroundSource)
          renderApp()
        })
      })
      .catch((err) => {
        previewBox.textContent = `Failed to load ${item.file}: ${String(err)}`
      })
  }

  return section
}

function renderGalleryTab(scroll: HTMLElement): void {
  // Search + Variants toggle
  const searchRow = createEl('div', 'search-bar')
  const searchInput = createEl('input', 'genui-input')
  searchInput.type = 'search'
  searchInput.placeholder = `Search ${Object.keys(COMPONENTS).length} components & ${examples.length} examples…`
  searchInput.value = searchQuery
  searchInput.addEventListener('input', () => {
    searchQuery = searchInput.value
    selectedComponent = null
    renderGalleryList(listHost)
  })
  const variantBtn = createEl('button', `genui-btn genui-btn-sm${showAllVariants ? ' genui-btn-primary' : ''}`, showAllVariants ? 'All variants' : 'Primary')
  variantBtn.type = 'button'
  variantBtn.addEventListener('click', () => {
    showAllVariants = !showAllVariants
    renderApp()
  })
  searchRow.append(searchInput, variantBtn)
  scroll.appendChild(searchRow)

  // Group pills
  const groupStrip = createEl('div', 'pill-strip')
  const allBtn = createEl('button', `pill-btn${selectedGroup === 'All' ? ' is-active' : ''}`, 'All')
  allBtn.type = 'button'
  allBtn.addEventListener('click', () => {
    selectedGroup = 'All'
    selectedComponent = null
    renderApp()
  })
  groupStrip.appendChild(allBtn)

  for (const grp of GALLERY_GROUPS) {
    const btn = createEl('button', `pill-btn${selectedGroup === grp ? ' is-active' : ''}`, grp)
    btn.type = 'button'
    btn.addEventListener('click', () => {
      selectedGroup = grp
      selectedComponent = null
      renderApp()
    })
    groupStrip.appendChild(btn)
  }
  scroll.appendChild(groupStrip)

  // Component chips within current group when not searching
  if (!searchQuery.trim() && selectedGroup !== 'All') {
    const comps = componentsIn(selectedGroup)
    const chipStrip = createEl('div', 'pill-strip')
    for (const c of comps) {
      const btn = createEl('button', `pill-btn${selectedComponent === c ? ' is-active' : ''}`, c)
      btn.type = 'button'
      btn.addEventListener('click', () => {
        selectedComponent = selectedComponent === c ? null : c
        renderApp()
      })
      chipStrip.appendChild(btn)
    }
    scroll.appendChild(chipStrip)
  }

  const listHost = createEl('div', 'genui-stack')
  scroll.appendChild(listHost)
  renderGalleryList(listHost)
}

function renderGalleryList(listHost: HTMLElement): void {
  clearMounted()
  listHost.textContent = ''

  const variantsByComponent = new Map<string, GalleryExampleMeta[]>()
  const variantNamesByComponent = new Map<ComponentName, string[]>()
  for (const ex of examples) {
    const list = variantsByComponent.get(ex.component) ?? []
    list.push(ex)
    variantsByComponent.set(ex.component, list)
    if (ex.variant && ex.component in COMPONENTS) {
      const compName = ex.component as ComponentName
      const names = variantNamesByComponent.get(compName) ?? []
      names.push(ex.variant)
      variantNamesByComponent.set(compName, names)
    }
  }

  let targets: readonly ComponentName[]
  if (searchQuery.trim()) {
    targets = searchComponents(searchQuery, variantNamesByComponent).map((m) => m.name)
  } else if (selectedComponent) {
    targets = [selectedComponent]
  } else if (selectedGroup === 'All') {
    targets = GALLERY_ORDER
  } else {
    targets = componentsIn(selectedGroup)
  }

  if (targets.length === 0) {
    listHost.appendChild(createEl('div', 'genui-muted', 'No components matched your query.'))
    return
  }

  for (const name of targets) {
    const files = variantsByComponent.get(name) ?? []
    listHost.appendChild(renderGalleryCard(name, files))
  }
}

function renderPlaygroundTab(scroll: HTMLElement): void {
  const controls = createEl('div', 'genui-row-between')
  controls.appendChild(createEl('strong', undefined, 'Live Spec Playground'))
  const btns = createEl('div', 'genui-row')
  const resetBtn = createEl('button', 'genui-btn genui-btn-sm', 'Reset demo')
  resetBtn.type = 'button'
  resetBtn.addEventListener('click', () => {
    playgroundSource = DEFAULT_PLAYGROUND_SPEC
    void orca.storage.set(PLAYGROUND_STORAGE_KEY, playgroundSource)
    renderApp()
  })
  const publishBtn = createEl('button', 'genui-btn genui-btn-sm genui-btn-primary', 'Send to Live')
  publishBtn.type = 'button'
  let publishing = false
  let hasErrors = false
  publishBtn.addEventListener('click', () => {
    if (publishing || hasErrors) return
    publishing = true
    publishBtn.disabled = true
    void orca.plugin
      .request('live.add', {
        title: 'Playground Spec',
        answer: 'Published from Gen-UI Playground.',
        spec: playgroundSource,
      })
      .then(({ entry, entries }) => {
        liveEntries = entries
        selectedLiveId = entry.id
        activeTab = 'live'
        renderApp()
        showToast('Published to Live tab')
      })
      .catch((err) => {
        publishing = false
        publishBtn.disabled = hasErrors
        showToast(`Publish failed: ${err instanceof Error ? err.message : String(err)}`)
      })
  })
  btns.append(resetBtn, publishBtn)
  controls.appendChild(btns)
  scroll.appendChild(controls)

  const editor = createEl('textarea', 'spec-editor-area')
  editor.value = playgroundSource
  editor.spellcheck = false
  scroll.appendChild(editor)

  const diagLine = createEl('div', 'genui-muted')
  scroll.appendChild(diagLine)

  const previewHost = createEl('div')
  scroll.appendChild(previewHost)

  const updateDiags = (diags: readonly Diagnostic[]) => {
    const error = diags.find((d) => d.severity === 'error')
    hasErrors = !!error
    publishBtn.disabled = publishing || hasErrors
    const first = error ?? diags[0]
    if (!first) {
      diagLine.textContent = 'Compiled cleanly · 0 diagnostics'
      diagLine.className = 'genui-muted'
    } else {
      diagLine.textContent = `${diags.length} diagnostic(s): ${first.line}:${first.column} ${first.message}`
      diagLine.className = error ? 'genui-small genui-tone-bad' : 'genui-small genui-tone-warn'
    }
  }

  const mounted = mountSpec(previewHost, playgroundSource, {
    streaming: true,
    onDiagnostics: updateDiags,
    onAction: (action) => handleCardAction(action, 'sandbox'),
  })
  mountedInstances.push(mounted)

  let saveTimer: number | null = null
  editor.addEventListener('input', () => {
    playgroundSource = editor.value
    mounted.update(playgroundSource)
    if (saveTimer !== null) window.clearTimeout(saveTimer)
    saveTimer = window.setTimeout(() => {
      void orca.storage.set(PLAYGROUND_STORAGE_KEY, playgroundSource)
    }, 350)
  })
}

let queueContainer: HTMLElement | null = null

function renderQueueBar(): void {
  if (!queueContainer) return
  queueContainer.textContent = ''
  if (replyQueue.length === 0) {
    queueContainer.style.display = 'none'
    return
  }
  queueContainer.style.display = 'flex'

  const head = createEl('div', 'genui-row-between')
  head.appendChild(createEl('strong', 'genui-small', `${replyQueue.length} queued`))
  const acts = createEl('div', 'genui-row')
  const copyBtn = createEl('button', 'genui-btn genui-btn-sm genui-btn-primary', 'Copy reply')
  copyBtn.type = 'button'
  copyBtn.addEventListener('click', () => {
    const merged = replyQueue.map((q) => `- ${q.text}`).join('\n')
    void copyText(merged)
  })
  const clearBtn = createEl('button', 'genui-btn genui-btn-sm', 'Clear')
  clearBtn.type = 'button'
  clearBtn.addEventListener('click', () => {
    replyQueue.length = 0
    renderQueueBar()
  })
  acts.append(copyBtn, clearBtn)
  head.appendChild(acts)

  const items = createEl('div', 'queue-items')
  replyQueue.forEach((entry, idx) => {
    const row = createEl('div', 'queue-item')
    row.appendChild(createEl('span', undefined, entry.text))
    const rm = createEl('button', 'genui-btn genui-btn-sm', '×')
    rm.type = 'button'
    rm.addEventListener('click', () => {
      replyQueue.splice(idx, 1)
      renderQueueBar()
    })
    row.appendChild(rm)
    items.appendChild(row)
  })

  queueContainer.append(head, items)
}

function renderApp(): void {
  clearMounted()
  app.textContent = ''
  app.appendChild(renderTopbar())

  const scroll = createEl('main', 'main-scroll')
  if (activeTab === 'live') renderLiveTab(scroll)
  else if (activeTab === 'gallery') renderGalleryTab(scroll)
  else renderPlaygroundTab(scroll)
  app.appendChild(scroll)

  queueContainer = createEl('aside', 'queue-bar')
  app.appendChild(queueContainer)
  renderQueueBar()
}

async function boot(): Promise<void> {
  const [galRes, liveRes, statusRes, savedDraft] = await Promise.all([
    orca.plugin.request('gallery.list', undefined).catch(() => ({ examples: [] })),
    orca.plugin.request('live.list', undefined).catch(() => ({ entries: [] })),
    orca.plugin.request('mcp.status', undefined).catch(() => mcpStatus),
    orca.storage.get(PLAYGROUND_STORAGE_KEY).catch(() => undefined),
  ])

  examples = galRes.examples
  liveEntries = liveRes.entries
  selectedLiveId = liveEntries[0]?.id ?? null
  mcpStatus = statusRes
  if (typeof savedDraft === 'string' && savedDraft.trim()) {
    playgroundSource = savedDraft
  }
  if (liveEntries.length > 0) {
    activeTab = 'live'
  }

  orca.plugin.on('live.updated', ({ entries, latestId }) => {
    liveEntries = entries
    if (latestId) selectedLiveId = latestId
    activeTab = 'live'
    renderApp()
  })

  orca.plugin.on('mcp.status', (status) => {
    mcpStatus = status
    renderApp()
  })

  renderApp()
}

void boot()

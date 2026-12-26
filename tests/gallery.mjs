import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import test from 'node:test'
import { COMPONENTS } from '../src/shared/core/catalog.ts'
import { GALLERY_GROUPS } from '../src/shared/logic/gallery-search.ts'
import { openPanel } from './panel-fixture.mjs'

const names = Object.keys(COMPONENTS)
const groupNames = (group) => names.filter((name) => COMPONENTS[name].group === group)
const example = (component, variant = null) => ({
  component,
  variant,
  file: variant ? `${component}-${variant}.ui` : `${component}.ui`,
})

test('All shows every primary in group order and can load every bundled variant', async (t) => {
  const directory = new URL('../gallery/', import.meta.url)
  const files = (await readdir(directory)).filter((file) => file.endsWith('.ui'))
  const sources = new Map(await Promise.all(files.map(async (file) =>
    [file, await readFile(new URL(file, directory), 'utf8')]
  )))
  const examples = files.map((file) => {
    const [component, ...suffix] = file.slice(0, -3).split('-')
    return example(component, suffix.join('-') || null)
  })
  const page = await openPanel(t, {
    'gallery.list': () => ({ examples }),
    'gallery.get': ({ file }) => ({ file, source: sources.get(file) }),
  })
  await page.getByRole('button', { name: 'All', exact: true }).click()
  const visible = await page.locator('.gallery-meta strong').allTextContents()
  assert.equal(visible.length, names.length)
  assert.deepEqual(visible, GALLERY_GROUPS.flatMap(groupNames))
  const previews = page.locator('.gallery-section .genui-root')
  const specs = page.locator('.gallery-section > .genui-stack > pre')
  await previews.nth(names.length - 1).waitFor({ state: 'attached' })
  assert.deepEqual(await specs.allTextContents(), visible.map((name) => sources.get(name + '.ui')))
  await page.getByRole('button', { name: 'Primary' }).click()
  await previews.nth(files.length - 1).waitFor({ state: 'attached' })
  assert.deepEqual((await specs.allTextContents()).sort(), [...sources.values()].sort())
})

test('Primary prefers the unqualified file and falls back to the first variant', async (t) => {
  const examples = [
    example('Chart', 'area'), example('Chart'), example('Chart', 'line'),
    example('Table', 'first'), example('Table', 'second'),
  ]
  const page = await openPanel(t, {
    'gallery.list': () => ({ examples }),
    'gallery.get': ({ file }) => ({ file, source: `Text("${file}")` }),
  })
  await page.getByRole('button', { name: 'Data', exact: true }).click()
  const previews = page.locator('.gallery-section .genui-root')
  await previews.nth(1).waitFor()
  assert.deepEqual((await previews.allTextContents()).sort(), ['Chart.ui', 'Table-first.ui'])
  await page.getByRole('button', { name: 'Primary' }).click()
  await previews.nth(4).waitFor()
  assert.deepEqual((await previews.allTextContents()).sort(), examples.map((item) => item.file).sort())
})

test('switching groups discards late previews from All', async (t) => {
  const page = await openPanel(t, {
    'gallery.list': () => ({ examples: [example('Badge'), example('Slider')] }),
    'gallery.get': () => ({ source: 'Text("new")' }),
  })
  await page.evaluate(() => {
    const pending = Promise.withResolvers()
    const request = orca.plugin.request
    orca.plugin.request = (name, args) =>
      args?.file === 'Badge.ui' ? pending.promise : request(name, args)
    window.finishBadge = () => pending.resolve({ source: 'Text("late")' })
  })
  await page.getByRole('button', { name: 'All', exact: true }).click()
  const abandoned = await page.getByText('Loading example…').first().elementHandle()
  await page.getByRole('button', { name: 'Inputs', exact: true }).click()
  await page.getByText('new', { exact: true }).waitFor()
  await page.evaluate(() => window.finishBadge())
  assert.equal(await abandoned.textContent(), 'Loading example…')
  assert.deepEqual(await page.locator('.gallery-meta strong').allTextContents(), groupNames('Inputs'))
})

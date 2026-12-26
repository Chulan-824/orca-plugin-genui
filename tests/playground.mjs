import assert from 'node:assert/strict'
import test from 'node:test'
import { openPanel } from './panel-fixture.mjs'

test('Playground rejects broken drafts and publishes the corrected spec once', async (t) => {
  const requests = []
  const page = await openPanel(t, {
    'live.add': (input) => {
      requests.push(input.spec)
      const entry = { ...input, id: 'new', createdAt: Date.now() }
      return { entry, entries: [entry] }
    },
  })
  await page.getByRole('button', { name: 'Playground', exact: true }).click()
  const editor = page.locator('textarea.spec-editor-area')
  const send = page.getByRole('button', { name: 'Send to Live' })
  for (const [spec, reason] of [
    ['Card("QA", [Text("draft")', /1:26 .*end of input/],
    ['Card("QA", [\n  MissingWidget("bad")\n])', /2:3 .*MissingWidget.*not a component/],
  ]) {
    await editor.fill(spec)
    assert.match(await page.locator('main').innerText(), reason)
    assert.equal(await send.isDisabled(), true)
    await send.evaluate((button) => button.click())
    assert.equal(await editor.inputValue(), spec)
    assert.deepEqual(requests, [])
  }
  const corrected = 'Text("Published draft")\nunused = 1'
  await editor.fill(corrected)
  assert.equal(await send.isEnabled(), true)
  await send.click()
  await page.getByText('Published draft', { exact: true }).waitFor()
  assert.equal(await page.locator('.nav-tab.is-active').innerText(), 'Live (1)')
  assert.deepEqual(requests, [corrected])
})

test('a worker rejection leaves the editable draft in Playground and allows retry', async (t) => {
  const page = await openPanel(t, {
    'live.add': () => { throw new Error('Rejected test draft') },
  })
  await page.getByRole('button', { name: 'Playground', exact: true }).click()
  const editor = page.locator('textarea.spec-editor-area')
  await editor.fill('Text("Try again")')
  const send = page.getByRole('button', { name: 'Send to Live' })
  await send.click()
  await page.locator('#toast').filter({ hasText: 'Rejected test draft' }).waitFor()
  assert.equal(await editor.inputValue(), 'Text("Try again")')
  assert.equal(await send.isEnabled(), true)
  assert.equal(await page.locator('.nav-tab.is-active').innerText(), 'Playground')
})

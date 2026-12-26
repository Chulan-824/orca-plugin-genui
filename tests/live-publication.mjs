import assert from 'node:assert/strict'
import { Server } from 'node:http'
import { Readable } from 'node:stream'
import test from 'node:test'
import activate, { deactivate } from '../src/worker.ts'

async function setup(t) {
  // Drive the real request listener in memory without binding a port.
  let server
  t.mock.method(Server.prototype, 'listen', function (_port, _host, ready) {
    server = this
    ready()
    return this
  })
  const handlers = new Map()
  const writes = []
  const events = []
  const prior = { id: 'prior', title: 'Saved', spec: 'Text("saved")' }
  await activate({
    settings: { get: async () => undefined },
    storage: {
      get: async () => writes.at(-1) ?? [prior],
      set: async (_key, value) => writes.push(value),
    },
    panels: {
      handle: (name, fn) => handlers.set(name, fn),
      post: (name, data) => { if (name === 'live.updated') events.push(data) },
    },
    commands: { register() {} },
    host: { call: async () => ({}) },
    log() {},
  })
  t.after(deactivate)

  function render(spec) {
    const body = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'render_ui', arguments: { spec, answer: 'Test' } } }
    const req = Object.assign(Readable.from([JSON.stringify(body)]), { url: '/mcp', method: 'POST' })
    return new Promise(resolve => {
      server.emit('request', req, { writeHead() {}, end: json => resolve(JSON.parse(json).result) })
    })
  }
  const publish = spec => handlers.get('live.add')({ title: 'Test', spec })
  return { publish, render, writes, events, prior }
}

const invalid = [
  ['compilation', 'Card("QA", [', /1:13 error: expected an expression/],
  ['evaluation', 'Card("QA", [\n  UnknownWidget("x")\n])', /2:3 error: `UnknownWidget` is not a component/],
]

for (const [stage, spec, message] of invalid) {
  test(`live.add rejects ${stage} errors without saving or broadcasting`, async t => {
    const { publish, writes, events } = await setup(t)
    await assert.rejects(publish(spec), { code: 'invalid_params', message })
    assert.deepEqual(writes, [])
    assert.deepEqual(events, [])
  })

  test(`render_ui retains its ${stage} diagnostics and leaves history untouched`, async t => {
    const { render, writes, events } = await setup(t)
    const result = await render(spec)
    assert.equal(result.isError, true)
    assert.ok(result.content[0].text.startsWith(`Spec ${stage} failed.`))
    assert.match(result.content[0].text, message)
    assert.deepEqual(writes, [])
    assert.deepEqual(events, [])
  })
}

test('live.add accepts a corrected draft with only a warning and keeps prior cards', async t => {
  const { publish, prior, writes, events } = await setup(t)
  await assert.rejects(publish(' '), { code: 'invalid_params', message: /Nothing to render/ })
  const spec = 'Text("corrected")\nunused = 1'
  const { entry } = await publish(spec)
  assert.equal(entry.spec, spec)
  assert.deepEqual(writes, [[entry, prior]])
  assert.deepEqual(events, [{ entries: [entry, prior], latestId: entry.id }])
})

test('render_ui saves a valid card once', async t => {
  const { render, prior, writes, events } = await setup(t)
  const result = await render('Text("ok")')
  assert.match(result.content[0].text, /Rendered live interactive UI/)
  const entry = writes[0][0]
  assert.equal(entry.spec, 'Text("ok")')
  assert.deepEqual(writes, [[entry, prior]])
  assert.deepEqual(events, [{ entries: [entry, prior], latestId: entry.id }])
})

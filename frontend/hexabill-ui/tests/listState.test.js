import test from 'node:test'
import assert from 'node:assert/strict'
import { listViewState, showStaleError } from '../src/utils/listState.js'
import { createRowActionGuard } from '../src/utils/rowAction.js'

test('a failed first load is an error, never "empty"', () => {
  assert.equal(listViewState({ error: new Error('x'), hasLoaded: false, count: 0 }), 'error')
  assert.equal(listViewState({ error: 'timeout', hasLoaded: true, count: 0 }), 'error')
})

test('refresh keeps rows; a failed refresh keeps rows and shows the error above them', () => {
  assert.equal(listViewState({ loading: true, hasLoaded: true, count: 3 }), 'refreshing')
  assert.equal(listViewState({ error: 'x', hasLoaded: true, count: 3 }), 'rows')
  assert.equal(showStaleError({ error: 'x', hasLoaded: true, count: 3 }), true)
  assert.equal(showStaleError({ error: null, hasLoaded: true, count: 3 }), false)
})

test('first load shows skeleton; a successful empty result shows empty', () => {
  assert.equal(listViewState({ loading: true }), 'initial')
  assert.equal(listViewState({}), 'initial')
  assert.equal(listViewState({ hasLoaded: true, count: 0 }), 'empty')
  assert.equal(listViewState({ loading: true, hasLoaded: true, count: 0 }), 'initial')
  assert.equal(listViewState({ hasLoaded: true, count: 2 }), 'rows')
})

test('row action guard ignores a second tap while the first is in flight, and releases after failure', async () => {
  const guard = createRowActionGuard()
  let calls = 0
  let release
  const slow = () => new Promise((resolve) => { calls++; release = resolve })
  const first = guard.run('clear-7', slow)
  const second = await guard.run('clear-7', slow)
  assert.equal(second, undefined)
  assert.equal(calls, 1)
  assert.equal(guard.isBusy('clear-7'), true)
  assert.equal(guard.isBusy('clear-8'), false)
  release('ok')
  assert.equal(await first, 'ok')
  assert.equal(guard.isBusy('clear-7'), false)

  await assert.rejects(guard.run('del-1', async () => { throw new Error('500') }))
  assert.equal(guard.isBusy('del-1'), false)
  assert.equal(await guard.run('del-1', async () => 'retried'), 'retried')
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setSnapshot, clearSnapshot } from '../lib/snapshot.js'

test('registered tools refuse unverifiable targets and send only verified tokens to a benign fake driver',
  { skip: process.platform === 'win32' }, async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-guard-fixture-'))
    const previous = process.env.CUA_DRIVER_BIN
    try {
      const driver = join(dir, 'driver')
      const log = join(dir, 'calls')
      await writeFile(driver, '#!/bin/sh\nprintf "%s\\t%s\\n" "$2" "$3" >> "' + log + '"\nprintf \'{"effect":"delivered"}\\n\'\n', { mode: 0o700 })
      process.env.CUA_DRIVER_BIN = driver
      const { apply } = await import('../index.js')
      const tools = new Map()
      let answer = 'denied', replaceOnApproval = false, approvals = 0
      apply({
        tools: { register(tool) { tools.set(tool.name, tool) } },
        approval: { async request() {
          approvals++
          if (replaceOnApproval) fresh()
          return answer
        } },
      }, { ttlMs: 30000, cursorTheme: '' })
      const fresh = (age = 0) => setSnapshot({
        at: Date.now() - age, pid: 12, windowId: 34, appName: 'Fixture',
        entries: new Map([
          [1, { role: 'AXButton', label: 'Show details', token: 'safe-click-fixture' }],
          [2, { role: 'AXButton', label: 'Delete demo item', token: 'danger-fixture' }],
          [3, { role: 'AXTextField', subrole: 'AXSecureTextField', label: 'Fixture', token: 'secure-fixture' }],
          [4, { role: 'AXTextField', label: 'Search', token: 'safe-text-fixture' }],
          [5, { role: 'AXButton', label: 'Show details', x: 10, y: 20 }],
          [6, { role: 'Edit', label: 'Fixture', isPassword: true, token: 'secure-uia-fixture' }],
          [7, { role: 'Unknown', label: 'Fixture', token: 'unknown-fixture' }],
        ]),
      })
      const execute = (name, args) => tools.get(name).execute(args, { agent: { id: 'fixture' } })
      fresh()
      for (const name of ['computer_click', 'computer_double_click', 'computer_right_click']) {
        assert.equal((await execute(name, { x: 10, y: 20 })).ok, false)
        assert.equal((await execute(name, { element: 5 })).ok, false)
      }
      for (const args of [{ text: 'example' }, ...[3, 6, 7].map(element => ({ text: 'example', element }))]) {
        assert.equal((await execute('computer_type', args)).ok, false)
      }
      assert.equal((await execute('computer_key', { key: 'a' })).ok, false)
      assert.equal((await execute('computer_drag', { from_x: 10, from_y: 20, to_x: 15, to_y: 25 })).ok, false)
      assert.equal((await execute('computer_click', { element: 2 })).ok, false)
      assert.equal(approvals, 1)
      answer = 'allowed-once'
      replaceOnApproval = true
      assert.equal((await execute('computer_click', { element: 2 })).ok, false)
      replaceOnApproval = false
      fresh(30001)
      assert.equal((await execute('computer_click', { element: 1 })).ok, false)
      fresh()
      assert.equal((await execute('computer_click', { element: 1 })).ok, true)
      assert.equal((await execute('computer_click', { element: 2 })).ok, true)
      assert.equal((await execute('computer_type', { element: 4, text: 'example' })).ok, true)
      assert.equal(approvals, 3)
      const delivered = (await readFile(log, 'utf8')).trim().split('\n').filter(line => !line.startsWith('start_session')).map(line => {
        const [tool, payload] = line.split('\t')
        return [tool, JSON.parse(payload)]
      })
      assert.deepEqual(delivered.map(([tool, args]) => [tool, args.element_token]), [
        ['click', 'safe-click-fixture'], ['click', 'danger-fixture'], ['type_text', 'safe-text-fixture'],
      ])
      for (const [, args] of delivered) {
        assert.equal(args.x, undefined)
        assert.equal(args.y, undefined)
      }
      assert.equal(delivered[2][1].delivery_mode, 'background')
    } finally {
      clearSnapshot()
      if (previous === undefined) delete process.env.CUA_DRIVER_BIN
      else process.env.CUA_DRIVER_BIN = previous
      await rm(dir, { recursive: true, force: true })
    }
  })

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('registers all 12 tools with the installed DSH tool package without desktop access', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-no-driver-'))
  const oldDriver = process.env.CUA_DRIVER_BIN
  process.env.CUA_DRIVER_BIN = join(dir, 'no-such-cua-driver')
  try {
    const { apply } = await import('../index.js')
    const tools = new Map()
    apply({
      tools: {
        register(tool) {
          assert.equal(tools.has(tool.name), false)
          assert.equal(typeof tool.execute, 'function')
          tools.set(tool.name, tool)
        },
      },
      approval: {},
    }, { ttlMs: 30000, cursorTheme: '' })
    assert.deepEqual([...tools.keys()].sort(), [
      'app_launch', 'app_list', 'computer_click', 'computer_double_click', 'computer_drag',
      'computer_key', 'computer_right_click', 'computer_scroll', 'computer_type',
      'computer_wait', 'screen_observe', 'screen_zoom',
    ])
  } finally {
    if (oldDriver === undefined) delete process.env.CUA_DRIVER_BIN
    else process.env.CUA_DRIVER_BIN = oldDriver
    await rm(dir, { recursive: true, force: true })
  }
})

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { calculatorReadback, selectObservationWindow } from '../lib/observe.js'

const win = { app_name: '计算器', title: '计算器', pid: 13, window_id: 42 }
const apps = [{ running: true, bundle_id: 'com.apple.calculator', pid: 13 }]
const good = { pid: 13, window_id: 42, window_title: '计算器',
  tree_markdown: '    - AXStaticText = "7 × 8" (上个表达式)\n    - AXStaticText = "56" (编辑字段)' }
test('read back the native Calculator display without promoting other tree text', () => {
  assert.equal(calculatorReadback(good, win, apps), '56')
  for (const state of [
    { ...good, window_id: 88 },
    { ...good, tree_markdown: good.tree_markdown + '\n    - AXStaticText = "42" (编辑字段)' },
    { ...good, tree_markdown: '    - AXSecureTextField = "999" (编辑字段)' },
    { ...good, tree_markdown: '    - AXStaticText = "secret-123" (编辑字段)' },
  ]) assert.equal(calculatorReadback(state, win, apps), null)
  assert.equal(calculatorReadback(good, win, [{...apps[0], bundle_id:'org.example.clone'}]), null)
  assert.equal(calculatorReadback(good, {...win, title:'Window'}, apps), null)
})

test('selects the real Calculator window, not a matching chat title or auxiliary popup', () => {
  const chat = { app_name: 'DeepSeek Harness', title: '计算器验收 — DeepSeek Harness', pid: 50, window_id: 101 }
  const aux = { ...win, title: 'Window', window_id: 41 }
  for (const key of ['计算器','13','42']) assert.equal(selectObservationWindow([chat, aux, win], key), win)
  assert.equal(selectObservationWindow([chat, aux], '计算器'), null)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const readJson = async (relativePath) =>
  JSON.parse(await readFile(new URL(relativePath, import.meta.url), 'utf8'))

const manifest = await readJson('../package.json')
const lockfile = await readJson('../package-lock.json')

const HOST_PACKAGES = [
  '@deepseek-ai/dsh-tools',
  '@deepseek-ai/schemastery',
]

test('host-owned DSH packages are peers, not runtime dependencies', () => {
  for (const packageName of HOST_PACKAGES) {
    assert.equal(
      manifest.dependencies?.[packageName],
      undefined,
      `${packageName} must not be bundled as a runtime dependency`,
    )
    assert.equal(
      manifest.peerDependencies?.[packageName],
      packageName.endsWith('dsh-tools') ? '0.2.2-rc.5 || 0.2.3-alpha.2 || 0.2.3-alpha.3' : '>=3.18.2 <4 || 3.20.0-alpha.2',
      `${packageName} must declare the tested host compatibility range`,
    )
    assert.ok(
      manifest.devDependencies?.[packageName],
      `${packageName} must remain available for local tests`,
    )
  }
})

test('package-lock records the same host-first dependency contract', () => {
  const root = lockfile.packages['']
  assert.equal(root.dependencies, undefined)
  assert.deepEqual(root.peerDependencies, manifest.peerDependencies)
  assert.deepEqual(root.devDependencies, manifest.devDependencies)
})

test('store metadata and the host preflight use the same audited version allowlist', () => {
  assert.equal(manifest.engines.dsh, manifest.peerDependencies['@deepseek-ai/dsh-tools'])
  assert.equal(manifest.engines.dsh, manifest.dsh.compatibility.dsh)
  assert.equal(manifest.engines.node, manifest.dsh.compatibility.node)
  assert.deepEqual(lockfile.packages[''].engines, manifest.engines)
  assert.equal(lockfile.packages[''].version, manifest.version)
  assert.equal(lockfile.version, manifest.version)
})

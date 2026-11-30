import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const root = join(import.meta.dirname, '../../../..')
const require = createRequire(import.meta.url)
const source = require(join(root, 'release-source.json'))
const builder = require(join(root, 'config/electron-builder.config.cjs'))
const devUpdate = readFileSync(join(root, 'config/dev-app-update.yml'), 'utf8')

assert.equal(source.repository, 'sunxuele/orca')
assert.equal(source.channels.stable, 'sunxuele/orca')
assert.equal(source.updaterCacheDirName, 'orca-fork-updater')
assert.equal(source.changelogEnabled, false)
assert.equal(builder.appId, 'com.stablyai.orca')
assert.equal(builder.productName, 'Orca')
assert.deepEqual(builder.publish, {
  provider: 'github',
  owner: 'sunxuele',
  repo: 'orca',
  releaseType: 'draft'
})
assert.equal(builder.win.signtoolOptions.publisherName, source.windowsPublisherName)
assert.equal('sign' in builder.win.signtoolOptions, false)
assert.equal('verifyUpdateCodeSignature' in builder.win, false)
assert.equal('forceCodeSigning' in builder.win, false)
assert.match(devUpdate, /^owner: sunxuele$/m)
assert.match(devUpdate, /^repo: orca$/m)
assert.match(devUpdate, /^updaterCacheDirName: orca-fork-updater$/m)
console.log('fork release config verified')

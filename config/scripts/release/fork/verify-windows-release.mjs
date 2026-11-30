import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { parse } from 'yaml'

const require = createRequire(import.meta.url)
const releaseSource = require('../../../../release-source.json')

const args = process.argv.slice(2)
const valueOf = (name) => {
  const index = args.indexOf(`--${name}`)
  return index === -1 ? undefined : args[index + 1]
}
const dist = resolve(valueOf('dist') ?? 'dist')
const expectedVersion = valueOf('version')
const requireAppUpdate = args.includes('--require-app-update')
const appUpdatePath = join(dist, 'win-unpacked', 'resources', 'app-update.yml')
const manifestPath = join(dist, 'latest.yml')

assert.ok(expectedVersion, '--version is required')
assert.ok(existsSync(manifestPath), `missing ${manifestPath}`)
const manifest = parse(readFileSync(manifestPath, 'utf8'))
assert.equal(
  manifest.version,
  expectedVersion,
  'latest.yml version must match the requested version'
)
assert.ok(Array.isArray(manifest.files) && manifest.files.length > 0, 'latest.yml has no files')
const installer = manifest.files.find((file) => /\.exe$/i.test(String(file.url ?? file.path)))
assert.ok(installer, 'latest.yml has no installer .exe')
const installerName = String(installer.url ?? installer.path)
const installerPath = join(dist, decodeURIComponent(installerName))
assert.ok(existsSync(installerPath), `missing ${installerPath}`)
const bytes = readFileSync(installerPath)
assert.equal(bytes.length, installer.size, 'installer size does not match latest.yml')
assert.equal(
  createHash('sha512').update(bytes).digest('base64'),
  installer.sha512,
  'installer sha512 does not match latest.yml'
)
assert.equal(manifest.path, installerName, 'latest.yml path must name the installer')
const blockmapPath = `${installerPath}.blockmap`
assert.ok(existsSync(blockmapPath), `missing ${blockmapPath}`)
const blockmap = JSON.parse(gunzipSync(readFileSync(blockmapPath)).toString('utf8'))
const [entry] = blockmap.files ?? []
assert.ok(
  blockmap.version === '2' &&
    blockmap.files.length === 1 &&
    entry.name === 'file' &&
    entry.offset === 0 &&
    Array.isArray(entry.sizes) &&
    Array.isArray(entry.checksums) &&
    entry.sizes.length === entry.checksums.length &&
    entry.sizes.every((size) => Number.isSafeInteger(size) && size > 0) &&
    entry.sizes.reduce((total, size) => total + size, 0) === bytes.length,
  'blockmap does not cover the installer'
)

if (requireAppUpdate) {
  assert.ok(existsSync(appUpdatePath), `missing ${appUpdatePath}`)
  const appUpdate = parse(readFileSync(appUpdatePath, 'utf8'))
  assert.equal(appUpdate.provider, 'github')
  assert.equal(appUpdate.owner, releaseSource.owner)
  assert.equal(appUpdate.repo, releaseSource.repo)
  assert.equal(appUpdate.updaterCacheDirName, releaseSource.updaterCacheDirName)
  const publisherNames = Array.isArray(appUpdate.publisherName)
    ? appUpdate.publisherName
    : [appUpdate.publisherName]
  assert.ok(publisherNames.includes(releaseSource.windowsPublisherName))
  assert.ok(
    !JSON.stringify(appUpdate).includes('stablyai'),
    'app-update.yml still targets upstream'
  )
}

console.log(
  `verified ${installerName} (${bytes.length} bytes), ${blockmapPath.split(/[\\/]/).pop()}, latest.yml ${manifest.version}`
)

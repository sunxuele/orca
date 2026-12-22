import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '../../../..')
const STABLE_VERSION = /^\d+\.\d+\.\d+$/
// 受限 fork 只允许 Ad-hoc：清掉可能出现的正式签名、公证或上游渠道环境。
const ISOLATED_ENV_NAMES = [
  'ORCA_MAC_RELEASE',
  'ORCA_MAC_HOURLY',
  'ORCA_MAC_ADHOC',
  'ORCA_MAC_PUBLISH',
  'ORCA_ORCAD_TEMPLATE_SKIP_MACOS',
  'ORCA_COMPUTER_MACOS_SIGN_IDENTITY',
  'CSC_LINK',
  'CSC_KEY_PASSWORD',
  'CSC_NAME',
  'CSC_KEYCHAIN',
  'APPLE_ID',
  'APPLE_APP_SPECIFIC_PASSWORD',
  'APPLE_TEAM_ID',
  'APPLE_API_KEY',
  'APPLE_API_KEY_ID',
  'APPLE_API_ISSUER',
  'APPLE_KEYCHAIN',
  'APPLE_KEYCHAIN_PROFILE'
]

function parseVersionArg(args) {
  if (args.length !== 2 || args[0] !== '--version') {
    throw new Error('Usage: package-macos.mjs --version <x.y.z>')
  }
  const version = args[1]
  if (!STABLE_VERSION.test(version)) {
    throw new Error(`Version must be a stable semver without a prerelease: ${version}`)
  }
  return version
}

function runNode(args) {
  const result = spawnSync(process.execPath, args, {
    cwd: ROOT,
    stdio: 'inherit',
    env: process.env
  })
  if (result.error) {
    throw result.error
  }
  if (result.status !== 0) {
    throw new Error(`node ${args.join(' ')} exited ${result.status ?? result.signal}`)
  }
}

async function main(args = process.argv.slice(2)) {
  const version = parseVersionArg(args)
  if (process.platform !== 'darwin') {
    throw new Error('macOS release packaging requires macOS')
  }

  for (const name of ISOLATED_ENV_NAMES) {
    delete process.env[name]
  }
  Object.assign(process.env, {
    ORCA_FORK_MAC_ADHOC: '1',
    CSC_IDENTITY_AUTO_DISCOVERY: 'false',
    ORCA_REQUIRE_ORCAD_TEMPLATE: '1',
    ORCA_LOCAL_BUILD_VERSION: version,
    VERSION: version,
    ORCA_REUSE_PREPARED_NATIVE_RUNTIME: '1'
  })

  // 与上游 macOS release 打包顺序一致：先缓存双架构 pinned Node，再准备宿主 Electron 原生运行时。
  runNode([
    '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON',
    'config/scripts/orcad-distribution/prebuilds/pinned-node-downloads.mjs',
    'darwin-arm64',
    'darwin-x64'
  ])
  runNode([
    'config/scripts/native-build/node-addons/ensure-native-runtime.mjs',
    '--runtime=electron'
  ])

  const require = createRequire(import.meta.url)
  const { build, Platform, Arch } = require('electron-builder')
  const config = require('../../../electron-builder.config.cjs')
  const artifacts = await build({
    config,
    targets: new Map([
      [
        Platform.MAC,
        new Map([
          [Arch.x64, ['dmg']],
          [Arch.arm64, ['dmg']]
        ])
      ]
    ]),
    publish: 'never'
  })
  console.log(`[fork-macos] Ad-hoc signed DMGs packaged for ${version}`)
  return artifacts
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  main().catch((error) => {
    console.error(error)
    // electron-builder 的临时目录退出钩子会在 beforeExit 时 process.exit(0)，覆盖 exitCode。
    process.exit(1)
  })
}

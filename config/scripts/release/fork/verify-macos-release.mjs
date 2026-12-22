import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  closeSync,
  existsSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readSync,
  rmSync,
  statSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const HDUTIL = '/usr/bin/hdiutil'
const CODESIGN = '/usr/bin/codesign'
const LIPO = '/usr/bin/lipo'
const PLUTIL = '/usr/bin/plutil'

// 发布只包含这两个单架构 DMG，名称与 builder 的 dmg.artifactName 及 workflow 上传清单一致。
const PACKAGES = [
  { name: 'orca-macos-arm64.dmg', arch: 'arm64', lipoArch: 'arm64' },
  { name: 'orca-macos-x64.dmg', arch: 'x64', lipoArch: 'x86_64' }
]

const args = process.argv.slice(2)
const valueOf = (name) => {
  const index = args.indexOf(`--${name}`)
  return index === -1 ? undefined : args[index + 1]
}
const dist = resolve(valueOf('dist') ?? 'dist')
const expectedVersion = valueOf('version')

assert.ok(expectedVersion, '--version is required')

function run(command, commandArgs, { combined = false } = {}) {
  const result = spawnSync(command, commandArgs, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024
  })
  if (result.error) {
    throw new Error(`${command} ${commandArgs.join(' ')} failed: ${result.error.message}`)
  }
  if (result.status !== 0) {
    const output = `${result.stderr ?? ''}${result.stdout ?? ''}`.trim()
    throw new Error(
      `${command} ${commandArgs.join(' ')} exited ${result.status ?? result.signal}: ${output}`
    )
  }
  return combined ? `${result.stdout ?? ''}${result.stderr ?? ''}` : (result.stdout ?? '')
}

function sha256File(path) {
  const hash = createHash('sha256')
  const fd = openSync(path, 'r')
  const buffer = Buffer.allocUnsafe(1024 * 1024)
  try {
    for (;;) {
      const bytesRead = readSync(fd, buffer, 0, buffer.length, null)
      if (bytesRead === 0) {
        break
      }
      hash.update(buffer.subarray(0, bytesRead))
    }
  } finally {
    closeSync(fd)
  }
  return hash.digest('hex')
}

function lipoArchs(path) {
  return run(LIPO, ['-archs', path]).trim().split(/\s+/).filter(Boolean).sort()
}

// 外层 deep 校验覆盖密封资源与嵌套代码；Ad-hoc 签名没有开发者证书链，类型以 Signature=adhoc 判定。
function verifyAdhocSignature(target, { deep = false } = {}) {
  const verifyArgs = ['--verify', '--strict']
  if (deep) {
    verifyArgs.push('--deep')
  }
  verifyArgs.push('--verbose=2', target)
  run(CODESIGN, verifyArgs, { combined: true })
  const details = run(CODESIGN, ['--display', '--verbose=4', target], { combined: true })
  assert.match(details, /^Signature=adhoc$/m, `${target} is not Ad-hoc signed:\n${details.trim()}`)
}

function templateTargetChecks(targetArch) {
  return [
    'node_modules/node-pty/build/Release/pty.node',
    'node_modules/node-pty/build/Release/spawn-helper',
    'node_modules/node-pty/build/Release/journal-file-lock',
    'node_modules/@parcel/watcher/watcher.node',
    'bin/orca-provider-exec'
  ].map((path) => ({
    path: join('Contents/Resources/orcad-template/targets', targetArch, path),
    expectedArch: targetArch === 'darwin-arm64' ? 'arm64' : 'x86_64',
    exact: true
  }))
}

function nativeChecks({ arch, lipoArch }) {
  return [
    // Electron 主程序与打包期按目标架构构建或裁剪的组件只应包含目标架构。
    { path: join('Contents/MacOS/Orca'), expectedArch: lipoArch, exact: true },
    { path: join('Contents/MacOS/orca-provider-exec'), expectedArch: lipoArch, exact: true },
    {
      path: join('Contents/Resources/Orca Computer Use.app/Contents/MacOS/orca-computer-use-macos'),
      expectedArch: lipoArch,
      exact: true
    },
    {
      path: join('Contents/Helpers/Orca Agents.app/Contents/MacOS/Orca Agents'),
      expectedArch: lipoArch,
      exact: true
    },
    {
      path: join(
        'Contents/Helpers/Orca Agents.app/Contents/Resources/daemon/bin/orca-terminal-host'
      ),
      expectedArch: lipoArch,
      exact: true
    },
    {
      path: join(
        'Contents/Helpers/Orca Agents.app/Contents/Resources/daemon/node_modules/node-pty/build/Release/pty.node'
      ),
      expectedArch: lipoArch,
      exact: true
    },
    {
      path: join(
        'Contents/Helpers/Orca Agents.app/Contents/Resources/daemon/node_modules/node-pty/build/Release/spawn-helper'
      ),
      expectedArch: lipoArch,
      exact: true
    },
    {
      path: join('Contents/Resources/bin/orca-terminal-host'),
      expectedArch: lipoArch,
      exact: true
    },
    { path: join('Contents/Resources/bin/journal-file-lock'), expectedArch: lipoArch, exact: true },
    {
      path: join('Contents/Resources/node_modules/node-pty/build/Release/pty.node'),
      expectedArch: lipoArch,
      exact: true
    },
    {
      path: join('Contents/Resources/node_modules/node-pty/build/Release/spawn-helper'),
      expectedArch: lipoArch,
      exact: true
    },
    {
      path: join('Contents/Resources/orca_shipit_scheduling.node'),
      expectedArch: lipoArch,
      exact: true
    },
    {
      path: join('Contents/Resources/orca_menu_dead_key.node'),
      expectedArch: lipoArch,
      exact: true
    },
    {
      path: join('Contents/Resources/orca_history_swipe.node'),
      expectedArch: lipoArch,
      exact: true
    },
    {
      path: join(`Contents/Resources/agent-browser-darwin-${arch}`),
      expectedArch: lipoArch,
      exact: true
    },
    // release 构建的 Swift helper 是 universal，只需确认包含目标架构切片。
    {
      path: join('Contents/MacOS/orca-notification-status'),
      expectedArch: lipoArch,
      exact: false
    },
    { path: join('Contents/MacOS/orca-keyboard-layout'), expectedArch: lipoArch, exact: false },
    { path: join('Contents/MacOS/orca-process-footprint'), expectedArch: lipoArch, exact: false },
    { path: join('Contents/MacOS/orca-socket-owner'), expectedArch: lipoArch, exact: false },
    {
      path: join('Contents/Resources/Orca Menu Bar.app/Contents/MacOS/orca-menu-bar'),
      expectedArch: lipoArch,
      exact: false
    },
    // 完整模板和 ripgrep 同时携带两个 darwin 槽位，各槽位必须是其声明的架构。
    {
      path: join('Contents/Resources/ripgrep/darwin-arm64/rg'),
      expectedArch: 'arm64',
      exact: true
    },
    { path: join('Contents/Resources/ripgrep/darwin-x64/rg'), expectedArch: 'x86_64', exact: true },
    ...templateTargetChecks('darwin-arm64'),
    ...templateTargetChecks('darwin-x64')
  ]
}

function optionalNativeChecks({ lipoArch }) {
  // orca-sidecar 构建失败会回落 Node watcher，不能强制要求存在；存在时必须与目标架构一致且已签名。
  return [
    { path: join('Contents/Resources/bin/orca-sidecar'), expectedArch: lipoArch, exact: true }
  ]
}

function verifyNativeComponent(appPath, pkg, check) {
  const fullPath = join(appPath, check.path)
  assert.ok(existsSync(fullPath), `missing ${check.path} in ${pkg.name}`)
  const actualArchs = lipoArchs(fullPath)
  if (check.exact) {
    assert.deepEqual(
      actualArchs,
      [check.expectedArch],
      `${check.path} must be ${check.expectedArch}-only, got ${actualArchs.join(', ')}`
    )
  } else {
    assert.ok(
      actualArchs.includes(check.expectedArch),
      `${check.path} lacks ${check.expectedArch}, got ${actualArchs.join(', ')}`
    )
  }
  verifyAdhocSignature(fullPath)
}

function verifyApp(mountPoint, pkg) {
  const appPath = join(mountPoint, 'Orca.app')
  assert.ok(existsSync(appPath), `missing Orca.app in ${pkg.name}`)
  const infoPlistPath = join(appPath, 'Contents', 'Info.plist')
  const info = JSON.parse(run(PLUTIL, ['-convert', 'json', '-o', '-', infoPlistPath]))
  assert.equal(
    info.CFBundleShortVersionString,
    expectedVersion,
    `${pkg.name} app version must match ${expectedVersion}`
  )
  assert.equal(info.CFBundleIdentifier, 'com.stablyai.orca', `${pkg.name} bundle identifier`)
  assert.equal(info.CFBundleExecutable, 'Orca', `${pkg.name} executable name`)

  verifyAdhocSignature(appPath, { deep: true })
  for (const nestedApp of [
    join(appPath, 'Contents', 'Resources', 'Orca Computer Use.app'),
    join(appPath, 'Contents', 'Resources', 'Orca Menu Bar.app'),
    join(appPath, 'Contents', 'Helpers', 'Orca Agents.app')
  ]) {
    assert.ok(existsSync(nestedApp), `missing ${nestedApp} in ${pkg.name}`)
    verifyAdhocSignature(nestedApp)
  }
  for (const check of nativeChecks(pkg)) {
    verifyNativeComponent(appPath, pkg, check)
  }
  for (const check of optionalNativeChecks(pkg)) {
    if (existsSync(join(appPath, check.path))) {
      verifyNativeComponent(appPath, pkg, check)
    }
  }
}

function detachDmg(mountPoint) {
  const detached = spawnSync(HDUTIL, ['detach', mountPoint], { encoding: 'utf8' })
  if (detached.status === 0) {
    return
  }
  const forced = spawnSync(HDUTIL, ['detach', mountPoint, '-force'], { encoding: 'utf8' })
  if (forced.status === 0) {
    return
  }
  const output =
    `${detached.stderr ?? ''}${detached.stdout ?? ''}${forced.stderr ?? ''}${forced.stdout ?? ''}`.trim()
  throw new Error(`hdiutil detach ${mountPoint} failed: ${output}`)
}

function verifyPackage(pkg) {
  run(HDUTIL, ['verify', pkg.dmgPath], { combined: true })
  const mountPoint = mkdtempSync(join(tmpdir(), 'orca-dmg-verify-'))
  let attached = false
  try {
    // 只读静默挂载并固定挂载点，不打开 Finder，也不启动或显示 app。
    run(
      HDUTIL,
      ['attach', '-readonly', '-nobrowse', '-noautoopen', '-mountpoint', mountPoint, pkg.dmgPath],
      { combined: true }
    )
    attached = true
    verifyApp(mountPoint, pkg)
  } finally {
    if (attached) {
      detachDmg(mountPoint)
      rmSync(mountPoint, { recursive: true, force: true })
    } else {
      // attach 中途失败可能已经挂载；尽力卸载，且只在挂载点为空的未挂载目录时删除。
      spawnSync(HDUTIL, ['detach', mountPoint, '-force'], { encoding: 'utf8' })
      if (existsSync(mountPoint) && readdirSync(mountPoint).length === 0) {
        rmSync(mountPoint, { recursive: true, force: true })
      }
    }
  }
  console.log(
    `verified ${pkg.name} (${pkg.arch}, version ${expectedVersion}, Ad-hoc signed, ${pkg.size} bytes)`
  )
}

const packages = PACKAGES.map((spec) => {
  const dmgPath = join(dist, spec.name)
  assert.ok(existsSync(dmgPath), `missing ${dmgPath}`)
  const size = statSync(dmgPath).size
  assert.ok(size > 0, `${dmgPath} is empty`)
  const sha256 = sha256File(dmgPath)
  console.log(`${spec.name} size=${size} sha256=${sha256}`)
  return { ...spec, dmgPath, size, sha256 }
})

for (const pkg of packages) {
  verifyPackage(pkg)
}

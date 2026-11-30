import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  ORCAD_MOBILE_WEB_MANIFEST,
  ORCAD_NODE_RUNTIME_MARKER_FILENAME,
  ORCAD_SERVER_TARGET_FILENAME,
  ORCAD_TEMPLATE_MANIFEST_FILENAME,
  ORCAD_TEMPLATE_TARGETS_DIR,
  orcadTemplateCommonFilenames,
  orcadTemplateTargetFilenames
} from '../../../../src/shared/remote-runtime/orcad-distribution/orcad-artifacts.ts'
import {
  ORCAD_TEMPLATE_NON_DARWIN_TARGETS,
  ORCAD_TEMPLATE_TARGETS,
  pinnedNodeRuntimeAsset
} from '../../../../src/shared/node-runtime/node-runtime-pin.ts'
import verifyModule from './verify-packaged-orcad-template.cjs'

const { expectedOrcadTemplateTargets, verifyPackagedOrcadTemplate } = verifyModule
const scratch = join(tmpdir(), `orca-template-profile-${process.pid}`)

afterAll(() => {
  delete process.env.ORCA_ORCAD_TEMPLATE_SKIP_MACOS
  rmSync(scratch, { recursive: true, force: true })
})

describe('orcad template profiles', () => {
  it('requires the full inventory unless skip_macos is explicitly 1', () => {
    expect(expectedOrcadTemplateTargets({})).toEqual(ORCAD_TEMPLATE_TARGETS)
    expect(expectedOrcadTemplateTargets({ ORCA_ORCAD_TEMPLATE_SKIP_MACOS: '' })).toEqual(
      ORCAD_TEMPLATE_TARGETS
    )
    expect(expectedOrcadTemplateTargets({ ORCA_ORCAD_TEMPLATE_SKIP_MACOS: '1' })).toEqual(
      ORCAD_TEMPLATE_NON_DARWIN_TARGETS
    )
    expect([...ORCAD_TEMPLATE_TARGETS].filter((target) => !target.startsWith('darwin-'))).toEqual([
      ...ORCAD_TEMPLATE_NON_DARWIN_TARGETS
    ])
    expect(() => expectedOrcadTemplateTargets({ ORCA_ORCAD_TEMPLATE_SKIP_MACOS: 'true' })).toThrow(
      /must be 1 or unset/
    )
  })

  it('verifies exactly the no-macOS inventory and still rejects darwin or tampered payloads', () => {
    const resources = join(scratch, 'resources')
    const templateDir = join(resources, 'orcad-template')
    const templatePath = (filename) => join(templateDir, ...filename.split('/'))
    const write = (path, content) => {
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, content)
    }
    const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')

    write(
      templatePath(ORCAD_MOBILE_WEB_MANIFEST),
      `${JSON.stringify({ assets: [{ path: 'app.js' }] })}\n`
    )
    write(templatePath('out/mobile-web/app.js'), 'console.log("page")\n')
    const commonFilenames = orcadTemplateCommonFilenames(['out/mobile-web/app.js'])
    for (const filename of commonFilenames) {
      if (filename !== ORCAD_MOBILE_WEB_MANIFEST && filename !== 'out/mobile-web/app.js') {
        write(templatePath(filename), `common:${filename}\n`)
      }
    }
    const targets = {}
    for (const target of ORCAD_TEMPLATE_NON_DARWIN_TARGETS) {
      const files = {}
      for (const filename of orcadTemplateTargetFilenames(target)) {
        const path = join(templateDir, ORCAD_TEMPLATE_TARGETS_DIR, target, ...filename.split('/'))
        if (filename === ORCAD_SERVER_TARGET_FILENAME) {
          write(path, `${target}\n`)
        } else if (filename === ORCAD_NODE_RUNTIME_MARKER_FILENAME) {
          write(path, `${pinnedNodeRuntimeAsset(target).executableSha256}\n`)
        } else {
          write(path, `${target}:${filename}\n`)
        }
        files[filename] = sha256(path)
      }
      targets[target] = { files }
    }
    const commonSha256 = Object.fromEntries(
      commonFilenames.map((filename) => [filename, sha256(templatePath(filename))])
    )
    write(
      join(templateDir, ORCAD_TEMPLATE_MANIFEST_FILENAME),
      `${JSON.stringify({ schemaVersion: 3, commonSha256, targets }, null, 2)}\n`
    )

    delete process.env.ORCA_ORCAD_TEMPLATE_SKIP_MACOS
    expect(() => verifyPackagedOrcadTemplate(resources)).toThrow(
      /target manifest inventory mismatch/
    )

    process.env.ORCA_ORCAD_TEMPLATE_SKIP_MACOS = '1'
    expect(() => verifyPackagedOrcadTemplate(resources)).not.toThrow()

    const stray = join(templateDir, ORCAD_TEMPLATE_TARGETS_DIR, 'darwin-arm64', 'stray')
    write(stray, 'darwin payload\n')
    expect(() => verifyPackagedOrcadTemplate(resources)).toThrow(
      /target directory inventory mismatch/
    )
    rmSync(dirname(stray), { recursive: true, force: true })

    const target = ORCAD_TEMPLATE_NON_DARWIN_TARGETS[0]
    const firstFile = orcadTemplateTargetFilenames(target)[0]
    write(
      join(templateDir, ORCAD_TEMPLATE_TARGETS_DIR, target, ...firstFile.split('/')),
      'edited\n'
    )
    expect(() => verifyPackagedOrcadTemplate(resources)).toThrow(/checksum mismatch/)
  })
})

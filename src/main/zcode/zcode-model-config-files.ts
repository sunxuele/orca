import { dirname, join, resolve } from 'node:path'
import { stringValue, uniqueInOrder } from './zcode-model-json'

function envValue(env: Readonly<Record<string, string | undefined>>, ...names: string[]) {
  for (const name of names) {
    const value = env[name] ?? process.env[name]
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.trim()
    }
  }
  return undefined
}

function userPath(value: string, homePath: string): string {
  if (value === '~') {
    return homePath
  }
  return value.startsWith('~/') ? join(homePath, value.slice(2)) : resolve(value)
}

/** 账户绑定把 ZCODE_DATA_BASE_DIR 指向宿主 home；v2 配置位于其下的 .zcode/v2。 */
export function resolveZcodeV2Paths(input: {
  env: Readonly<Record<string, string | undefined>>
  homePath: string
}): { personalConfigPath: string; credentialsPath: string; settingPath: string } {
  const base = userPath(
    stringValue(input.env.ZCODE_DATA_BASE_DIR) ?? input.homePath,
    input.homePath
  )
  const v2Dir = join(base, '.zcode', 'v2')
  const personalOverride = stringValue(input.env.ZCODE_PERSONAL_PROVIDER_CONFIG_FILE)
  return {
    personalConfigPath: personalOverride
      ? userPath(personalOverride, input.homePath)
      : join(v2Dir, 'provider_config.json'),
    credentialsPath: join(v2Dir, 'credentials.json'),
    settingPath: join(v2Dir, 'setting.json')
  }
}

/** ZCode 桌面版把内置模型清单放在 resources/config/provider；CLI 独立安装则紧邻 bundle。 */
export function zcodeBuiltinProviderConfigCandidates(input: {
  env: Readonly<Record<string, string | undefined>>
  homePath: string
  command?: string
}): string[] {
  const { env, homePath, command } = input
  const candidates: string[] = []
  const explicit = stringValue(env.ZCODE_BUILTIN_PROVIDER_CONFIG_FILE)
  if (explicit) {
    candidates.push(userPath(explicit, homePath))
  }
  if (process.platform === 'win32' || envValue(env, 'ProgramFiles', 'PROGRAMFILES')) {
    const programFiles = envValue(env, 'ProgramFiles', 'PROGRAMFILES') ?? 'C:\\Program Files'
    candidates.push(
      join(programFiles, 'ZCode', 'resources', 'config', 'provider', 'zcode-builtin.json')
    )
    const localAppData = envValue(env, 'LOCALAPPDATA')
    if (localAppData) {
      candidates.push(
        join(
          localAppData,
          'Programs',
          'ZCode',
          'resources',
          'config',
          'provider',
          'zcode-builtin.json'
        )
      )
      candidates.push(
        join(
          localAppData,
          'Programs',
          'zcode',
          'resources',
          'config',
          'provider',
          'zcode-builtin.json'
        )
      )
    }
  }
  if (process.platform === 'darwin' || homePath.startsWith('/Users/')) {
    candidates.push(
      '/Applications/ZCode.app/Contents/Resources/config/provider/zcode-builtin.json',
      join(homePath, 'Applications/ZCode.app/Contents/Resources/config/provider/zcode-builtin.json')
    )
  }
  if (process.platform === 'linux' || homePath.startsWith('/home/')) {
    candidates.push(
      '/opt/ZCode/resources/config/provider/zcode-builtin.json',
      '/usr/lib/zcode/resources/config/provider/zcode-builtin.json',
      '/usr/share/zcode/resources/config/provider/zcode-builtin.json',
      join(homePath, '.local/share/ZCode/resources/config/provider/zcode-builtin.json')
    )
  }
  if (command) {
    let directory = dirname(resolve(command))
    for (let depth = 0; depth < 6; depth += 1) {
      candidates.push(
        join(directory, 'resources', 'config', 'provider', 'zcode-builtin.json'),
        join(directory, 'config', 'provider', 'zcode-builtin.json')
      )
      const parent = dirname(directory)
      if (parent === directory) {
        break
      }
      directory = parent
    }
  }
  return uniqueInOrder(candidates)
}

/** 配置内容变化时让 host 重建模型目录缓存。 */
export function zcodeModelConfigFiles(input: {
  env: Readonly<Record<string, string | undefined>>
  homePath: string
  command?: string
}): string[] {
  const { personalConfigPath, credentialsPath, settingPath } = resolveZcodeV2Paths(input)
  return [
    personalConfigPath,
    credentialsPath,
    settingPath,
    ...zcodeBuiltinProviderConfigCandidates(input)
  ]
}

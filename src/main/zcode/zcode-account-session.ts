import { recordValue, stringValue } from './zcode-model-json'

export type ZcodeAccountSession = {
  credentialKeys: ReadonlySet<string>
  familyDomain?: string
  familySelections: ReadonlyMap<string, string>
  projectFamilies: ReadonlySet<string>
}

const ACCOUNT_FAMILY_DOMAINS = ['zai', 'bigmodel'] as const
const PROJECT_KEY_LOCATION_PREFIX = 'project-key-location:v2:'
// ZCode maps the CN OAuth provider (zai_cn) to the bigmodel family domain.
const BIGMODEL_OAUTH_PROVIDERS = ['bigmodel', 'zai_cn'] as const

function isAccountFamily(value: string | undefined): value is 'zai' | 'bigmodel' {
  return value === 'zai' || value === 'bigmodel'
}

function parseFamilySelections(value: unknown): Map<string, string> {
  const selections = new Map<string, string>()
  const root = recordValue(value)
  if (!root) {
    return selections
  }
  for (const family of ACCOUNT_FAMILY_DOMAINS) {
    const kind = stringValue(recordValue(root[family])?.kind)
    if (kind) {
      selections.set(family, kind)
    }
  }
  return selections
}

function parseProjectKeyLocationFamilies(credentialKeys: ReadonlySet<string>): Set<string> {
  const families = new Set<string>()
  for (const key of credentialKeys) {
    if (!key.startsWith(PROJECT_KEY_LOCATION_PREFIX)) {
      continue
    }
    try {
      const encoded = key.slice(PROJECT_KEY_LOCATION_PREFIX.length)
      const parsed: unknown = JSON.parse(decodeURIComponent(encoded))
      const family = Array.isArray(parsed) ? stringValue(parsed[1]) : undefined
      if (isAccountFamily(family)) {
        families.add(family)
      }
    } catch {
      // Ignore malformed project key location entries.
    }
  }
  return families
}

function hasOAuthSession(credentialKeys: ReadonlySet<string>): boolean {
  if (credentialKeys.has('oauth:active_provider')) {
    return true
  }
  for (const key of credentialKeys) {
    if (key === 'zcodejwttoken' || key === 'oauth:linked_bigmodel') {
      return true
    }
    if (key.startsWith('oauth:') && (key.endsWith(':access_token') || key.endsWith(':user_info'))) {
      return true
    }
  }
  return false
}

function hasFamilyOAuthConnection(
  family: 'zai' | 'bigmodel',
  session: ZcodeAccountSession
): boolean {
  if (!hasOAuthSession(session.credentialKeys)) {
    return false
  }
  const keys = session.credentialKeys
  const providers: readonly string[] = family === 'bigmodel' ? BIGMODEL_OAUTH_PROVIDERS : ['zai']
  if (
    providers.some(
      (providerId) =>
        keys.has(`oauth:${providerId}:access_token`) || keys.has(`oauth:${providerId}:user_info`)
    )
  ) {
    return true
  }
  if (family === 'bigmodel' && keys.has('oauth:linked_bigmodel')) {
    return true
  }
  return session.projectFamilies.has(family)
}

export function resolveZcodeAccountSession(input: {
  credentialKeys: ReadonlySet<string>
  setting: unknown
}): ZcodeAccountSession {
  const setting = recordValue(input.setting)
  const familyDomain = stringValue(setting?.providerFamilyDomain)
  return {
    credentialKeys: input.credentialKeys,
    ...(familyDomain ? { familyDomain } : {}),
    familySelections: parseFamilySelections(setting?.providerFamilyConnectionSelections),
    projectFamilies: parseProjectKeyLocationFamilies(input.credentialKeys)
  }
}

export function isZhipuAccountProviderEnabled(input: {
  providerId: string
  access: Record<string, unknown>
  session: ZcodeAccountSession
}): boolean {
  const { providerId, access, session } = input
  if (session.credentialKeys.has(`account-provider:${providerId}:identity`)) {
    return true
  }
  const accountType = stringValue(access.accountType)
  const mode = stringValue(access.mode)
  if (!isAccountFamily(accountType) || !mode) {
    return false
  }
  if (session.familyDomain !== accountType) {
    return false
  }
  if (session.familySelections.get(accountType) !== mode) {
    return false
  }
  return hasFamilyOAuthConnection(accountType, session)
}

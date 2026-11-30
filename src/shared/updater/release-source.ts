import releaseSource from '../../../release-source.json'

type ReleaseSourceConfig = {
  owner: string
  repo: string
  repository: string
  channels: Readonly<Record<string, string>>
  updaterCacheDirName: string
  windowsPublisherName: string
  signing: string
  changelogEnabled: boolean
}

const config: ReleaseSourceConfig = releaseSource

/** One checked-in source for every fork update, release and publication path. */
export const RELEASE_SOURCE = config
export const RELEASE_REPOSITORY = config.repository
export const UNSIGNED_RELEASE = config.signing === 'unsigned'

export function isReleaseChannelConfigured(channel: string): boolean {
  return Object.hasOwn(config.channels, channel)
}

export function releaseRepoForChannel(channel: string): string {
  return config.channels[channel] ?? config.channels.stable
}

export const RELEASE_DOWNLOAD_BASE = `https://github.com/${config.repository}/releases/download`
export const RELEASE_PAGE_BASE = `https://github.com/${config.repository}/releases`
export const RELEASE_ATOM_URL = `${RELEASE_PAGE_BASE}.atom`
export const RELEASE_LATEST_URL = `${RELEASE_PAGE_BASE}/latest`
export const RELEASE_LATEST_DOWNLOAD_BASE = `${RELEASE_LATEST_URL}/download`

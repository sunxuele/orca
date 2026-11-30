import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const releaseSource = require('../../../release-source.json')

/** The fork's release repository for scripts that run outside the app bundle. */
export const DEFAULT_RELEASE_REPOSITORY = releaseSource.repository

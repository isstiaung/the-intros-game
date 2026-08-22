import type { NextConfig } from 'next'
import { initOpenNextCloudflareForDev } from '@opennextjs/cloudflare'

/**
 * Reports which public variables the build can actually see.
 *
 * NEXT_PUBLIC_* is inlined when Next compiles, so a value that only exists at
 * runtime never reaches the browser. This prints the truth into the deploy log
 * rather than leaving anyone to infer it from a page that half works.
 */
function reportBuildConfig() {
  const wanted = ['NEXT_PUBLIC_SPOTIFY_CLIENT_ID', 'NEXT_PUBLIC_SITE_URL']
  const lines = wanted.map((key) => {
    const value = process.env[key]
    if (!value) return `  ✗ ${key}  MISSING at build time`
    const shown = key.includes('SITE_URL') ? value : `${value.slice(0, 6)}…${value.slice(-4)} (${value.length} chars)`
    return `  ✓ ${key}  ${shown}`
  })
  console.log(`\n[intros] build-time config\n${lines.join('\n')}\n`)
}

reportBuildConfig()

const nextConfig: NextConfig = {
  images: {
    // Apple serves artwork off this host; we only ever hotlink, never re-host.
    remotePatterns: [{ protocol: 'https', hostname: '*.mzstatic.com' }],
  },
}

export default nextConfig

// Only `next dev` wants the bindings proxy. Calling it during `next build` makes
// workerd warn that RoomDO isn't exported, because the proxy can't see
// worker/index.ts — noise from a helper that shouldn't be running then at all.
if (process.env.NODE_ENV === 'development') {
  initOpenNextCloudflareForDev()
}

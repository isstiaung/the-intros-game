import type { NextConfig } from 'next'
import { initOpenNextCloudflareForDev } from '@opennextjs/cloudflare'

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

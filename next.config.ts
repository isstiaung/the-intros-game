import type { NextConfig } from 'next'
import { initOpenNextCloudflareForDev } from '@opennextjs/cloudflare'

const nextConfig: NextConfig = {
  images: {
    // Apple serves artwork off this host; we only ever hotlink, never re-host.
    remotePatterns: [{ protocol: 'https', hostname: '*.mzstatic.com' }],
  },
}

export default nextConfig

// Gives `next dev` the same bindings (Durable Objects et al) the deployed Worker has.
initOpenNextCloudflareForDev()

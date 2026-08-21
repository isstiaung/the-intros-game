import type { MetadataRoute } from 'next'
import { SITE_URL } from '@/lib/site'

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      // Rooms are private and last one party; there is nothing to index.
      disallow: ['/host/', '/play/', '/api/'],
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
  }
}

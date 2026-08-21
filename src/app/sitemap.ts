import type { MetadataRoute } from 'next'
import { SITE_URL } from '@/lib/site'

/** One real page; rooms are ephemeral and deliberately left out. */
export default function sitemap(): MetadataRoute.Sitemap {
  return [{ url: SITE_URL, changeFrequency: 'monthly', priority: 1 }]
}

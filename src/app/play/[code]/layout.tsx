import type { Metadata } from 'next'

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }): Promise<Metadata> {
  const { code } = await params
  return {
    title: `Room ${code.toUpperCase()}`,
    robots: { index: false, follow: false, nocache: true },
    alternates: { canonical: undefined },
  }
}

export default function PlayLayout({ children }: { children: React.ReactNode }) {
  return children
}

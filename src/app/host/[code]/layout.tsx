import type { Metadata } from 'next'

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }): Promise<Metadata> {
  const { code } = await params
  return {
    title: `Hosting ${code.toUpperCase()}`,
    // A room is private and lasts one party — never index it.
    robots: { index: false, follow: false, nocache: true },
    alternates: { canonical: undefined },
  }
}

export default function HostLayout({ children }: { children: React.ReactNode }) {
  return children
}

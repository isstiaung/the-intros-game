'use client'

import { Suspense, useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { completeLogin } from '@/lib/spotify'

function Callback() {
  const router = useRouter()
  const params = useSearchParams()
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const denied = params.get('error')
    if (denied) {
      setError(denied === 'access_denied' ? 'You turned Spotify down. Nothing will play without it.' : denied)
      return
    }

    const code = params.get('code')
    if (!code) {
      setError('Spotify sent us back without a code.')
      return
    }

    completeLogin(code)
      .then((returnTo) => router.replace(returnTo))
      .catch((err: Error) => setError(err.message))
  }, [params, router])

  return (
    <main className="shell center stack" style={{ minHeight: '100dvh', justifyContent: 'center' }}>
      <h1 className="sr-only">Linking Spotify</h1>
      {error ? (
        <>
          <p className="eyebrow">Spotify</p>
          <p className="notice">{error}</p>
          <button type="button" className="btn btn--go" onClick={() => router.replace('/')}>
            Back to the start
          </button>
        </>
      ) : (
        <>
          <p className="eyebrow">Linking Spotify</p>
          <p className="display" style={{ fontSize: '1.6rem' }}>One moment…</p>
        </>
      )}
    </main>
  )
}

export default function CallbackPage() {
  return (
    <Suspense fallback={null}>
      <Callback />
    </Suspense>
  )
}

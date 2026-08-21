/**
 * `.open-next/worker.js` is emitted by `opennextjs-cloudflare build`, so it is
 * absent in a fresh checkout. Declaring it keeps the entry typechecking whether
 * or not a build has run yet.
 */
declare module '*/.open-next/worker.js' {
  const handler: {
    fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response>
  }
  export default handler
}

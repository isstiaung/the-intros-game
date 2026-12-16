// The waitlist form: one Turnstile check, one POST, a plain answer.
;(function () {
  const join = document.getElementById('join')
  const joinStatus = document.getElementById('join-status')
  const leave = document.getElementById('leave')
  const leaveStatus = document.getElementById('leave-status')
  const slot = document.getElementById('turnstile')
  let widget = null

  function say(el, text, tone) {
    el.textContent = text
    if (tone) el.dataset.tone = tone
    else delete el.dataset.tone
  }

  async function post(path, body) {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    let data = {}
    try { data = await res.json() } catch {}
    if (!res.ok) throw new Error(data.error || 'That did not go through. Try again.')
    return data
  }

  // Turnstile is loaded only after the site key arrives, then rendered here.
  async function startTurnstile() {
    const { sitekey } = await (await fetch('/api/config')).json()
    window.onTurnstileLoad = function () {
      widget = window.turnstile.render(slot, { sitekey, theme: 'dark', appearance: 'interaction-only' })
    }
    const script = document.createElement('script')
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?onload=onTurnstileLoad&render=explicit'
    script.async = true
    document.head.appendChild(script)
  }
  startTurnstile().catch(function () {
    say(joinStatus, 'The waitlist could not load. Try reloading the page.', 'bad')
  })

  join.addEventListener('submit', async function (event) {
    event.preventDefault()
    const button = join.querySelector('button')
    const email = join.email.value.trim()
    if (!email || !join.email.checkValidity()) return say(joinStatus, 'That email address does not look right.', 'bad')
    const token = widget !== null && window.turnstile ? window.turnstile.getResponse(widget) : ''
    if (!token) return say(joinStatus, 'One moment: the check that you are a person is still running.', 'bad')

    button.disabled = true
    say(joinStatus, 'Adding you…')
    try {
      await post('/api/waitlist', { email, platform: join.platform.value, token })
      join.reset()
      say(joinStatus, 'You are on the list. I will write once, when the app is out.', 'ok')
    } catch (err) {
      say(joinStatus, err.message, 'bad')
    } finally {
      button.disabled = false
      if (widget !== null && window.turnstile) window.turnstile.reset(widget)
    }
  })

  leave.addEventListener('submit', async function (event) {
    event.preventDefault()
    const button = leave.querySelector('button')
    const email = leave.email.value.trim()
    if (!email || !leave.email.checkValidity()) return say(leaveStatus, 'That email address does not look right.', 'bad')
    button.disabled = true
    try {
      await post('/api/waitlist/remove', { email })
      leave.reset()
      say(leaveStatus, 'Done. That address is not on the list.', 'ok')
    } catch (err) {
      say(leaveStatus, err.message, 'bad')
    } finally {
      button.disabled = false
    }
  })
})()

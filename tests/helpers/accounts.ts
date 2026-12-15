import assert from 'node:assert/strict'

export async function register(host: string, username = '开山人') {
  const response = await fetch('http://' + host + '/api/auth', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', origin: 'http://' + host },
    body: JSON.stringify({ action: 'register', username, password: 'test-password' }),
  })
  const result = await response.json()
  assert.equal(response.status, 200, result.error)
  const cookie = response.headers.get('set-cookie')?.split(';')[0]
  assert(cookie)
  assert.equal(result.user.username, username)
  return { cookie, id: result.user.id as number, username }
}

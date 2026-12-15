import assert from 'node:assert/strict'
import test from 'node:test'
import { sourceUrl } from '../vite.config.ts'

test('the home link uses only the repository path from a GitHub remote', () => {
  const target = 'https://github.com/example/game'
  for (const origin of [
    target, target + '.git', 'git@github.com:example/game.git', 'ssh://git@github.com/example/game.git',
    'https://user:secret@github.com/example/game.git?token=test#fragment',
  ]) assert.equal(sourceUrl(undefined, origin), target)
  for (const origin of ['', '/local/checkout', 'https://github.com.example.org/example/game', 'ssh://git@private.example/game'])
    assert.equal(sourceUrl(undefined, origin), '')
})

test('an explicit public URL overrides Git and can be disabled without exposing credentials', () => {
  const origin = 'git@github.com:example/game.git'
  const url = 'https://code.example.org/group/game'
  assert.equal(sourceUrl(url, origin), url)
  assert.equal(sourceUrl('', origin), '')
  for (const invalid of ['javascript:void(0)', 'http://example.org', 'https://user:secret@example.org', url + '?key=x', url + '#token'])
    assert.throws(() => sourceUrl(invalid, origin), /YUGONG_SOURCE_URL/)
})

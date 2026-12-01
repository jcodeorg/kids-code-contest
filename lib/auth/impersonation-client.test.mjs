import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'

const source = fs.readFileSync(new URL('./impersonation-client.ts', import.meta.url), 'utf8')
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
const storage = new Map()
const localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
}
const exports = {}
vm.runInNewContext(js, { exports, localStorage, atob })

function session(userId, sessionId) {
  const payload = Buffer.from(JSON.stringify({ session_id: sessionId })).toString('base64url')
  return { user: { id: userId }, access_token: `header.${payload}.signature` }
}

test('marks only the impersonated session, including after token refresh', () => {
  const current = session('user', 'session')
  exports.markImpersonation(current.user.id, current.access_token)
  assert.equal(exports.isImpersonation(current), true)
  assert.equal(exports.isImpersonation(session('user', 'session')), true)
  assert.equal(exports.isImpersonation(session('user', 'another-session')), false)
  assert.equal(exports.isImpersonation(session('another-user', 'session')), false)
  exports.clearImpersonation()
  assert.equal(exports.isImpersonation(current), false)
})

test('does not mark a session without an identifiable session ID', () => {
  assert.throws(() => exports.markImpersonation('user', 'invalid'))
})

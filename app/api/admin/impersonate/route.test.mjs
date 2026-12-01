import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'

const userId = '12345678-1234-1234-1234-123456789abc'

function setup(options = {}) {
  const calls = []
  const profile = options.profile ?? { user_id: userId, email: 'user@example.test', is_active: true, current_role_id: 'applicant' }
  const roles = options.roles ?? ['applicant']
  const admin = {
    from(table) {
      if (table === 'impersonation_audit') {
        return { insert: async (value) => {
          calls.push(['audit', value])
          return { error: options.auditError ?? null }
        } }
      }
      return { select: () => ({ eq: () => table === 'users'
        ? { maybeSingle: async () => ({ data: profile, error: null }) }
        : Promise.resolve({ data: roles.map((role_id) => ({ role_id })), error: null }) }) }
    },
    auth: { admin: {
      getUserById: async () => ({ data: { user: { id: userId, email: profile.email, email_confirmed_at: '2026-01-01' } }, error: null }),
      generateLink: async () => {
        calls.push(['generate'])
        return { data: { user: { id: options.linkUserId ?? userId }, properties: { hashed_token: 'hash' } }, error: null }
      },
    } },
  }
  const modules = {
    '@supabase/supabase-js': { createClient: () => ({ auth: { verifyOtp: async () => {
      calls.push(['verify'])
      return { data: { user: { id: userId }, session: { access_token: 'access', refresh_token: 'refresh' } }, error: null }
    } } }) },
    'next/server': { NextResponse: { json: (body, init) => Response.json(body, init) } },
    '../../../../lib/auth/request-auth': {
      requireAuthWithRoles: async (_req, allowed) => {
        calls.push(['roles', Array.from(allowed)])
        return options.auth ?? { ok: true, identity: { userId: 'admin-id' } }
      },
    },
    '../../../../lib/auth/role-security': { VALID_ROLES: ['applicant', 'admin'] },
    '../../../../lib/supabase/server': { supabaseAdmin: admin },
  }
  const source = fs.readFileSync(new URL('./route.ts', import.meta.url), 'utf8')
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
  const exports = {}
  vm.runInNewContext(js, {
    exports,
    require: (name) => {
      if (!(name in modules)) throw new Error(`Unexpected dependency: ${name}`)
      return modules[name]
    },
    process: { env: { NEXT_PUBLIC_SUPABASE_URL: 'https://example.test', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'test' } },
    console: { error() {} },
  })
  return { post: exports.POST, calls }
}

function request(id = userId) {
  return new Request('https://example.test/api/admin/impersonate', {
    method: 'POST',
    body: JSON.stringify({ user_id: id }),
  })
}

test('requires admin authorization', async () => {
  const { post, calls } = setup({ auth: { ok: false, status: 403, error: 'role not allowed' } })
  const response = await post(request())
  assert.equal(response.status, 403)
  assert.deepEqual(calls, [['roles', ['admin']]])
})

test('rejects inactive users and users assigned admin even when their current role differs', async () => {
  for (const options of [
    { profile: { user_id: userId, email: 'user@example.test', is_active: false, current_role_id: 'applicant' } },
    { roles: ['applicant', 'admin'] },
  ]) {
    const { post, calls } = setup(options)
    const response = await post(request())
    assert.ok(response.status === 403 || response.status === 404)
    assert.equal(calls.some(([name]) => name === 'audit' || name === 'generate'), false)
  }
})

test('fails closed when audit insertion fails', async () => {
  const { post, calls } = setup({ auditError: { message: 'audit unavailable' } })
  const response = await post(request())
  assert.equal(response.status, 500)
  assert.equal(calls.some(([name]) => name === 'generate'), false)
})

test('does not verify a generated link for a different account', async () => {
  const { post, calls } = setup({ linkUserId: 'different-id' })
  const response = await post(request())
  assert.equal(response.status, 500)
  assert.equal(calls.some(([name]) => name === 'verify'), false)
})

test('records the request before issuing a target session', async () => {
  const { post, calls } = setup()
  const response = await post(request())
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await response.json(), { access_token: 'access', refresh_token: 'refresh', role: 'applicant' })
  assert.deepEqual(calls.map(([name]) => name), ['roles', 'audit', 'generate', 'verify'])
  assert.equal(calls[1][1].admin_user_id, 'admin-id')
  assert.equal(calls[1][1].target_user_id, userId)
})

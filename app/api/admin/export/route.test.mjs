import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'

function setup(auth = { ok: true }, failTable = null) {
  const calls = []
  let exported
  const tables = {
    contests: [{ contest_id: 1 }, { contest_id: 2 }],
    contest_entries: [
      ...Array.from({ length: 5 }, (_, i) => ({ entry_id: i + 1, contest_id: 1, user_id: `u${i}`, work_id: `w${i}` })),
      { entry_id: 99, contest_id: 2, user_id: 'other', work_id: 'other' },
    ],
    works: Array.from({ length: 5 }, (_, i) => ({ work_id: `w${i}` })),
    evaluations: [{ evaluation_id: 1, entry_id: 1, evaluator_id: 'judge' }, { evaluation_id: 2, entry_id: 99, evaluator_id: 'other' }],
    user_roles: [{ user_id: 'judge', role_id: 'judge' }, { user_id: 'unreviewed', role_id: 'staff' }, { user_id: 'other', role_id: 'applicant' }],
    users: [...Array.from({ length: 5 }, (_, i) => ({ user_id: `u${i}` })), { user_id: 'judge' }, { user_id: 'unreviewed' }],
  }
  const admin = {
    from(table) {
      let rows = [...tables[table]]
      let start = 0
      return {
        select() { return this },
        eq(column, value) { rows = rows.filter((row) => row[column] === value); return this },
        in(column, values) { rows = rows.filter((row) => values.includes(row[column])); return this },
        order() { return this },
        range(from) { start = from; calls.push([table, from]); return this },
        maybeSingle() { return { overrideTypes: async () => ({ data: rows[0] ?? null, error: null }) } },
        async overrideTypes() {
          if (table === failTable && start >= 2) return { data: null, error: { message: 'query failed' } }
          return { data: rows.slice(start, start + 2), error: null }
        },
      }
    },
  }
  const columns = {
    entries: ['entry_id', 'contest_id', 'user_id', 'work_id'],
    works: ['work_id'], evaluations: ['evaluation_id', 'entry_id', 'evaluator_id'],
    users: ['user_id'], reviewerRoles: ['user_id', 'role_id'],
  }
  const modules = {
    'next/server': { NextResponse: { json: (body, init) => Response.json(body, init) } },
    '../../../../lib/auth/request-auth': { requireAuthWithRoles: async (_req, roles) => {
      calls.push(['roles', Array.from(roles)])
      return auth
    } },
    '../../../../lib/contest-export': {
      CONTEST_COLUMNS: ['contest_id'], EXPORT_COLUMNS: columns, ExportDataError: Error,
      createContestWorkbook: async (data) => { exported = data; return new Uint8Array([1, 2, 3]) },
    },
    '../../../../lib/supabase/server': { supabaseAdmin: admin },
  }
  const source = fs.readFileSync(new URL('./route.ts', import.meta.url), 'utf8')
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2017 } }).outputText
  const exports = {}
  vm.runInNewContext(js, {
    exports, URL, Response, Uint8Array, console: { error() {} },
    require: (name) => {
      if (!(name in modules)) throw new Error(`Unexpected dependency: ${name}`)
      return modules[name]
    },
  })
  return { get: exports.GET, calls, exported: () => exported }
}

test('requires a contest administrator or administrator', async () => {
  const { get, calls } = setup({ ok: false, status: 403, error: 'role not allowed' })
  assert.equal((await get(new Request('https://example.test/api/admin/export?contest_id=1'))).status, 403)
  assert.deepEqual(calls, [['roles', ['contest_admin', 'admin']]])
})

test('rejects invalid and nonexistent contests', async () => {
  const { get } = setup()
  assert.equal((await get(new Request('https://example.test/api/admin/export?contest_id=0'))).status, 400)
  assert.equal((await get(new Request('https://example.test/api/admin/export?contest_id=3'))).status, 404)
})

test('paginates capped results and exports only related contest data, including unreviewed staff', async () => {
  const { get, calls, exported } = setup()
  const response = await get(new Request('https://example.test/api/admin/export?contest_id=1'))
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.equal(exported().entries.length, 5)
  assert.equal(exported().works.length, 5)
  assert.equal(exported().evaluations.length, 1)
  assert.equal(exported().reviewerRoles.length, 2)
  assert.equal(exported().users.length, 7)
  assert.ok(calls.some(([table, start]) => table === 'contest_entries' && start === 4))
})

test('does not return a partial workbook when a page fails', async () => {
  const { get, exported } = setup({ ok: true }, 'contest_entries')
  const response = await get(new Request('https://example.test/api/admin/export?contest_id=1'))
  assert.equal(response.status, 500)
  assert.equal(exported(), undefined)
})

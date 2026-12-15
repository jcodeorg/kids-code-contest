import { NextResponse } from 'next/server'
import { requireAuthWithRoles } from '../../../../lib/auth/request-auth'
import { CONTEST_COLUMNS, createContestWorkbook, ExportDataError, EXPORT_COLUMNS, type ExportRow } from '../../../../lib/contest-export'
import { supabaseAdmin } from '../../../../lib/supabase/server'

export const runtime = 'nodejs'

const PAGE_SIZE = 1000
const ID_BATCH_SIZE = 100
const REVIEWER_ROLES = ['staff', 'staff_primary', 'staff_manager', 'judge', 'contest_admin', 'admin']
const EVALUATION_CONTEXT_COLUMNS = ['title', 'work_number', 'grade']

type PageResult = { data: ExportRow[] | null; error: { message: string } | null }

async function loadPages(fetchPage: (start: number, end: number) => PromiseLike<PageResult>) {
  const rows: ExportRow[] = []
  for (;;) {
    const result = await fetchPage(rows.length, rows.length + PAGE_SIZE - 1)
    if (result.error) throw result.error
    if (!result.data) throw new Error('データの取得結果がありません')
    if (result.data.length === 0) return rows
    rows.push(...result.data)
  }
}

async function loadByIds(table: string, columns: string[], idColumn: string, orderColumn: string, ids: (string | number)[]) {
  const rows: ExportRow[] = []
  for (let i = 0; i < ids.length; i += ID_BATCH_SIZE) {
    const batch = ids.slice(i, i + ID_BATCH_SIZE)
    rows.push(...await loadPages((start, end) => supabaseAdmin.from(table)
      .select(columns.join(',')).in(idColumn, batch).order(orderColumn).range(start, end)
      .overrideTypes<ExportRow[], { merge: false }>()))
  }
  return rows
}

function idsFrom(rows: ExportRow[], column: string): (string | number)[] {
  return [...new Set(rows.map((row) => row[column]).filter((value): value is string | number =>
    typeof value === 'string' || typeof value === 'number'))]
}

export async function GET(req: Request) {
  try {
    const auth = await requireAuthWithRoles(req, ['contest_admin', 'admin'])
    if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status })

    const value = new URL(req.url).searchParams.get('contest_id')
    if (!value || !/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
      return NextResponse.json({ error: '正しいコンテストIDを指定してください' }, { status: 400 })
    }
    const contestId = Number(value)
    const contest = await supabaseAdmin.from('contests').select(CONTEST_COLUMNS.join(',')).eq('contest_id', contestId)
      .maybeSingle().overrideTypes<ExportRow, { merge: false }>()
    if (contest.error) throw contest.error
    if (!contest.data) return NextResponse.json({ error: 'コンテストが見つかりません' }, { status: 404 })

    const [entries, reviewerRoles] = await Promise.all([
      loadPages((start, end) => supabaseAdmin.from('contest_entries').select(EXPORT_COLUMNS.entries.join(','))
        .eq('contest_id', contestId).order('entry_id').range(start, end).overrideTypes<ExportRow[], { merge: false }>()),
      loadPages((start, end) => supabaseAdmin.from('user_roles').select(EXPORT_COLUMNS.reviewerRoles.join(','))
        .in('role_id', REVIEWER_ROLES).order('user_id').order('role_id').range(start, end).overrideTypes<ExportRow[], { merge: false }>()),
    ])
    const [works, evaluations] = await Promise.all([
      loadByIds('works', EXPORT_COLUMNS.works, 'work_id', 'work_id', idsFrom(entries, 'work_id')),
      loadByIds('evaluations', EXPORT_COLUMNS.evaluations.filter((column) => !EVALUATION_CONTEXT_COLUMNS.includes(column)), 'entry_id', 'evaluation_id', idsFrom(entries, 'entry_id')),
    ])
    const entriesById = new Map(entries.map((entry) => [String(entry.entry_id), entry]))
    const worksById = new Map(works.map((work) => [String(work.work_id), work]))
    const evaluationsWithEntryDetails = evaluations.map((evaluation) => {
      const entry = entriesById.get(String(evaluation.entry_id))
      if (!entry) throw new Error('審査に対応する応募情報を取得できませんでした')
      const work = worksById.get(String(entry.work_id))
      return {
        ...evaluation,
        title: work?.title ?? null,
        work_number: entry.work_number ?? null,
        grade: entry.grade ?? null,
      }
    })
    const userIds = [...new Set([...idsFrom(entries, 'user_id'), ...idsFrom(evaluationsWithEntryDetails, 'evaluator_id'), ...idsFrom(reviewerRoles, 'user_id')])]
    const users = await loadByIds('users', EXPORT_COLUMNS.users, 'user_id', 'user_id', userIds)
    if (works.length !== idsFrom(entries, 'work_id').length || users.length !== userIds.length) {
      throw new Error('関連データをすべて取得できませんでした。更新が完了してから再試行してください')
    }
    const workbook = await createContestWorkbook({ contest: contest.data, entries, works, evaluations: evaluationsWithEntryDetails, users, reviewerRoles })

    return new Response(new Uint8Array(workbook), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="contest-${contestId}.xlsx"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch (error) {
    console.error('Contest export failed:', error)
    if (error instanceof ExportDataError) return NextResponse.json({ error: error.message }, { status: 422 })
    return NextResponse.json({ error: 'エクスポートに失敗しました。時間をおいて再度お試しください。' }, { status: 500 })
  }
}

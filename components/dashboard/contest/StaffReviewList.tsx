'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../../lib/supabase/client'

type Contest = { contest_id: number; title: string; year: number; status: string }
type EvaluationStatus = 'unexamined' | 'draft' | 'completed' | 're_examine_required'
type Entry = { entry_id: number; work_id: string | null; work_number: number; status: string; own_evaluation_status: EvaluationStatus; school_name?: string | null; grade?: string | null; primary_avg_score?: number; primary_review_count?: number; final_avg_score?: number; final_review_count?: number; own_total_score?: number | null; works?: { title?: string; thumbnail_url?: string | null } }
type SortKey = 'work_number' | 'primary_average' | 'judge_average' | 'total_score'

const evaluationStatusDisplay: Record<EvaluationStatus, { label: string; className: string }> = {
  unexamined: { label: '未審査', className: 'badge-outline' },
  draft: { label: '一時保存', className: 'badge-ghost' },
  completed: { label: '採点完了', className: 'badge-success' },
  re_examine_required: { label: '要再審査', className: 'badge-warning' },
}

export default function StaffReviewList({ phase = 'primary', basePath = '/staff', title = '私の審査' }: { phase?: 'primary' | 'final'; basePath?: string; title?: string }) {
  const [contests, setContests] = useState<Contest[]>([])
  const [contestId, setContestId] = useState<number | null>(null)
  const [entries, setEntries] = useState<Entry[]>([])
  const [status, setStatus] = useState('')
  const [loading, setLoading] = useState(false)
  const [sortKey, setSortKey] = useState<SortKey>('work_number')
  const [sortReady, setSortReady] = useState(false)
  const sortStorageKey = `review-sort-key-${phase}`

  async function loadContests() {
    const res = await fetch('/api/contests')
    const data = await res.json()
    if (!res.ok) {
      setStatus(data?.error || 'コンテスト取得に失敗しました')
      return
    }
    const next = data.contests || []
    setContests(next)
    setContestId((current) => current ?? data.active_contest?.contest_id ?? next[0]?.contest_id ?? null)
  }

  const loadEntries = useCallback(async (targetContestId: number) => {
    setLoading(true)
    try {
      const session = await supabase.auth.getSession()
      const token = session.data.session?.access_token
      const headers: Record<string, string> = {}
      if (token) headers.Authorization = `Bearer ${token}`
      const res = await fetch(`/api/entries?contest_id=${targetContestId}`, { headers, cache: 'no-store' })
      const data = await res.json()
      if (!res.ok) {
        setStatus(data?.error || '作品一覧取得に失敗しました')
        return
      }
      setEntries(data.entries || [])
    } catch (err: unknown) {
      setStatus(err instanceof Error ? err.message : '作品一覧取得に失敗しました')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const timerId = window.setTimeout(() => {
      void loadContests()
    }, 0)
    return () => window.clearTimeout(timerId)
  }, [])

  useEffect(() => {
    if (!contestId) return
    const timerId = window.setTimeout(() => {
      void loadEntries(contestId)
    }, 0)
    return () => window.clearTimeout(timerId)
  }, [contestId, loadEntries])

  useEffect(() => {
    const timerId = window.setTimeout(() => {
      const savedSortKey = window.localStorage.getItem(sortStorageKey)
      if ((savedSortKey === 'work_number' || savedSortKey === 'primary_average' || savedSortKey === 'judge_average' || savedSortKey === 'total_score') && (savedSortKey !== 'primary_average' || phase === 'primary')) {
        setSortKey(savedSortKey)
      }
      setSortReady(true)
    }, 0)
    return () => window.clearTimeout(timerId)
  }, [sortStorageKey, phase])

  useEffect(() => {
    if (!sortReady) return
    window.localStorage.setItem(sortStorageKey, sortKey)
  }, [sortKey, sortReady, sortStorageKey])

  const listedEntries = phase === 'primary' ? entries.filter((entry) => Boolean(entry.work_id)) : entries
  const sortedEntries = [...listedEntries].sort((left, right) => {
    if (sortKey === 'primary_average' && phase === 'primary') {
      return (right.primary_avg_score ?? -1) - (left.primary_avg_score ?? -1) || left.work_number - right.work_number
    }
    if (sortKey === 'judge_average') {
      return (right.final_avg_score ?? -1) - (left.final_avg_score ?? -1) || left.work_number - right.work_number
    }
    if (sortKey === 'total_score') {
      const leftScore = left.own_total_score ?? -1
      const rightScore = right.own_total_score ?? -1
      return rightScore - leftScore || left.work_number - right.work_number
    }
    return left.work_number - right.work_number
  })

  return (
    <section className="card bg-base-100 shadow-md border border-base-200">
      <div className="card-body gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="card-title">{title}</h2>
          <div className="flex flex-wrap gap-2">
            <select className="select select-bordered" value={contestId ?? ''} onChange={(e) => setContestId(e.target.value ? Number(e.target.value) : null)}>
              <option value="">コンテストを選択</option>
              {contests.map((contest) => <option key={contest.contest_id} value={contest.contest_id}>[{contest.year}] {contest.title}</option>)}
            </select>
            <select className="select select-bordered" value={sortKey} onChange={(e) => setSortKey(e.target.value as SortKey)}>
              <option value="work_number">作品番号順</option>
              {phase === 'primary' ? <option value="primary_average">一次平均順</option> : null}
              <option value="judge_average">審査員平均順</option>
              <option value="total_score">私の採点順</option>
            </select>
            <button className="btn btn-outline" type="button" onClick={() => contestId && void loadEntries(contestId)} disabled={loading || !contestId}>
              更新
            </button>
          </div>
        </div>

        {loading ? <div className="alert alert-info">読み込み中...</div> : null}
        <div className="overflow-x-auto">
          <table className="table table-zebra">
            <thead><tr><th>連番</th><th>作品番号</th><th>作品名</th><th>学校/学年</th>{phase === 'primary' ? <th>一次平均</th> : null}<th>審査員平均</th><th>私の採点</th><th>私の審査状態 / 応募状態</th><th>ボタン</th></tr></thead>
            <tbody>
              {sortedEntries.map((entry, index) => (
                <tr key={entry.entry_id}>
                  <td>{index + 1}</td>
                  <td>#{entry.work_number}</td>
                  <td>
                    <div className="flex items-center gap-3 min-w-52">
                      {entry.works?.thumbnail_url ? <Image src={entry.works.thumbnail_url} alt="" width={64} height={48} unoptimized className="h-12 w-16 shrink-0 rounded object-cover" /> : <div className="h-12 w-16 shrink-0 rounded bg-base-200" />}
                      <span>{entry.works?.title || '無題'}</span>
                    </div>
                  </td>
                  <td>
                    <div>{entry.school_name || '-'}</div>
                    <div className="text-xs text-base-content/70">{entry.grade || '-'}</div>
                  </td>
                  {phase === 'primary' ? <td>{entry.primary_review_count ? `${entry.primary_avg_score}(${entry.primary_review_count})` : '-'}</td> : null}
                  <td>{entry.final_review_count ? `${entry.final_avg_score}(${entry.final_review_count})` : '-'}</td>
                  <td>{entry.own_total_score ?? '-'}</td>
                  <td>
                    <div className={`badge ${evaluationStatusDisplay[entry.own_evaluation_status].className}`}>
                      {evaluationStatusDisplay[entry.own_evaluation_status].label}
                    </div>
                    <div className="mt-1 text-xs text-base-content/60">応募: {entry.status || '未提出'}</div>
                  </td>
                  <td><Link className="btn btn-sm btn-primary" href={`${basePath}/reviews/${entry.entry_id}`}>審査</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!loading && sortedEntries.length === 0 ? <div className="alert alert-info">対象作品がありません。</div> : null}
        {status ? <div className="alert alert-info text-sm">{status}</div> : null}
      </div>
    </section>
  )
}

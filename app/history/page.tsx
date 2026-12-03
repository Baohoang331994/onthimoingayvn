'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import type { Session } from '@supabase/supabase-js'
import { supabase } from '../../lib/supabase'

type ExamSession = {
  id: number
  started_at: string | null
  completed_at: string | null
  score: number
  total_questions: number
  correct_answers: number
  wrong_answers: number
  skipped_questions: number
  is_preview: boolean
  law_documents: { title: string; short_title: string | null } | null
}

export default function HistoryPage() {
  const router = useRouter()
  const [session, setSession] = useState<Session | null>(null)
  const [checking, setChecking] = useState(true)
  const [sessions, setSessions] = useState<ExamSession[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  // Auth guard
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      if (!data.session) {
        router.replace('/login')
        return
      }
      setSession(data.session)
      setChecking(false)
    })
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, newSession) => {
      if (!newSession) {
        router.replace('/login')
        return
      }
      setSession(newSession)
    })
    return () => subscription.unsubscribe()
  }, [router])

  // Tải lịch sử thi
  useEffect(() => {
    if (!session) return
    const loadHistory = async () => {
      try {
        const { data, error: err } = await supabase
          .from('exam_sessions')
          .select('id, started_at, completed_at, score, total_questions, correct_answers, wrong_answers, skipped_questions, is_preview, law_documents(title, short_title)')
          .eq('user_id', session.user.id)
          .order('completed_at', { ascending: false })

        if (err) {
          setError('Không tải được lịch sử thi: ' + err.message)
          return
        }
        setSessions((data ?? []) as unknown as ExamSession[])
      } catch (e) {
        console.error('Lỗi tải lịch sử:', e)
        setError('Đã xảy ra lỗi khi tải lịch sử thi.')
      } finally {
        setLoading(false)
      }
    }
    loadHistory()
  }, [session])

  const achievementSessions = sessions.filter((item) => !item.is_preview)
  const averageScore = achievementSessions.length
    ? Math.round(achievementSessions.reduce((total, item) => total + item.score, 0) / achievementSessions.length)
    : null
  const bestScore = achievementSessions.length
    ? Math.max(...achievementSessions.map((item) => item.score))
    : null

  if (checking) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-slate-200 bg-white px-8 py-7 shadow-sm">
          <div className="w-8 h-8 border-[3px] border-sky-100 border-t-sky-600 rounded-full animate-spin" />
          <p className="text-sm text-slate-600">Đang kiểm tra đăng nhập...</p>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <nav className="sticky top-0 z-50 border-b border-slate-200/80 bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-4 sm:px-6">
          <button
            onClick={() => router.push('/')}
            aria-label="Quay lại trang chủ"
            className="inline-flex items-center gap-2 rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2 text-sm font-semibold text-sky-800 transition hover:border-sky-300 hover:bg-sky-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600"
          >
            <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
            </svg>
            Quay lại
          </button>
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-sky-500 to-cyan-500 text-white shadow-sm shadow-sky-200">
              <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.32.477 4.5 1.25m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.246 18 16.5 18c-1.746 0-3.32.477-4.5 1.25" />
              </svg>
            </div>
            <div className="text-right">
              <p className="text-sm font-bold leading-tight text-slate-900">Ôn Thi Mỗi Ngày</p>
              <p className="text-xs text-slate-500">Lịch sử thi</p>
            </div>
          </div>
        </div>
      </nav>

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-7 sm:px-6 sm:py-10">
        <section className="mb-8 grid gap-6 rounded-3xl border border-sky-100 bg-gradient-to-br from-sky-50 via-white to-cyan-50 p-5 shadow-sm sm:p-7 lg:grid-cols-[1fr_auto] lg:items-center">
          <div>
            <span className="mb-3 inline-flex items-center gap-2 rounded-full border border-sky-100 bg-white/80 px-3 py-1 text-xs font-semibold text-sky-700">
              <span className="h-2 w-2 rounded-full bg-cyan-500" />
              HÀNH TRÌNH ÔN TẬP
            </span>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">Lịch sử thi</h1>
            <p className="mt-2 max-w-xl text-sm leading-6 text-slate-600">
              Theo dõi kết quả và sự tiến bộ của bạn qua từng lần ôn tập.
            </p>
          </div>
          <div className="grid grid-cols-3 gap-2 sm:gap-3 lg:w-[420px]">
            <div className="rounded-2xl border border-white bg-white/85 p-3 text-center shadow-sm sm:p-4">
              <p className="text-xl font-bold text-slate-900 sm:text-2xl">{sessions.length}</p>
              <p className="mt-1 text-[11px] leading-4 text-slate-500 sm:text-xs">Bài đã thi</p>
            </div>
            <div className="rounded-2xl border border-white bg-white/85 p-3 text-center shadow-sm sm:p-4">
              <p className="text-xl font-bold text-sky-700 sm:text-2xl">{averageScore === null ? '—' : `${averageScore}%`}</p>
              <p className="mt-1 text-[11px] leading-4 text-slate-500 sm:text-xs">Điểm trung bình</p>
            </div>
            <div className="rounded-2xl border border-white bg-white/85 p-3 text-center shadow-sm sm:p-4">
              <p className="text-xl font-bold text-emerald-700 sm:text-2xl">{bestScore === null ? '—' : `${bestScore}%`}</p>
              <p className="mt-1 text-[11px] leading-4 text-slate-500 sm:text-xs">Điểm cao nhất</p>
            </div>
          </div>
        </section>

        {error && (
          <div role="alert" className="mb-6 flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-5 py-4 text-sm text-rose-800">
            <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" className="mt-0.5 h-5 w-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
            </svg>
            {error}
          </div>
        )}

        {loading && (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white py-14 shadow-sm">
            <div className="h-8 w-8 animate-spin rounded-full border-[3px] border-sky-100 border-t-sky-600" />
            <p className="mt-3 text-sm text-slate-500">Đang tải lịch sử thi...</p>
          </div>
        )}

        {!loading && !error && sessions.length === 0 && (
          <div className="rounded-3xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center shadow-sm sm:py-16">
            <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-sky-50 text-sky-600">
              <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" className="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            </div>
            <h2 className="text-lg font-bold text-slate-900">Chưa có bài thi nào</h2>
            <p className="mx-auto mt-2 max-w-sm text-sm leading-6 text-slate-500">
              Bắt đầu ôn tập để lưu lại kết quả và theo dõi tiến độ của bạn tại đây.
            </p>
            <button
              onClick={() => router.push('/')}
              className="mt-6 rounded-xl bg-gradient-to-r from-sky-600 to-cyan-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm shadow-sky-200 transition hover:from-sky-700 hover:to-cyan-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600"
            >
              Chọn văn bản ôn tập
            </button>
          </div>
        )}

        {!loading && !error && sessions.length > 0 && (
          <section aria-labelledby="history-list-title">
            <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
              <div>
                <h2 id="history-list-title" className="text-lg font-bold text-slate-900">Các bài thi gần đây</h2>
                <p className="mt-1 text-sm text-slate-500">Bài thi mới nhất được hiển thị trước.</p>
              </div>
            </div>

            <div className="space-y-4">
              {sessions.map((s) => {
                const scoreTone = s.score >= 80
                  ? { text: 'text-emerald-700', background: 'bg-emerald-50', border: 'border-emerald-200', bar: 'bg-emerald-500' }
                  : s.score >= 60
                    ? { text: 'text-amber-700', background: 'bg-amber-50', border: 'border-amber-200', bar: 'bg-amber-500' }
                    : { text: 'text-rose-700', background: 'bg-rose-50', border: 'border-rose-200', bar: 'bg-rose-500' }
                const scoreProgress = Math.min(100, Math.max(0, s.score))

                return (
                  <article key={s.id} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-sky-200 hover:shadow-md sm:p-6">
                    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                      <div className="flex min-w-0 items-start gap-3">
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-700">
                          <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.7}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                          </svg>
                        </div>
                        <div className="min-w-0 pt-0.5">
                          <p className="mb-1 text-xs font-medium uppercase tracking-wide text-slate-400">Văn bản luật</p>
                          <h3 className="break-words text-base font-semibold leading-6 text-slate-900">
                            {s.law_documents?.short_title || s.law_documents?.title || 'Không xác định'}
                          </h3>
                          {s.is_preview && (
                            <span className="mt-1 inline-flex rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800">
                              Luyện tập · không tính thành tích
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-3 sm:shrink-0">
                        <div className="min-w-0 flex-1 sm:text-right">
                          <p className="text-xs font-medium text-slate-500">Điểm số</p>
                          <p className={`text-2xl font-bold tabular-nums ${scoreTone.text}`}>{s.score}%</p>
                        </div>
                        <span className={`rounded-full border px-3 py-1 text-xs font-semibold ${scoreTone.background} ${scoreTone.border} ${scoreTone.text}`}>
                          {s.score >= 80 ? 'Tốt' : s.score >= 60 ? 'Khá' : 'Cần cố gắng'}
                        </span>
                      </div>
                    </div>

                    <div
                      className="mt-4 h-2 overflow-hidden rounded-full bg-slate-100"
                      role="progressbar"
                      aria-label={`Điểm số: ${s.score}%`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={scoreProgress}
                    >
                      <div className={`h-full rounded-full transition-all ${scoreTone.bar}`} style={{ width: `${scoreProgress}%` }} />
                    </div>

                    <div className="mt-4 grid grid-cols-3 gap-2 sm:gap-3">
                      <div className="rounded-xl border border-emerald-100 bg-emerald-50/70 px-3 py-2.5">
                        <p className="text-lg font-bold tabular-nums text-emerald-700">{s.correct_answers}</p>
                        <p className="text-xs text-emerald-800/80">Câu đúng</p>
                      </div>
                      <div className="rounded-xl border border-rose-100 bg-rose-50/70 px-3 py-2.5">
                        <p className="text-lg font-bold tabular-nums text-rose-700">{s.wrong_answers}</p>
                        <p className="text-xs text-rose-800/80">Câu sai</p>
                      </div>
                      <div className="rounded-xl border border-amber-100 bg-amber-50/70 px-3 py-2.5">
                        <p className="text-lg font-bold tabular-nums text-amber-700">{s.skipped_questions}</p>
                        <p className="text-xs text-amber-800/80">Bỏ qua</p>
                      </div>
                    </div>

                    <div className="mt-4 flex items-center gap-2 border-t border-slate-100 pt-4 text-xs text-slate-500">
                      <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 shrink-0 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                      </svg>
                      <span>
                        {s.completed_at
                          ? new Date(s.completed_at).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
                          : 'Chưa có thời gian hoàn thành'}
                      </span>
                    </div>
                  </article>
                )
              })}
            </div>
          </section>
        )}
      </main>
    </div>
  )
}

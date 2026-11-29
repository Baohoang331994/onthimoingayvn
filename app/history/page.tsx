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
          .select('id, started_at, completed_at, score, total_questions, correct_answers, wrong_answers, skipped_questions, law_documents(title, short_title)')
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

  if (checking) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-blue-500 via-cyan-500 to-blue-600">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-[3px] border-white/30 border-t-white rounded-full animate-spin" />
          <p className="text-white text-sm">Đang kiểm tra đăng nhập...</p>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col">
      {/* Navbar */}
      <nav className="sticky top-0 z-50 bg-white/80 backdrop-blur-md border-b border-gray-100 shadow-sm">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <button onClick={() => router.push('/')} className="flex items-center gap-2 text-gray-600 hover:text-gray-900 transition">
            <svg xmlns="http://www.w3.org/2000/svg" className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
            </svg>
            <span className="text-sm font-medium">Quay lại</span>
          </button>
          <h1 className="text-base font-bold text-gray-900">Lịch sử thi</h1>
          <div className="w-20" />
        </div>
      </nav>

      {/* Main */}
      <main className="flex-1 w-full max-w-4xl mx-auto px-4 sm:px-6 py-8">
        {error && (
          <div className="rounded-xl bg-red-50 border border-red-200 text-red-600 text-sm px-5 py-4 mb-6">
            {error}
          </div>
        )}

        {loading && (
          <div className="flex items-center justify-center py-16">
            <div className="w-6 h-6 border-2 border-blue-300 border-t-blue-600 rounded-full animate-spin" />
          </div>
        )}

        {!loading && !error && sessions.length === 0 && (
          <div className="text-center py-16">
            <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-gray-100 flex items-center justify-center">
              <svg xmlns="http://www.w3.org/2000/svg" className="w-8 h-8 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            </div>
            <p className="text-gray-500 text-sm">Chưa có bài thi nào được lưu.</p>
          </div>
        )}

        {/* Danh sách session */}
        <div className="space-y-4">
          {sessions.map((s) => (
            <div key={s.id} className="bg-white rounded-xl border border-gray-100 shadow-sm p-5">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-semibold text-gray-900">
                  {s.law_documents?.short_title || s.law_documents?.title || 'Không xác định'}
                </h3>
                <span className={`text-sm font-bold ${s.score >= 80 ? 'text-green-600' : s.score >= 60 ? 'text-yellow-600' : 'text-red-500'}`}>
                  {s.score}%
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-4 text-xs text-gray-500">
                <span>✓ {s.correct_answers} đúng</span>
                <span>✗ {s.wrong_answers} sai</span>
                <span>○ {s.skipped_questions} bỏ qua</span>
                <span className="text-gray-400">
                  {s.completed_at ? new Date(s.completed_at).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''}
                </span>
              </div>
            </div>
          ))}
        </div>
      </main>
    </div>
  )
}

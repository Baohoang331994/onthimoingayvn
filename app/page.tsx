'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import type { Session } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'

const QUESTIONS_PER_EXAM = 50

type LawDocument = {
  id: string
  code: string
  title: string
  short_title: string | null
}

type DocumentCard = {
  doc: LawDocument
  questionCount: number
  examCount: number
}

export default function Home() {
  const router = useRouter()
  const [session, setSession] = useState<Session | null>(null)
  const [checking, setChecking] = useState(true)
  const [documents, setDocuments] = useState<DocumentCard[]>([])
  const [totalQuestions, setTotalQuestions] = useState(0)
  const [totalExams, setTotalExams] = useState(0)
  const [loadError, setLoadError] = useState('')

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      if (!data.session) {
        router.replace('/login')
        return
      }
      setSession(data.session)
      setChecking(false)
    })

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, newSession) => {
      if (!newSession) {
        router.replace('/login')
        return
      }
      setSession(newSession)
    })

    return () => subscription.unsubscribe()
  }, [router])

  useEffect(() => {
    if (checking) return
    const loadDocuments = async () => {
      try {
        const { data: docRows, error } = await supabase
          .from('law_documents')
          .select('id, code, title, short_title')
          .order('code', { ascending: true })

        if (error) {
          setLoadError('Không tải được danh sách văn bản luật: ' + error.message)
          return
        }

        const docs = (docRows ?? []) as LawDocument[]

        // Đếm số câu hỏi theo từng văn bản (chỉ lấy 1 cột, không tải toàn bộ bảng)
        const countMap = new Map<string, number>()
        const { data: questionRows } = await supabase
          .from('questions')
          .select('law_document_id')
        if (questionRows) {
          for (const q of questionRows as { law_document_id: string }[]) {
            countMap.set(q.law_document_id, (countMap.get(q.law_document_id) ?? 0) + 1)
          }
        }

        // Số đề = ceil(số câu / 50) — khớp với logic chia đề bên trang exam
        const cards: DocumentCard[] = docs.map((doc) => {
          const questionCount = countMap.get(doc.id) ?? 0
          return {
            doc,
            questionCount,
            examCount: questionCount > 0 ? Math.ceil(questionCount / QUESTIONS_PER_EXAM) : 0,
          }
        })

        setDocuments(cards)
        setTotalQuestions(cards.reduce((sum, c) => sum + c.questionCount, 0))
        setTotalExams(cards.reduce((sum, c) => sum + c.examCount, 0))
      } catch (err) {
        console.error('Lỗi tải dữ liệu:', err)
        setLoadError('Đã xảy ra lỗi khi tải dữ liệu.')
      }
    }
    loadDocuments()
  }, [checking])

  const handleLogout = async () => {
    await supabase.auth.signOut()
    router.replace('/login')
  }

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
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Navbar */}
      <nav className="sticky top-0 z-50 bg-white/85 backdrop-blur-md border-b border-slate-200/70">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-500 via-cyan-500 to-blue-600 flex items-center justify-center shadow-sm shadow-blue-200">
              <svg xmlns="http://www.w3.org/2000/svg" className="w-5 h-5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.32.477 4.5 1.25m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.246 18 16.5 18c-1.746 0-3.332.477-4.5 1.25" />
              </svg>
            </div>
            <div>
              <h1 className="text-base font-bold text-slate-900 leading-tight">Ôn Thi Mỗi Ngày</h1>
              <p className="text-xs text-slate-400">Luật Viên chức</p>
            </div>
          </div>
          <div className="flex items-center gap-2.5">
            <span className="text-sm text-slate-500 hidden md:block max-w-[200px] truncate">{session?.user.email}</span>
            <a
              href="/history"
              className="rounded-lg border border-slate-200 px-3.5 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50 hover:border-slate-300 transition"
            >
              Lịch sử thi
            </a>
            <button
              onClick={handleLogout}
              className="rounded-lg border border-red-200 px-3.5 py-2 text-sm font-medium text-red-500 hover:bg-red-50 transition"
            >
              Đăng xuất
            </button>
          </div>
        </div>
      </nav>

      {/* Main */}
      <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 py-8">
        {/* Hero + stats */}
        <section className="rounded-2xl bg-gradient-to-r from-blue-500 via-cyan-500 to-blue-600 shadow-lg shadow-blue-200/60 p-6 sm:p-8 mb-8 text-white">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
            <div>
              <h2 className="text-xl sm:text-2xl font-bold">Chào mừng trở lại!</h2>
              <p className="text-blue-50 text-sm mt-1.5">Chọn một văn bản luật bên dưới để bắt đầu ôn tập hôm nay.</p>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div className="rounded-xl bg-white/15 border border-white/20 px-4 py-3 text-center min-w-[96px]">
                <p className="text-2xl font-bold">{documents.length}</p>
                <p className="text-[11px] text-blue-50 mt-0.5">Văn bản</p>
              </div>
              <div className="rounded-xl bg-white/15 border border-white/20 px-4 py-3 text-center min-w-[96px]">
                <p className="text-2xl font-bold">{totalQuestions}</p>
                <p className="text-[11px] text-blue-50 mt-0.5">Câu hỏi</p>
              </div>
              <div className="rounded-xl bg-white/15 border border-white/20 px-4 py-3 text-center min-w-[96px]">
                <p className="text-2xl font-bold">{totalExams}</p>
                <p className="text-[11px] text-blue-50 mt-0.5">Đề thi</p>
              </div>
            </div>
          </div>
        </section>

        {/* Section header */}
        <div className="flex items-center justify-between mb-5">
          <h3 className="text-lg font-semibold text-slate-800">Danh sách văn bản luật</h3>
          <span className="text-sm text-slate-400">{documents.length} văn bản</span>
        </div>

        {loadError && (
          <div className="rounded-xl bg-red-50 border border-red-200 text-red-600 text-sm px-5 py-4 mb-6">
            {loadError}
          </div>
        )}

        {!loadError && documents.length === 0 && (
          <div className="text-center py-16">
            <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-slate-100 flex items-center justify-center">
              <svg xmlns="http://www.w3.org/2000/svg" className="w-8 h-8 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.32.477 4.5 1.25m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.246 18 16.5 18c-1.746 0-3.332.477-4.5 1.25" />
              </svg>
            </div>
            <p className="text-slate-500 text-sm">Chưa có văn bản luật nào trong cơ sở dữ liệu.</p>
          </div>
        )}

        {/* Document cards */}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {documents.map((item) => (
            <div
              key={item.doc.id}
              className="group bg-white rounded-2xl border border-slate-200/70 shadow-sm hover:shadow-lg hover:border-blue-200 hover:-translate-y-0.5 transition-all duration-200 flex flex-col overflow-hidden"
            >
              <div className="h-1 bg-gradient-to-r from-blue-500 via-cyan-400 to-blue-600" />
              <div className="p-5 flex-1">
                <div className="flex items-start gap-3 mb-4">
                  <div className="w-11 h-11 shrink-0 rounded-xl bg-gradient-to-br from-blue-500 to-cyan-500 flex items-center justify-center shadow-sm shadow-blue-200">
                    <svg xmlns="http://www.w3.org/2000/svg" className="w-5 h-5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                    </svg>
                  </div>
                  <div className="min-w-0">
                    <span className="inline-block text-[11px] font-semibold text-blue-600 bg-blue-50 border border-blue-100 rounded-md px-2 py-0.5 mb-1.5">
                      {item.doc.code}
                    </span>
                    <h4 className="text-sm font-semibold text-slate-800 leading-snug line-clamp-2">
                      {item.doc.short_title || item.doc.title}
                    </h4>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div className="rounded-xl bg-slate-50 border border-slate-100 px-3 py-2.5 text-center">
                    <p className="text-lg font-bold text-slate-800">{item.questionCount}</p>
                    <p className="text-[11px] text-slate-500 mt-0.5">Câu hỏi</p>
                  </div>
                  <div className="rounded-xl bg-blue-50/70 border border-blue-100 px-3 py-2.5 text-center">
                    <p className="text-lg font-bold text-blue-600">{item.examCount}</p>
                    <p className="text-[11px] text-slate-500 mt-0.5">Đề thi</p>
                  </div>
                </div>
              </div>

              <div className="px-5 pb-5">
                <a
                  href={`/exam/${item.doc.id}`}
                  className="block w-full rounded-xl bg-gradient-to-r from-blue-500 via-cyan-500 to-blue-600 py-2.5 text-sm font-semibold text-white shadow-sm shadow-blue-200 hover:shadow-md hover:opacity-95 transition text-center"
                >
                  Bắt đầu ôn tập
                </a>
              </div>
            </div>
          ))}
        </div>
      </main>

      {/* Footer */}
      <footer className="border-t border-slate-200/70 bg-white py-6">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 text-center">
          <p className="text-xs text-slate-400">Ôn Thi Mỗi Ngày © 2026 — Ôn tập Luật Viên chức</p>
        </div>
      </footer>
    </div>
  )
}

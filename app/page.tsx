'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import type { Session } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'

const QUESTIONS_PER_EXAM = 50
const DOCUMENT_CARD_BORDER_COLORS = [
  'border-emerald-200/80 hover:border-emerald-300',
  'border-teal-200/80 hover:border-teal-300',
  'border-amber-200/80 hover:border-amber-300',
] as const
const LEADERBOARD_RANKS = [
  { medal: '🥇', label: 'Hạng nhất', nameClass: 'leaderboard-name-gold', rowClass: 'border-amber-200 bg-amber-50/80' },
  { medal: '🥈', label: 'Hạng nhì', nameClass: 'leaderboard-name-silver', rowClass: 'border-slate-200 bg-slate-50/80' },
  { medal: '🥉', label: 'Hạng ba', nameClass: 'leaderboard-name-bronze', rowClass: 'border-orange-200 bg-orange-50/80' },
] as const

function normalizeSearchText(value: string) {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
}

function splitGraphemes(value: string) {
  if (typeof Intl.Segmenter === 'function') {
    const segmenter = new Intl.Segmenter('vi', { granularity: 'grapheme' })
    return Array.from(segmenter.segment(value), ({ segment }) => segment)
  }
  return Array.from(value.normalize('NFC'))
}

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

type LeaderboardEntry = {
  id: string
  name: string
  averageScore: number
  bestScore: number
  examCount: number
}

type Announcement = {
  id: string
  title: string
  message: string
  target_user_id: string | null
}

function AnnouncementMessage({ message }: { message: string }) {
  const containerRef = useRef<HTMLDivElement>(null)
  const measurementRef = useRef<HTMLSpanElement>(null)
  const [shouldScroll, setShouldScroll] = useState(false)

  useEffect(() => {
    const container = containerRef.current
    const measurement = measurementRef.current
    if (!container || !measurement) return

    const updateOverflow = () => {
      const nextShouldScroll = measurement.scrollWidth > container.clientWidth + 1
      setShouldScroll((current) => current === nextShouldScroll ? current : nextShouldScroll)
    }

    updateOverflow()
    const observer = new ResizeObserver(updateOverflow)
    observer.observe(container)
    observer.observe(measurement)
    return () => observer.disconnect()
  }, [message])

  return (
    <div
      ref={containerRef}
      className={`relative mt-1 min-w-0 text-sm leading-relaxed text-sky-900 ${
        shouldScroll ? 'notice-marquee-container overflow-hidden' : ''
      }`}
    >
      {shouldScroll ? (
        <>
          <div className="notice-marquee-track inline-flex w-max">
            <span className="shrink-0 whitespace-nowrap pr-16">{message}</span>
            <span aria-hidden="true" className="shrink-0 whitespace-nowrap pr-16">{message}</span>
          </div>
          <span className="sr-only">{message}</span>
        </>
      ) : (
        <p className="whitespace-pre-line">{message}</p>
      )}
      <span
        ref={measurementRef}
        aria-hidden="true"
        className="pointer-events-none absolute left-0 top-0 invisible whitespace-nowrap"
      >
        {message}
      </span>
    </div>
  )
}

export default function Home() {
  const router = useRouter()
  const [session, setSession] = useState<Session | null>(null)
  const [checking, setChecking] = useState(true)
  const [documents, setDocuments] = useState<DocumentCard[]>([])
  const [totalQuestions, setTotalQuestions] = useState(0)
  const [totalExams, setTotalExams] = useState(0)
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([])
  const [leaderboardLoading, setLeaderboardLoading] = useState(true)
  const [leaderboardError, setLeaderboardError] = useState('')
  const [announcements, setAnnouncements] = useState<Announcement[]>([])
  const [announcementsLoading, setAnnouncementsLoading] = useState(true)
  const [announcementsError, setAnnouncementsError] = useState('')
  const [loadError, setLoadError] = useState('')
  const [searchTerm, setSearchTerm] = useState('')
  const [requestType, setRequestType] = useState<'feedback' | 'exam_request'>('feedback')
  const [requestLawId, setRequestLawId] = useState('')
  const [requestMessage, setRequestMessage] = useState('')
  const [requestError, setRequestError] = useState('')
  const [requestSent, setRequestSent] = useState(false)
  const [sendingRequest, setSendingRequest] = useState(false)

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
        const { data: docRows, error: documentError } = await supabase
          .from('law_documents')
          .select('id, code, title, short_title')
          .order('code', { ascending: true })

        if (documentError) {
          setLoadError('Không tải được danh sách văn bản luật: ' + documentError.message)
          return
        }

        const docs = (docRows ?? []) as LawDocument[]

        const cards = await Promise.all(
          docs.map(async (doc): Promise<DocumentCard> => {
            const { count, error: countError } = await supabase
              .from('questions')
              .select('id', { count: 'exact', head: true })
              .eq('law_document_id', doc.id)

            if (countError) {
              throw new Error(`Không đếm được câu hỏi của ${doc.code}: ${countError.message}`)
            }
            if (count === null) {
              throw new Error(`Không nhận được số lượng câu hỏi của ${doc.code}.`)
            }

            return {
              doc,
              questionCount: count,
              examCount: count > 0 ? Math.ceil(count / QUESTIONS_PER_EXAM) : 0,
            }
          }),
        )

        setDocuments(cards)
        setTotalQuestions(cards.reduce((sum, c) => sum + c.questionCount, 0))
        setTotalExams(cards.reduce((sum, c) => sum + c.examCount, 0))
      } catch (err) {
        console.error('Lỗi tải dữ liệu:', err)
        setLoadError(
          err instanceof Error ? err.message : 'Đã xảy ra lỗi khi tải dữ liệu.',
        )
      }
    }
    loadDocuments()
  }, [checking])

  useEffect(() => {
    if (!session) return

    let active = true
    const loadLeaderboard = async () => {
      setLeaderboardLoading(true)
      setLeaderboardError('')
      try {
        const { data, error } = await supabase.rpc('get_top_exam_leaderboard')
        if (error) throw error

        const entries: LeaderboardEntry[] = (data ?? [])
          .map((entry: {
            user_id: string
            display_name: string
            average_score: number | string
            best_score: number | string
            exam_count: number | string
          }) => ({
            id: entry.user_id,
            name: entry.display_name,
            averageScore: Number(entry.average_score),
            bestScore: Number(entry.best_score),
            examCount: Number(entry.exam_count),
          }))
          .filter((entry: LeaderboardEntry) =>
            Number.isFinite(entry.averageScore)
            && Number.isFinite(entry.bestScore)
            && Number.isFinite(entry.examCount),
          )

        if (active) setLeaderboard(entries)
      } catch (err) {
        console.error('Lỗi tải bảng xếp hạng:', err)
        if (active) {
          setLeaderboardError(
            err instanceof Error
              ? `Không tải được bảng xếp hạng: ${err.message}`
              : 'Đã xảy ra lỗi khi tải bảng xếp hạng.',
          )
        }
      } finally {
        if (active) setLeaderboardLoading(false)
      }
    }

    loadLeaderboard()
    return () => {
      active = false
    }
  }, [session])

  useEffect(() => {
    if (!session) return

    let active = true
    const loadAnnouncements = async () => {
      setAnnouncementsLoading(true)
      setAnnouncementsError('')
      try {
        const { data, error } = await supabase
          .from('announcements')
          .select('id, title, message, target_user_id')
          .eq('is_active', true)
          .order('created_at', { ascending: false })

        if (error) throw error
        if (active) setAnnouncements((data ?? []) as Announcement[])
      } catch (err) {
        console.error('Lỗi tải thông báo:', err)
        if (active) {
          setAnnouncementsError(
            err instanceof Error
              ? `Không tải được thông báo: ${err.message}`
              : 'Đã xảy ra lỗi khi tải thông báo.',
          )
        }
      } finally {
        if (active) setAnnouncementsLoading(false)
      }
    }

    loadAnnouncements()
    return () => {
      active = false
    }
  }, [session])

  const handleLogout = async () => {
    await supabase.auth.signOut()
    router.replace('/login')
  }

  const handleRequestSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setRequestError('')
    setRequestSent(false)

    const message = requestMessage.trim()
    if (!session || message.length < 10) {
      setRequestError('Vui lòng nhập nội dung ít nhất 10 kí tự.')
      return
    }

    setSendingRequest(true)
    try {
      const { error } = await supabase.from('user_requests').insert({
        user_id: session.user.id,
        request_type: requestType,
        law_document_id: requestLawId || null,
        message,
      })

      if (error) throw error

      setRequestSent(true)
      setRequestMessage('')
      setRequestLawId('')
    } catch (err) {
      console.error('Lỗi gửi yêu cầu:', err)
      setRequestError(
        err instanceof Error
          ? `Không gửi được yêu cầu: ${err.message}`
          : 'Đã xảy ra lỗi khi gửi yêu cầu.',
      )
    } finally {
      setSendingRequest(false)
    }
  }

  const normalizedSearchTerm = normalizeSearchText(searchTerm.trim())
  const visibleDocuments = documents.filter(({ doc }) =>
    [doc.code, doc.title, doc.short_title ?? ''].some((value) =>
      normalizeSearchText(value).includes(normalizedSearchTerm),
    ),
  )

  if (checking) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-emerald-50 via-white to-teal-50">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-[3px] border-emerald-100 border-t-emerald-600 rounded-full animate-spin" />
          <p className="text-slate-600 text-sm">Đang kiểm tra đăng nhập...</p>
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
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-500 flex items-center justify-center shadow-sm shadow-emerald-200">
              <svg xmlns="http://www.w3.org/2000/svg" className="w-5 h-5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.32.477 4.5 1.25m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.246 18 16.5 18c-1.746 0-3.332.477-4.5 1.25" />
              </svg>
            </div>
            <div className="min-w-0">
              <h1 className="max-w-[118px] truncate text-sm font-bold leading-tight text-slate-900 sm:max-w-none sm:text-base">Ôn Thi Mỗi Ngày</h1>
              <p className="hidden text-xs text-slate-500 sm:block">Web dành cho công chức, viên chức</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
            <span className="text-sm text-slate-500 hidden md:block max-w-[200px] truncate">{session?.user.email}</span>
            <a
              href="/history"
              aria-label="Lịch sử thi"
              title="Lịch sử thi"
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-2.5 py-2 text-sm font-medium text-slate-600 transition hover:border-slate-300 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 sm:px-3.5"
            >
              <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <span className="hidden sm:inline">Lịch sử thi</span>
            </a>
            <button
              onClick={handleLogout}
              aria-label="Đăng xuất"
              title="Đăng xuất"
              className="inline-flex items-center gap-2 rounded-lg border border-rose-200 px-2.5 py-2 text-sm font-medium text-rose-700 transition hover:bg-rose-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 sm:px-3.5"
            >
              <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 9V5.25A2.25 2.25 0 0013.5 3h-6A2.25 2.25 0 005.25 5.25v13.5A2.25 2.25 0 007.5 21h6a2.25 2.25 0 002.25-2.25V15m3-3H9m0 0l3-3m-3 3l3 3" />
              </svg>
              <span className="hidden sm:inline">Đăng xuất</span>
            </button>
          </div>
        </div>
      </nav>

      <section aria-label="Thông báo" className="mx-auto mt-5 w-full max-w-6xl px-4 sm:px-6">
        <div className="flex items-start gap-3 rounded-2xl border border-sky-200 bg-sky-50 px-4 py-4 shadow-sm sm:px-5">
          <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-sky-100 text-sky-700">
            <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M14.857 17H9.143m9.714-2V11a6.857 6.857 0 00-13.714 0v4l-1.714 2h17.142l-1.714-2zM10 20h4" />
            </svg>
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold text-sky-950">Thông báo</h2>
            {announcementsLoading ? (
              <p className="mt-1 text-sm text-sky-800">Đang tải thông báo...</p>
            ) : announcementsError ? (
              <p role="alert" className="mt-1 text-sm text-rose-700">{announcementsError}</p>
            ) : announcements.length === 0 ? (
              <p className="mt-1 text-sm text-sky-800">Hiện chưa có thông báo mới.</p>
            ) : (
              <ul className="mt-2 space-y-3">
                {announcements.map((announcement) => (
                  <li key={announcement.id} className="border-t border-sky-200/80 pt-3 first:border-t-0 first:pt-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-semibold text-sky-950">{announcement.title}</h3>
                      <span className="rounded-full bg-white/80 px-2 py-0.5 text-xs font-medium text-sky-700">
                        {announcement.target_user_id ? 'Thông báo riêng' : 'Thông báo chung'}
                      </span>
                    </div>
                    <AnnouncementMessage message={announcement.message} />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </section>

      {/* Main */}
      <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 py-8">
        {/* Hero + stats */}
        <section className="mb-8 rounded-3xl border border-emerald-100 bg-gradient-to-br from-emerald-50 via-white to-teal-50 p-5 shadow-sm sm:p-7">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
            <div className="min-w-0 flex-1">
              <h2 className="text-xl font-bold text-slate-900 sm:text-2xl">Chào mừng trở lại!</h2>
              <p className="mt-1.5 text-sm text-slate-600">Chọn một văn bản luật bên dưới để bắt đầu ôn tập hôm nay.</p>
              <section aria-labelledby="leaderboard-title" className="mt-5 max-w-xl rounded-2xl border border-amber-200/80 bg-white/80 p-4 shadow-sm">
                <h3 id="leaderboard-title" className="text-sm font-bold text-slate-800">🏆 Bảng xếp hạng</h3>
                {leaderboardLoading ? (
                  <p className="mt-3 text-sm text-slate-500">Đang tải bảng xếp hạng...</p>
                ) : leaderboardError ? (
                  <div role="alert" className="mt-3 text-sm text-rose-700">
                    <p>{leaderboardError}</p>
                    <p className="mt-1 text-xs text-rose-600">Kiểm tra hàm bảng xếp hạng đã được tạo trong Supabase bằng tệp leaderboard.sql.</p>
                  </div>
                ) : leaderboard.length === 0 ? (
                  <p className="mt-3 text-sm text-slate-500">Chưa có kết quả thi để xếp hạng.</p>
                ) : (
                  <ol className="mt-3 grid gap-2 sm:grid-cols-3">
                    {leaderboard.map((entry, index) => {
                      const rank = LEADERBOARD_RANKS[index]
                      return (
                        <li key={entry.id} className={`min-w-0 rounded-xl border px-3 py-2 ${rank.rowClass}`}>
                          <div className="flex min-w-0 items-center gap-2">
                            <span aria-label={rank.label} title={rank.label} className="shrink-0 text-xl leading-none">{rank.medal}</span>
                            <span className="min-w-0 flex-1 truncate text-sm font-extrabold" title={entry.name}>
                              <span className="sr-only">{entry.name}</span>
                              <span aria-hidden="true">
                                {splitGraphemes(entry.name).map((letter, letterIndex) => (
                                  <span
                                    key={`${letter}-${letterIndex}`}
                                    className={`leaderboard-name-letter ${rank.nameClass}`}
                                    style={{ animationDelay: `${(letterIndex % 14) * 45}ms` }}
                                  >
                                    {letter === ' ' ? '\u00a0' : letter}
                                  </span>
                                ))}
                              </span>
                            </span>
                            <span
                              className="shrink-0 rounded-full bg-white px-2 py-1 text-xs font-bold text-emerald-700"
                              title="Điểm trung bình"
                            >
                              {Math.round(entry.averageScore)}%
                            </span>
                          </div>
                          <p className="mt-1.5 pl-7 text-[11px] text-slate-600">
                            {entry.examCount} bài thi <span aria-hidden="true">•</span> Cao nhất {Math.round(entry.bestScore)}%
                          </p>
                        </li>
                      )
                    })}
                  </ol>
                )}
              </section>
            </div>
            <div className="grid grid-cols-3 gap-2 sm:gap-3">
              <div className="min-w-0 rounded-xl border border-white bg-white/85 px-2 py-2.5 text-center shadow-sm sm:px-4 sm:py-3">
                <p className="text-xl font-bold text-slate-900 sm:text-2xl">{documents.length}</p>
                <p className="mt-0.5 text-[10px] leading-tight text-slate-500 sm:text-[11px]">Văn bản</p>
              </div>
              <div className="min-w-0 rounded-xl border border-white bg-white/85 px-2 py-2.5 text-center shadow-sm sm:px-4 sm:py-3">
                <p className="text-xl font-bold text-slate-900 sm:text-2xl">{totalQuestions}</p>
                <p className="mt-0.5 text-[10px] leading-tight text-slate-500 sm:text-[11px]">Câu hỏi</p>
              </div>
              <div className="min-w-0 rounded-xl border border-white bg-white/85 px-2 py-2.5 text-center shadow-sm sm:px-4 sm:py-3">
                <p className="text-xl font-bold text-slate-900 sm:text-2xl">{totalExams}</p>
                <p className="mt-0.5 text-[10px] leading-tight text-slate-500 sm:text-[11px]">Đề thi</p>
              </div>
            </div>
          </div>
        </section>

        <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center justify-between gap-3 sm:justify-start">
            <h3 className="text-lg font-semibold text-slate-800">Danh sách văn bản luật</h3>
            <span className="shrink-0 text-xs text-slate-500 sm:text-sm">
              {visibleDocuments.length === documents.length
                ? `${documents.length} văn bản`
                : `${visibleDocuments.length}/${documents.length} văn bản`}
            </span>
          </div>
          {documents.length > 0 && (
            <label className="relative block sm:w-80">
              <span className="sr-only">Tìm văn bản theo tên hoặc mã số</span>
              <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.2-5.2m1.7-5.3a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
              <input
                type="search"
                value={searchTerm}
                onChange={(event) => setSearchTerm(event.target.value)}
                placeholder="Tìm văn bản, nghị định, mã số..."
                className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-10 pr-4 text-sm text-slate-800 placeholder:text-slate-400 shadow-sm outline-none transition focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100"
              />
            </label>
          )}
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

        {documents.length > 0 && visibleDocuments.length === 0 && (
          <div className="rounded-2xl border border-slate-200 bg-white px-5 py-10 text-center shadow-sm">
            <p className="font-semibold text-slate-800">Không tìm thấy văn bản phù hợp</p>
            <p className="mt-1 text-sm text-slate-500">Thử nhập tên khác hoặc mã số văn bản.</p>
            <button
              onClick={() => setSearchTerm('')}
              className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm font-medium text-emerald-800 transition hover:bg-emerald-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
            >
              Xóa tìm kiếm
            </button>
          </div>
        )}

        {visibleDocuments.length > 0 && (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {visibleDocuments.map((item, index) => {
              const isUnavailable = item.questionCount === 0 || item.examCount === 0

              return (
                <div
                  key={item.doc.id}
                  aria-disabled={isUnavailable}
                  className={`group rounded-2xl border flex flex-col overflow-hidden transition-all duration-200 ${
                    isUnavailable
                      ? 'cursor-not-allowed border-slate-200 bg-slate-100 shadow-none opacity-70'
                      : `bg-white shadow-sm hover:shadow-lg hover:-translate-y-0.5 ${DOCUMENT_CARD_BORDER_COLORS[index % DOCUMENT_CARD_BORDER_COLORS.length]}`
                  }`}
                >
                  <div className="p-5 flex-1">
                    <div className="flex items-start gap-3 mb-4">
                      <div className={`w-11 h-11 shrink-0 rounded-xl flex items-center justify-center ${
                        isUnavailable
                          ? 'bg-slate-300'
                          : 'bg-gradient-to-br from-emerald-500 to-teal-500 shadow-sm shadow-emerald-200'
                      }`}>
                        <svg xmlns="http://www.w3.org/2000/svg" className={`w-5 h-5 ${isUnavailable ? 'text-slate-500' : 'text-white'}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                        </svg>
                      </div>
                      <div className="min-w-0">
                        <span className={`mb-1.5 inline-block rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                          isUnavailable
                            ? 'border-slate-200 bg-slate-200/70 text-slate-500'
                            : 'border-emerald-100 bg-emerald-50 text-emerald-700'
                        }`}>
                          {item.doc.code}
                        </span>
                        <h4 className={`break-words text-sm font-semibold leading-snug ${isUnavailable ? 'text-slate-500' : 'text-slate-800'}`}>
                          {item.doc.short_title || item.doc.title}
                        </h4>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5">
                      <div className={`rounded-xl border px-3 py-2.5 text-center ${
                        isUnavailable ? 'border-slate-200 bg-slate-200/60' : 'border-slate-100 bg-slate-50'
                      }`}>
                        <p className={`text-lg font-bold ${isUnavailable ? 'text-slate-500' : 'text-slate-800'}`}>{item.questionCount}</p>
                        <p className="text-[11px] text-slate-500 mt-0.5">Câu hỏi</p>
                      </div>
                      <div className={`rounded-xl border px-3 py-2.5 text-center ${
                        isUnavailable ? 'border-slate-200 bg-slate-200/60' : 'border-teal-100 bg-teal-50/70'
                      }`}>
                        <p className={`text-lg font-bold ${isUnavailable ? 'text-slate-500' : 'text-teal-700'}`}>{item.examCount}</p>
                        <p className="text-[11px] text-slate-500 mt-0.5">Đề thi</p>
                      </div>
                    </div>
                  </div>

                  <div className="px-5 pb-5">
                    {isUnavailable ? (
                      <span
                        aria-label={`${item.doc.short_title || item.doc.title} chưa có câu hỏi và đề thi`}
                        className="block w-full cursor-not-allowed rounded-xl border border-slate-200 bg-slate-200 py-2.5 text-center text-sm font-semibold text-slate-500"
                      >
                        Chưa có câu hỏi và đề thi
                      </span>
                    ) : (
                      <a
                        href={`/exam/${item.doc.id}`}
                        className="block w-full rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 py-2.5 text-center text-sm font-semibold text-white shadow-sm shadow-emerald-200 transition hover:from-emerald-700 hover:to-teal-700 hover:shadow-md"
                      >
                        Bắt đầu ôn tập
                      </a>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}

        <section className="mt-10 rounded-2xl border border-teal-100 bg-gradient-to-br from-teal-50/80 via-white to-emerald-50/70 p-5 shadow-sm sm:p-7">
          <div className="mb-5">
            <h3 className="text-lg font-semibold text-slate-800">Gửi phản ánh hoặc yêu cầu</h3>
            <p className="mt-1 text-sm text-slate-600">
              Góp ý nội dung hoặc đề xuất tạo thêm đề thi. Yêu cầu sẽ được lưu để quản trị viên xem xét.
            </p>
          </div>

          {requestSent && (
            <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
              Đã gửi yêu cầu thành công. Cảm ơn bạn đã đóng góp!
            </p>
          )}
          {requestError && (
            <p role="alert" className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
              {requestError}
            </p>
          )}

          <form onSubmit={handleRequestSubmit} className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm font-medium text-slate-700">
              Loại yêu cầu
              <select
                value={requestType}
                onChange={(event) =>
                  setRequestType(event.target.value === 'exam_request' ? 'exam_request' : 'feedback')
                }
                className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-slate-800 outline-none transition focus:border-teal-400 focus:ring-2 focus:ring-teal-100"
              >
                <option value="feedback">Phản ánh / góp ý</option>
                <option value="exam_request">Yêu cầu tạo thêm đề</option>
              </select>
            </label>

            <label className="block text-sm font-medium text-slate-700">
              Văn bản liên quan (không bắt buộc)
              <select
                value={requestLawId}
                onChange={(event) => setRequestLawId(event.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-slate-800 outline-none transition focus:border-teal-400 focus:ring-2 focus:ring-teal-100"
              >
                <option value="">Không chọn văn bản</option>
                {documents.map(({ doc }) => (
                  <option key={doc.id} value={doc.id}>
                    {doc.code} — {doc.short_title || doc.title}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-sm font-medium text-slate-700 sm:col-span-2">
              Nội dung
              <textarea
                required
                minLength={10}
                maxLength={3000}
                rows={4}
                value={requestMessage}
                onChange={(event) => setRequestMessage(event.target.value)}
                placeholder="Mô tả phản ánh hoặc đề thi bạn muốn được bổ sung..."
                className="mt-1.5 w-full resize-y rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-teal-400 focus:ring-2 focus:ring-teal-100"
              />
              <span className="mt-1 block text-right text-xs font-normal text-slate-500">
                {requestMessage.length}/3000
              </span>
            </label>

            <div className="sm:col-span-2">
              <button
                type="submit"
                disabled={sendingRequest}
                className="rounded-lg bg-gradient-to-r from-emerald-600 to-teal-700 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:from-emerald-700 hover:to-teal-800 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {sendingRequest ? 'Đang gửi...' : 'Gửi yêu cầu'}
              </button>
            </div>
          </form>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-slate-200/70 bg-white py-6">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 text-center">
          <p className="text-xs text-slate-400">Ôn Thi Mỗi Ngày © 2026 — Ôn tập Luật, Nghị định, Thông tư</p>
        </div>
      </footer>
    </div>
  )
}

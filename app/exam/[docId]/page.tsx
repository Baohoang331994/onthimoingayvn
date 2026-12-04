'use client'

import { Suspense, useCallback, useEffect, useState, useRef } from 'react'
import { useParams, useRouter } from 'next/navigation'
import type { Session } from '@supabase/supabase-js'
import { supabase } from '../../../lib/supabase'

type Question = {
  id: number
  question_text: string
  option_a: string
  option_b: string
  option_c: string
  option_d: string
  correct_answer: string
  explanation: string | null
}

type ExamPhase = 'setup' | 'exam' | 'result'

type Selection = { type: 'exam'; index: number } | { type: 'random' } | null

type AnswerLetter = 'A' | 'B' | 'C' | 'D'
type OptionKey = `option_${Lowercase<AnswerLetter>}`
type ExamQuestion = Question & { originalAnswerByLetter: Record<AnswerLetter, AnswerLetter> }
type QuestionReportType = 'wrong_answer' | 'question_error' | 'unclear' | 'other'

const ANSWER_LETTERS: AnswerLetter[] = ['A', 'B', 'C', 'D']
const QUESTIONS_PER_EXAM = 50
const TIME_PER_QUESTION = 60 // giây
const QUESTION_PAGE_SIZE = 1000

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

function getOptionText(question: Question, letter: AnswerLetter): string {
  return question[`option_${letter.toLowerCase()}` as OptionKey]
}

function shuffleQuestionOptions(question: Question): ExamQuestion {
  const shuffledOptions = shuffle(
    ANSWER_LETTERS.map((originalLetter) => ({
      originalLetter,
      text: getOptionText(question, originalLetter),
    })),
  )

  if (shuffledOptions.every((option, index) => option.originalLetter === ANSWER_LETTERS[index])) {
    ;[shuffledOptions[0], shuffledOptions[1]] = [shuffledOptions[1], shuffledOptions[0]]
  }

  const shuffledQuestion: ExamQuestion = {
    ...question,
    originalAnswerByLetter: { A: 'A', B: 'B', C: 'C', D: 'D' },
  }

  shuffledOptions.forEach((option, index) => {
    const letter = ANSWER_LETTERS[index]
    shuffledQuestion[`option_${letter.toLowerCase()}` as OptionKey] = option.text
    shuffledQuestion.originalAnswerByLetter[letter] = option.originalLetter
    if (option.originalLetter === question.correct_answer) {
      shuffledQuestion.correct_answer = letter
    }
  })

  return shuffledQuestion
}

type ExamInfo = {
  index: number
  startQuestion: number
  endQuestion: number
  baseCount: number
  isPartial: boolean
}

// Chia đề: Đề 1 = câu 1-50, Đề 2 = câu 51-100, ...
// Đề cuối nếu thiếu 50 câu sẽ được bù bằng câu ngẫu nhiên (Phương án A)
function buildExams(total: number): ExamInfo[] {
  const examCount = Math.max(1, Math.ceil(total / QUESTIONS_PER_EXAM))
  return Array.from({ length: examCount }, (_, i) => {
    const start = i * QUESTIONS_PER_EXAM
    const end = Math.min(start + QUESTIONS_PER_EXAM, total)
    return {
      index: i,
      startQuestion: start + 1,
      endQuestion: end,
      baseCount: end - start,
      isPartial: end - start < QUESTIONS_PER_EXAM && total > QUESTIONS_PER_EXAM,
    }
  })
}

function ExamContent() {
  const params = useParams()
  const router = useRouter()
  const docId = params.docId as string

  const [phase, setPhase] = useState<ExamPhase>('setup')
  const [selection, setSelection] = useState<Selection>(null)
  const [allQuestions, setAllQuestions] = useState<Question[]>([])
  const [examQuestions, setExamQuestions] = useState<ExamQuestion[]>([])
  const [loading, setLoading] = useState(true)
  const [docTitle, setDocTitle] = useState('')
  const [loadError, setLoadError] = useState('')

  // Trạng thái làm bài
  const [currentIndex, setCurrentIndex] = useState(0)
  const [answers, setAnswers] = useState<Map<number, AnswerLetter>>(new Map())
  const [timeLeft, setTimeLeft] = useState(0)
  const [startTime, setStartTime] = useState(0)
  const [endTime, setEndTime] = useState(0)
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const [submitted, setSubmitted] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [previewMode, setPreviewMode] = useState(false)
  const [showPreviewNotice, setShowPreviewNotice] = useState(false)
  const [previewedQuestionIds, setPreviewedQuestionIds] = useState<Set<number>>(new Set())
  const [savedExamSessionId, setSavedExamSessionId] = useState<number | null>(null)
  const [reportQuestionId, setReportQuestionId] = useState<number | null>(null)
  const [reportType, setReportType] = useState<QuestionReportType>('wrong_answer')
  const [reportDetails, setReportDetails] = useState('')
  const [reportingQuestion, setReportingQuestion] = useState(false)
  const [reportError, setReportError] = useState('')
  const [reportSuccess, setReportSuccess] = useState(false)
  const [reportedQuestionIds, setReportedQuestionIds] = useState<Set<number>>(new Set())
  const remainingTimeRef = useRef(0)
  const hasSubmittedRef = useRef(false)
  const submitRef = useRef<() => void>(() => {})

  // Auth
  const [session, setSession] = useState<Session | null>(null)

  // Kiểm tra đăng nhập
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      if (!data.session) {
        router.replace('/login')
        return
      }
      setSession(data.session)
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

  // Tải dữ liệu
  useEffect(() => {
    if (!docId) return
    const load = async () => {
      setLoading(true)
      setLoadError('')
      try {
        const { data: doc, error: docError } = await supabase
          .from('law_documents')
          .select('title, short_title, premium_only')
          .eq('id', docId)
          .single()
        if (docError) {
          throw new Error('Không tải được văn bản: ' + docError.message)
        }
        if (doc) setDocTitle(doc.short_title || doc.title)

        if (doc?.premium_only) {
          const { data: isPremium, error: premiumError } = await supabase.rpc('is_current_user_premium')
          if (premiumError) {
            throw new Error('Không xác minh được quyền Premium: ' + premiumError.message)
          }
          if (!isPremium) {
            throw new Error('Văn bản này chỉ dành cho tài khoản Premium.')
          }
        }

        const { count, error: countError } = await supabase
          .from('questions')
          .select('id', { count: 'exact', head: true })
          .eq('law_document_id', docId)

        if (countError) {
          throw new Error('Không đếm được câu hỏi: ' + countError.message)
        }
        if (count === null) {
          throw new Error('Không nhận được số lượng câu hỏi.')
        }

        const questions: Question[] = []
        for (let from = 0; from < count; from += QUESTION_PAGE_SIZE) {
          const { data, error } = await supabase
            .from('questions')
            .select('id, question_text, option_a, option_b, option_c, option_d, correct_answer, explanation')
            .eq('law_document_id', docId)
            .order('id', { ascending: true })
            .range(from, Math.min(from + QUESTION_PAGE_SIZE - 1, count - 1))

          if (error) {
            throw new Error('Lỗi tải câu hỏi: ' + error.message)
          }
          if (!data?.length) {
            throw new Error('Dữ liệu câu hỏi thay đổi trong lúc tải. Vui lòng tải lại trang.')
          }
          questions.push(...(data as Question[]))
        }

        setAllQuestions(questions)
      } catch (err) {
        console.error('Lỗi tải dữ liệu:', err)
        setLoadError(err instanceof Error ? err.message : 'Đã xảy ra lỗi khi tải dữ liệu.')
      } finally {
        setLoading(false)
      }
    }
    load()
  }, [docId])

  // Đếm thời gian
  useEffect(() => {
    if (phase !== 'exam') return
    timerRef.current = setInterval(() => {
      remainingTimeRef.current = Math.max(remainingTimeRef.current - 1, 0)
      setTimeLeft(remainingTimeRef.current)
      if (remainingTimeRef.current === 0) submitRef.current()
    }, 1000)
    return () => {
      if (timerRef.current) clearInterval(timerRef.current)
    }
  }, [phase])

  const totalAvailable = allQuestions.length
  const exams = buildExams(totalAvailable)
  const questionsPerRun = Math.min(QUESTIONS_PER_EXAM, totalAvailable)

  const startExam = () => {
    if (!selection || totalAvailable === 0) return
    let selected: Question[]

    if (selection.type === 'random') {
      selected = shuffle(allQuestions).slice(0, QUESTIONS_PER_EXAM)
    } else {
      const start = selection.index * QUESTIONS_PER_EXAM
      const base = allQuestions.slice(start, start + QUESTIONS_PER_EXAM)
      const missing = QUESTIONS_PER_EXAM - base.length
      if (missing > 0) {
        const baseIds = new Set(base.map((q) => q.id))
        const pool = shuffle(allQuestions.filter((q) => !baseIds.has(q.id)))
        selected = [...base, ...pool.slice(0, missing)]
      } else {
        selected = base
      }
    }

    setExamQuestions(selected.map(shuffleQuestionOptions))
    setAnswers(new Map())
    setCurrentIndex(0)
    remainingTimeRef.current = selected.length * TIME_PER_QUESTION
    setTimeLeft(remainingTimeRef.current)
    setStartTime(Date.now())
    setEndTime(0)
    setSubmitted(false)
    hasSubmittedRef.current = false
    setSaveError('')
    setPreviewedQuestionIds(new Set())
    setSavedExamSessionId(null)
    setReportQuestionId(null)
    setReportDetails('')
    setReportError('')
    setReportSuccess(false)
    setReportedQuestionIds(new Set())
    setPhase('exam')
  }

  const handleStartExam = () => {
    if (!selection || totalAvailable === 0) return
    if (previewMode) {
      setShowPreviewNotice(true)
      return
    }
    startExam()
  }

  // Nộp bài + lưu kết quả vào DB
  const handleSubmit = useCallback(async () => {
    if (hasSubmittedRef.current) return
    hasSubmittedRef.current = true
    if (timerRef.current) clearInterval(timerRef.current)
    const now = Date.now()
    setEndTime(now)
    setSubmitted(true)
    setPhase('result')
    setSaveError('')

    // Lưu kết quả vào Supabase
    if (!session) {
      setSaveError('Phiên đăng nhập không còn hoạt động. Kết quả chưa được lưu vào lịch sử.')
      return
    }
    if (!docId || examQuestions.length === 0) {
      setSaveError('Không thể lưu bài thi do thiếu dữ liệu. Kết quả chỉ còn trên màn hình này.')
      return
    }
    setSaving(true)
    let sessionSaved = false
    try {
      const correct = examQuestions.filter((q) => answers.get(q.id) === q.correct_answer).length
      const wrong = examQuestions.filter((q) => answers.has(q.id) && answers.get(q.id) !== q.correct_answer).length
      const skipped = examQuestions.length - answers.size
      const score = Math.round((correct / examQuestions.length) * 100)

      const { data: sessionRow, error: sessionErr } = await supabase
        .from('exam_sessions')
        .insert({
          user_id: session.user.id,
          law_document_id: docId,
          exam_number: selection?.type === 'exam' ? selection.index + 1 : null,
          started_at: startTime > 0 ? new Date(startTime).toISOString() : undefined,
          completed_at: new Date(now).toISOString(),
          score,
          total_questions: examQuestions.length,
          correct_answers: correct,
          wrong_answers: wrong,
          skipped_questions: skipped,
          is_preview: previewMode,
        })
        .select('id')
        .single()

      if (sessionErr) throw sessionErr
      if (!sessionRow) throw new Error('Không nhận được mã bài thi đã lưu.')
      sessionSaved = true
      setSavedExamSessionId(sessionRow.id)

      const answerRows = examQuestions.map((q) => {
        const selectedAnswer = answers.get(q.id)
        return {
          session_id: sessionRow.id,
          question_id: q.id,
          selected_answer: selectedAnswer ? q.originalAnswerByLetter[selectedAnswer] : null,
          is_correct: selectedAnswer === q.correct_answer,
        }
      })
      const { error: answersError } = await supabase.from('exam_answers').insert(answerRows)
      if (answersError) throw answersError
    } catch (err) {
      console.error('Lỗi lưu kết quả:', err)
      setSaveError(
        sessionSaved
          ? 'Điểm đã được lưu, nhưng không lưu được chi tiết câu trả lời.'
          : 'Không lưu được kết quả vào lịch sử. Kết quả hiện chỉ còn trên màn hình này.',
      )
    } finally {
      setSaving(false)
    }
  }, [answers, docId, examQuestions, previewMode, selection, session, startTime])

  useEffect(() => {
    submitRef.current = () => { void handleSubmit() }
  }, [handleSubmit])

  const selectAnswer = (questionId: number, answer: AnswerLetter) => {
    setAnswers((prev) => {
      const next = new Map(prev)
      next.set(questionId, answer)
      return next
    })
  }

  const submitQuestionReport = async (question: ExamQuestion, selectedAnswer: AnswerLetter | null) => {
    if (!reportDetails.trim()) {
      setReportError('Vui lòng nhập nội dung báo cáo trước khi gửi.')
      return
    }
    if (!session) {
      setReportError('Phiên đăng nhập không còn hoạt động. Vui lòng đăng nhập lại để gửi báo cáo.')
      return
    }
    const expectedAnswer = question.originalAnswerByLetter[question.correct_answer as AnswerLetter]
    if (!expectedAnswer) {
      setReportError('Không xác định được đáp án hiện tại của câu này. Vui lòng thử lại sau.')
      return
    }

    setReportingQuestion(true)
    setReportError('')
    try {
      const { error } = await supabase.from('question_reports').insert({
        user_id: session.user.id,
        law_document_id: docId,
        law_document_title: docTitle,
        question_id: question.id,
        question_text: question.question_text,
        exam_session_id: savedExamSessionId,
        selected_answer: selectedAnswer ? question.originalAnswerByLetter[selectedAnswer] : null,
        expected_answer: expectedAnswer,
        report_type: reportType,
        details: reportDetails.trim(),
      })

      if (error) throw error
      setReportedQuestionIds((current) => new Set(current).add(question.id))
      if (phase === 'exam') {
        setReportSuccess(true)
      } else {
        setReportQuestionId(null)
      }
    } catch (error) {
      console.error('Lỗi gửi báo cáo câu hỏi:', error)
      setReportError(error instanceof Error ? error.message : 'Không gửi được báo cáo. Vui lòng thử lại.')
    } finally {
      setReportingQuestion(false)
    }
  }

  const formatTime = (seconds: number) => {
    const m = Math.floor(seconds / 60)
    const s = seconds % 60
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`
  }

  const answeredCount = answers.size
  const totalTimeUsed = submitted && endTime > 0 ? Math.round((endTime - startTime) / 1000) : 0

  // Tính kết quả
  const correctCount = examQuestions.filter((q) => answers.get(q.id) === q.correct_answer).length
  const wrongCount = examQuestions.filter((q) => answers.has(q.id) && answers.get(q.id) !== q.correct_answer).length
  const skippedCount = examQuestions.length - answeredCount
  const scorePercent = examQuestions.length > 0 ? Math.round((correctCount / examQuestions.length) * 100) : 0
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-emerald-100 via-teal-50 to-cyan-100">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-[3px] border-teal-200 border-t-teal-700 rounded-full animate-spin" />
          <p className="text-teal-800 text-sm">Đang tải câu hỏi...</p>
        </div>
      </div>
    )
  }

  // ===== MÀN HÌNH CHỌN ĐỀ =====
  if (phase === 'setup') {
    return (
      <div className="min-h-screen bg-gray-50">
        <nav className="sticky top-0 z-50 bg-white/80 backdrop-blur-md border-b border-gray-100 shadow-sm">
          <div className="max-w-3xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
            <button onClick={() => router.push('/')} className="flex items-center gap-2 rounded-lg border border-teal-200 bg-teal-50/60 px-3 py-2 text-teal-800 hover:border-teal-300 hover:bg-teal-100 transition">
              <svg xmlns="http://www.w3.org/2000/svg" className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
              </svg>
              <span className="text-sm font-medium">Quay lại</span>
            </button>
            <h1 className="text-base font-bold text-gray-900">{docTitle}</h1>
            <div className="w-20" />
          </div>
        </nav>

        <main className="max-w-3xl mx-auto px-4 sm:px-6 py-10">
          <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-8">
            <h2 className="text-xl font-bold text-gray-900 mb-6">Chọn đề ôn tập</h2>

            {totalAvailable > 0 && (
              <>
                {/* Danh sách đề */}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mb-4">
                  {exams.map((exam) => {
                    const isSel = selection?.type === 'exam' && selection.index === exam.index
                    return (
                      <button
                        key={exam.index}
                        onClick={() => setSelection({ type: 'exam', index: exam.index })}
                        className={`rounded-xl border-2 p-4 text-left transition ${
                          isSel ? 'border-teal-500 bg-teal-50 shadow-sm' : 'border-gray-200 hover:border-teal-200'
                        }`}
                      >
                        <div className="flex items-center justify-between mb-2">
                          <div className="flex items-center gap-2">
                            <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${isSel ? 'bg-teal-600' : 'bg-gray-100'}`}>
                              <span className={`text-sm font-bold ${isSel ? 'text-white' : 'text-gray-500'}`}>{exam.index + 1}</span>
                            </div>
                            <h3 className="font-semibold text-gray-900 text-sm">Đề {exam.index + 1}</h3>
                          </div>
                          {isSel && (
                            <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4 text-teal-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                              <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                            </svg>
                          )}
                        </div>
                        <p className="text-xs text-gray-500">Câu {exam.startQuestion}–{exam.endQuestion}</p>
                        {exam.isPartial && (
                          <p className="text-xs text-teal-700 mt-1">+ {QUESTIONS_PER_EXAM - exam.baseCount} câu ngẫu nhiên</p>
                        )}
                      </button>
                    )
                  })}
                </div>

                {/* Chế độ ngẫu nhiên */}
                <button
                  onClick={() => setSelection({ type: 'random' })}
                  className={`w-full rounded-xl border-2 p-5 text-left transition mb-8 ${
                    selection?.type === 'random' ? 'border-teal-500 bg-teal-50 shadow-sm' : 'border-gray-200 hover:border-teal-200'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <div className={`w-10 h-10 shrink-0 rounded-lg flex items-center justify-center ${selection?.type === 'random' ? 'bg-teal-600' : 'bg-gray-100'}`}>
                      <svg xmlns="http://www.w3.org/2000/svg" className={`w-5 h-5 ${selection?.type === 'random' ? 'text-white' : 'text-gray-500'}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                      </svg>
                    </div>
                    <div>
                      <h3 className="font-semibold text-gray-900">Ngẫu nhiên</h3>
                      <p className="text-sm text-gray-500">Trộn ngẫu nhiên {questionsPerRun} câu từ tất cả {totalAvailable} câu hỏi. Phù hợp luyện đề, kiểm tra kiến thức.</p>
                    </div>
                  </div>
                </button>
              </>
            )}

            <div className="grid grid-cols-3 gap-4 mb-8">
              <div className="rounded-lg bg-gray-50 border border-gray-100 p-4 text-center">
                <p className="text-2xl font-bold text-gray-900">{totalAvailable}</p>
                <p className="text-xs text-gray-500 mt-1">Tổng câu hỏi</p>
              </div>
              <div className="rounded-lg bg-gray-50 border border-gray-100 p-4 text-center">
                <p className="text-2xl font-bold text-teal-700">{questionsPerRun}</p>
                <p className="text-xs text-gray-500 mt-1">Số câu làm bài</p>
              </div>
              <div className="rounded-lg bg-gray-50 border border-gray-100 p-4 text-center">
                <p className="text-2xl font-bold text-teal-700">{questionsPerRun} phút</p>
                <p className="text-xs text-gray-500 mt-1">Thời gian</p>
              </div>
            </div>

            <div className="mb-4 flex items-center justify-between gap-4 rounded-xl border border-gray-200 px-4 py-3">
              <div>
                <p className="text-sm font-semibold text-gray-900">Chế độ xem trước kết quả</p>
                <p className="mt-1 text-xs leading-relaxed text-gray-500">
                  Bật để xem đúng/sai và giải thích trong lúc làm. Lượt thi vẫn lưu vào lịch sử nhưng không tính thành tích.
                </p>
              </div>
              <button
                aria-checked={previewMode}
                aria-label="Bật chế độ xem trước kết quả"
                className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition ${
                  previewMode ? 'bg-teal-600' : 'bg-gray-300'
                }`}
                onClick={() => setPreviewMode((current) => !current)}
                role="switch"
                type="button"
              >
                <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition ${
                  previewMode ? 'translate-x-6' : 'translate-x-1'
                }`} />
              </button>
            </div>

            {loadError ? (
              <div className="text-center py-6">
                <p className="text-red-600 text-sm">{loadError}</p>
              </div>
            ) : totalAvailable === 0 ? (
              <div className="text-center py-6">
                <p className="text-gray-500 text-sm">Văn bản này chưa có câu hỏi nào.</p>
              </div>
            ) : (
              <button
                onClick={handleStartExam}
                disabled={!selection}
                className="w-full rounded-xl bg-gradient-to-r from-emerald-600 to-teal-700 py-3.5 text-base font-semibold text-white shadow-sm transition hover:from-emerald-700 hover:to-teal-800 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Bắt đầu làm bài
              </button>
            )}
          </div>
        </main>
        {showPreviewNotice && (
          <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/50 p-4">
            <section
              aria-labelledby="preview-notice-title"
              aria-modal="true"
              className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl"
              role="alertdialog"
            >
              <p className="text-xs font-semibold uppercase tracking-wide text-amber-700">Xác nhận chế độ luyện tập</p>
              <h2 className="mt-1 text-xl font-bold text-gray-900" id="preview-notice-title">Lượt này không tính thành tích</h2>
              <p className="mt-3 text-sm leading-relaxed text-gray-600">
                Bạn có thể xem đáp án đúng và giải thích khi làm bài. Kết quả vẫn được lưu trong Lịch sử thi, nhưng không cộng vào bảng xếp hạng, điểm trung bình hoặc điểm cao nhất.
              </p>
              <div className="mt-5 flex justify-end gap-3">
                <button
                  className="rounded-lg border border-gray-200 px-4 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50"
                  onClick={() => setShowPreviewNotice(false)}
                  type="button"
                >
                  Quay lại
                </button>
                <button
                  className="rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800"
                  onClick={() => {
                    setShowPreviewNotice(false)
                    startExam()
                  }}
                  type="button"
                >
                  Bắt đầu luyện tập
                </button>
              </div>
            </section>
          </div>
        )}
      </div>
    )
  }

  // ===== MÀN HÌNH LÀM BÀI =====
  if (phase === 'exam') {
    const q = examQuestions[currentIndex]
    const progress = ((currentIndex + 1) / examQuestions.length) * 100
    const isUrgent = timeLeft < 300
    const currentAnswer = answers.get(q.id)
    const showPreviewPrompt = previewMode && previewedQuestionIds.has(q.id)
    const showAnswerFeedback = showPreviewPrompt && currentAnswer !== undefined
    const correctAnswer = ANSWER_LETTERS.find((letter) => letter === q.correct_answer)
    const selectedIsCorrect = currentAnswer === correctAnswer

    return (
      <div className="min-h-screen bg-gray-50 flex flex-col">
        {/* Thanh trên */}
        <div className="sticky top-0 z-50 bg-white/80 backdrop-blur-md border-b border-gray-100 shadow-sm">
          <div className="max-w-3xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <div className={`flex shrink-0 items-center gap-1.5 font-mono text-base font-bold sm:text-lg ${isUrgent ? 'text-red-500' : 'text-gray-900'}`}>
                <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 sm:h-5 sm:w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                {formatTime(timeLeft)}
              </div>
              <span className="whitespace-nowrap text-[10px] text-gray-500 sm:text-xs">
                {answeredCount}/{examQuestions.length} đã trả lời
              </span>
            </div>
            <span className="whitespace-nowrap text-xs font-medium text-gray-600 sm:text-sm">
              Câu {currentIndex + 1}/{examQuestions.length}
            </span>
            <button
              onClick={handleSubmit}
              className="shrink-0 rounded-lg bg-gradient-to-r from-emerald-600 to-teal-700 px-3 py-2 text-xs font-semibold text-white transition hover:from-emerald-700 hover:to-teal-800 sm:px-4 sm:text-sm"
            >
              Nộp bài
            </button>
          </div>
          {/* Thanh tiến trình */}
          <div className="h-1 bg-gray-100">
            <div className="h-full bg-gradient-to-r from-emerald-500 to-teal-500 transition-all duration-300" style={{ width: `${progress}%` }} />
          </div>
        </div>

        {/* Câu hỏi */}
        <main
          className="flex-1 max-w-3xl mx-auto w-full select-none px-4 sm:px-6 py-8"
          onContextMenu={(event) => event.preventDefault()}
          onCopy={(event) => event.preventDefault()}
          onCut={(event) => event.preventDefault()}
          onDragStart={(event) => event.preventDefault()}
          onKeyDown={(event) => {
            if ((event.ctrlKey || event.metaKey) && ['c', 'x'].includes(event.key.toLowerCase())) {
              event.preventDefault()
            }
          }}
        >
          <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-6 sm:p-8 mb-6">
            <p className="text-xs font-semibold text-teal-700 mb-3">Câu {currentIndex + 1}</p>
            <h2 className="text-base font-medium text-gray-900 leading-relaxed mb-6">{q.question_text}</h2>

            <div className="space-y-3">
              {ANSWER_LETTERS.map((letter) => {
                const optionText = getOptionText(q, letter)
                const isSelected = answers.get(q.id) === letter
                const isCorrectOption = correctAnswer === letter
                return (
                  <button
                    key={letter}
                    onClick={() => selectAnswer(q.id, letter)}
                    className={`w-full flex items-start gap-3 rounded-xl border-2 p-4 text-left transition ${
                      isSelected
                        ? showAnswerFeedback
                          ? isCorrectOption
                            ? 'border-green-500 bg-green-50'
                            : 'border-red-300 bg-red-50'
                          : 'border-teal-500 bg-teal-50'
                        : showAnswerFeedback && isCorrectOption
                          ? 'border-green-300 bg-green-50/60'
                        : 'border-gray-200 hover:border-gray-300 hover:bg-gray-50'
                    }`}
                  >
                    <span className={`w-7 h-7 shrink-0 rounded-full flex items-center justify-center text-sm font-bold ${
                      showAnswerFeedback && isSelected
                        ? isCorrectOption ? 'bg-green-600 text-white' : 'bg-red-500 text-white'
                        : showAnswerFeedback && isCorrectOption
                          ? 'bg-green-100 text-green-700'
                          : isSelected ? 'bg-teal-600 text-white' : 'bg-gray-100 text-gray-600'
                    }`}>
                      {letter}
                    </span>
                    <span className="text-sm text-gray-800 leading-relaxed pt-1">{optionText}</span>
                    {showAnswerFeedback && isSelected && (
                      <span aria-label={isCorrectOption ? 'Đáp án đúng' : 'Đáp án sai'} className={`ml-auto pt-1 text-lg font-bold ${
                        isCorrectOption ? 'text-green-700' : 'text-red-600'
                      }`}>
                        {isCorrectOption ? '✓' : '✕'}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
            <div className="mt-5 border-t border-gray-100 pt-4">
              {reportedQuestionIds.has(q.id) ? (
                <p role="status" className="text-sm font-medium text-emerald-700">Đã gửi báo lỗi câu này.</p>
              ) : (
                <button
                  className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700 transition hover:bg-rose-100"
                  onClick={() => {
                    setReportQuestionId(q.id)
                    setReportType('question_error')
                    setReportDetails('')
                    setReportError('')
                    setReportSuccess(false)
                  }}
                  type="button"
                >
                  Báo lỗi câu hỏi
                </button>
              )}
            </div>
          </div>

          {/* Điều hướng */}
          <div className="flex items-center justify-between">
            <button
              onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
              disabled={currentIndex === 0}
              className="rounded-lg border border-amber-200 bg-amber-50/70 px-5 py-2.5 text-sm font-medium text-amber-800 hover:border-amber-300 hover:bg-amber-100 disabled:opacity-40 disabled:cursor-not-allowed transition"
            >
              ← Câu trước
            </button>
            {previewMode && (
              <button
                className="rounded-lg border border-teal-200 bg-teal-50 px-3 py-2.5 text-xs font-semibold text-teal-800 hover:border-teal-300 hover:bg-teal-100 sm:px-5 sm:text-sm"
                onClick={() => {
                  setPreviewedQuestionIds((current) => new Set(current).add(q.id))
                }}
                type="button"
              >
                Xem trước kết quả
              </button>
            )}
            {currentIndex < examQuestions.length - 1 ? (
              <button
                onClick={() => setCurrentIndex((i) => Math.min(examQuestions.length - 1, i + 1))}
                className="rounded-lg border border-teal-200 bg-teal-50 px-5 py-2.5 text-sm font-medium text-teal-800 hover:border-teal-300 hover:bg-teal-100 transition"
              >
                Câu sau →
              </button>
            ) : (
              <button
                onClick={handleSubmit}
                className="rounded-lg bg-gradient-to-r from-emerald-600 to-teal-700 px-5 py-2.5 text-sm font-semibold text-white transition hover:from-emerald-700 hover:to-teal-800"
              >
                Nộp bài
              </button>
            )}
          </div>
          {showPreviewPrompt && (
            <section className={`mt-4 rounded-xl border p-4 ${
              currentAnswer === undefined
                ? 'border-amber-200 bg-amber-50 text-amber-900'
                : selectedIsCorrect
                  ? 'border-green-200 bg-green-50 text-green-900'
                  : 'border-red-200 bg-red-50 text-red-900'
            }`} role="status">
              {currentAnswer === undefined ? (
                <p className="text-sm font-medium">Hãy chọn một đáp án trước khi xem kết quả.</p>
              ) : !correctAnswer ? (
                <p className="text-sm font-medium">Không xác định được đáp án đúng cho câu hỏi này.</p>
              ) : (
                <>
                  <p className="text-sm font-bold">
                    {selectedIsCorrect
                      ? '✓ Chính xác!'
                      : `✕ Chưa chính xác. Đáp án đúng: ${correctAnswer}. ${getOptionText(q, correctAnswer)}`}
                  </p>
                  <p className="mt-2 text-sm leading-relaxed">
                    <span className="font-semibold">Giải thích: </span>
                    {q.explanation || 'Chưa có giải thích cho câu này.'}
                  </p>
                </>
              )}
            </section>
          )}
        </main>
        {reportQuestionId === q.id && (
          <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/55 p-4">
            <section
              aria-labelledby="question-report-title"
              aria-modal="true"
              className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-2xl sm:p-6"
              role="dialog"
            >
              {reportSuccess ? (
                <div className="text-center">
                  <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 text-2xl font-bold text-emerald-700">✓</div>
                  <h2 className="mt-3 text-lg font-bold text-slate-900" id="question-report-title">Đã nhận báo cáo</h2>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600">
                    Báo lỗi câu {currentIndex + 1} của văn bản {docTitle} đã được gửi. Cảm ơn bạn đã giúp chúng tôi rà soát nội dung.
                  </p>
                  <button
                    className="mt-5 rounded-lg bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800"
                    onClick={() => {
                      setReportQuestionId(null)
                      setReportDetails('')
                      setReportError('')
                      setReportSuccess(false)
                    }}
                    type="button"
                  >
                    Đóng
                  </button>
                </div>
              ) : (
                <>
                  <p className="text-xs font-semibold uppercase tracking-wide text-rose-700">Báo lỗi câu hỏi</p>
                  <h2 className="mt-1 text-lg font-bold text-slate-900" id="question-report-title">
                    Câu {currentIndex + 1} · {docTitle}
                  </h2>
                  <p className="mt-2 line-clamp-3 text-sm leading-relaxed text-slate-600">{q.question_text}</p>
                  <form
                    className="mt-4 space-y-3"
                    onSubmit={(event) => {
                      event.preventDefault()
                      void submitQuestionReport(q, currentAnswer ?? null)
                    }}
                  >
                    <label className="block text-sm font-medium text-slate-700">
                      Loại lỗi
                      <select
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                        value={reportType}
                        onChange={(event) => setReportType(event.target.value as QuestionReportType)}
                      >
                        <option value="wrong_answer">Đáp án được đánh dấu có thể sai</option>
                        <option value="question_error">Nội dung câu hỏi có lỗi</option>
                        <option value="unclear">Câu hỏi hoặc đáp án chưa rõ</option>
                        <option value="other">Lỗi khác</option>
                      </select>
                    </label>
                    <label className="block text-sm font-medium text-slate-700">
                      Nội dung báo cáo <span className="text-rose-600">*</span>
                      <textarea
                        autoFocus
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                        maxLength={1000}
                        minLength={1}
                        required
                        rows={4}
                        value={reportDetails}
                        onChange={(event) => setReportDetails(event.target.value)}
                        placeholder="Mô tả lỗi của câu hỏi hoặc đáp án..."
                      />
                    </label>
                    <p className="text-xs text-slate-500">Báo cáo được gắn với câu hỏi và văn bản luật để tiện kiểm tra.</p>
                    {reportError && <p role="alert" className="text-sm text-rose-700">{reportError}</p>}
                    <div className="flex justify-end gap-2 pt-1">
                      <button
                        className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                        onClick={() => {
                          setReportQuestionId(null)
                          setReportDetails('')
                          setReportError('')
                          setReportSuccess(false)
                        }}
                        type="button"
                      >
                        Hủy
                      </button>
                      <button
                        className="rounded-lg bg-rose-700 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-800 disabled:cursor-not-allowed disabled:opacity-50"
                        disabled={reportingQuestion || !reportDetails.trim()}
                        type="submit"
                      >
                        {reportingQuestion ? 'Đang gửi...' : 'Gửi báo cáo'}
                      </button>
                    </div>
                  </form>
                </>
              )}
            </section>
          </div>
        )}
      </div>
    )
  }

  // ===== MÀN HÌNH KẾT QUẢ =====
  return (
    <div className="min-h-screen bg-gray-50">
      <nav className="sticky top-0 z-50 bg-white/80 backdrop-blur-md border-b border-gray-100 shadow-sm">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <h1 className="text-base font-bold text-gray-900">Kết quả bài làm</h1>
          <button
            onClick={() => router.push('/')}
            className="inline-flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-sm font-semibold text-emerald-800 shadow-sm transition hover:border-emerald-300 hover:bg-emerald-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
          >
            <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M10 19l-7-7m0 0l7-7m-7 7h18" />
            </svg>
            Về trang chủ
          </button>
        </div>
      </nav>

      <main className="max-w-3xl mx-auto px-4 sm:px-6 py-8">
        {/* Thẻ điểm */}
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-8 text-center mb-8">
          {saving && (
            <div className="flex items-center justify-center gap-2 mb-4">
              <div className="w-4 h-4 border-2 border-teal-200 border-t-teal-700 rounded-full animate-spin" />
              <span className="text-sm text-gray-500">Đang lưu kết quả...</span>
            </div>
          )}
          {saveError && (
            <p role="alert" className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
              {saveError}
            </p>
          )}
          <div className="text-5xl mb-3">{scorePercent >= 80 ? '🎉' : scorePercent >= 60 ? '👍' : '💪'}</div>
          <h2 className="text-3xl font-bold text-gray-900 mb-1">{correctCount}/{examQuestions.length}</h2>
          <p className="text-lg font-semibold text-teal-700 mb-4">Đạt {scorePercent}%</p>
          {previewMode && (
            <p className="mb-4 rounded-lg bg-amber-50 px-4 py-2 text-sm font-medium text-amber-800">
              Lượt luyện tập này đã được lưu vào lịch sử nhưng không tính thành tích.
            </p>
          )}
          <div className="flex items-center justify-center gap-6 text-sm text-gray-500">
            <span>⏱ {formatTime(totalTimeUsed)}</span>
            <span className="text-green-600">✓ {correctCount} đúng</span>
            <span className="text-red-500">✗ {wrongCount} sai</span>
            <span className="text-gray-400">○ {skippedCount} bỏ qua</span>
          </div>
          <div className="flex items-center justify-center gap-3 mt-6">
            <button
              onClick={() => { setPhase('setup'); setSelection(null); setAnswers(new Map()); setCurrentIndex(0); setSubmitted(false); setEndTime(0) }}
              className="rounded-lg bg-gradient-to-r from-emerald-600 to-teal-700 px-6 py-2.5 text-sm font-semibold text-white transition hover:from-emerald-700 hover:to-teal-800"
            >
              Làm lại
            </button>
            <button
              onClick={() => {
                setPhase('setup')
                setSelection(null)
                setAnswers(new Map())
                setCurrentIndex(0)
                setSubmitted(false)
                setEndTime(0)
              }}
              className="rounded-lg border border-gray-200 px-6 py-2.5 text-sm font-medium text-gray-600 hover:bg-gray-50 transition"
            >
              Chọn đề khác
            </button>
          </div>
        </div>

        {/* Xem lại chi tiết + giải thích */}
        <h3 className="text-lg font-semibold text-gray-800 mb-4">Xem lại chi tiết</h3>
        <div className="space-y-4">
          {examQuestions.map((q, idx) => {
            const userAnswer = answers.get(q.id) ?? null
            const isCorrect = userAnswer === q.correct_answer
            const isSkipped = userAnswer === null

            return (
              <div key={q.id} className={`bg-white rounded-xl border shadow-sm p-5 ${
                isCorrect ? 'border-green-200' : isSkipped ? 'border-gray-200' : 'border-red-200'
              }`}>
                <div className="flex items-start gap-3 mb-3">
                  <span className={`w-7 h-7 shrink-0 rounded-full flex items-center justify-center text-xs font-bold ${
                    isCorrect ? 'bg-green-100 text-green-600' : isSkipped ? 'bg-gray-100 text-gray-500' : 'bg-red-100 text-red-500'
                  }`}>
                    {isCorrect ? '✓' : isSkipped ? '○' : '✗'}
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs text-gray-400 mb-1">Câu {idx + 1}</p>
                    <p className="text-sm font-medium text-gray-900 leading-relaxed">{q.question_text}</p>
                  </div>
                </div>

                <div className="ml-10 space-y-1.5 mb-3">
                  {ANSWER_LETTERS.map((letter) => {
                    const optionText = getOptionText(q, letter)
                    const isThisCorrect = q.correct_answer === letter
                    const isThisSelected = userAnswer === letter
                    let cls = 'text-gray-600'
                    if (isThisCorrect) cls = 'text-green-600 font-semibold'
                    else if (isThisSelected && !isCorrect) cls = 'text-red-500 line-through'
                    return (
                      <p key={letter} className={`text-sm ${cls}`}>
                        {letter}. {optionText}
                        {isThisCorrect && ' ✓'}
                        {isThisSelected && !isThisCorrect && ' (bạn chọn)'}
                      </p>
                    )
                  })}
                </div>

                {/* Giải thích từ cơ sở dữ liệu */}
                {q.explanation && (
                  <div className="ml-10 rounded-lg bg-teal-50 border border-teal-100 px-4 py-3">
                    <p className="text-xs font-semibold text-teal-700 mb-1">💡 Giải thích</p>
                    <p className="text-sm text-teal-900 leading-relaxed">{q.explanation}</p>
                  </div>
                )}

                {!isCorrect && !isSkipped && (
                  <div className="ml-10 mt-3">
                    {reportedQuestionIds.has(q.id) ? (
                      <p role="status" className="text-sm font-medium text-emerald-700">Đã gửi báo cáo câu hỏi này. Cảm ơn bạn!</p>
                    ) : reportQuestionId === q.id ? (
                      <form
                        className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/60 p-4"
                        onSubmit={(event) => {
                          event.preventDefault()
                          void submitQuestionReport(q, userAnswer)
                        }}
                      >
                        <p className="text-sm font-semibold text-slate-800">
                          Báo lỗi câu {idx + 1} trong văn bản: {docTitle}
                        </p>
                        <label className="block text-sm text-slate-700">
                          Loại lỗi
                          <select
                            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                            value={reportType}
                            onChange={(event) => setReportType(event.target.value as QuestionReportType)}
                          >
                            <option value="wrong_answer">Đáp án được đánh dấu có thể sai</option>
                            <option value="question_error">Nội dung câu hỏi có lỗi</option>
                            <option value="unclear">Câu hỏi hoặc đáp án chưa rõ</option>
                            <option value="other">Lỗi khác</option>
                          </select>
                        </label>
                        <label className="block text-sm text-slate-700">
                          Nội dung báo cáo <span className="text-rose-600">*</span>
                          <textarea
                            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                            maxLength={1000}
                            minLength={1}
                            required
                            rows={3}
                            value={reportDetails}
                            onChange={(event) => setReportDetails(event.target.value)}
                            placeholder="Mô tả điểm chưa đúng để người biên tập kiểm tra..."
                          />
                        </label>
                        {reportError && <p role="alert" className="text-sm text-rose-700">{reportError}</p>}
                        <div className="flex flex-wrap gap-2">
                          <button
                            className="rounded-lg bg-amber-700 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-800 disabled:cursor-not-allowed disabled:opacity-50"
                            disabled={reportingQuestion || !reportDetails.trim()}
                            type="submit"
                          >
                            {reportingQuestion ? 'Đang gửi...' : 'Gửi báo cáo'}
                          </button>
                          <button
                            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                            onClick={() => {
                              setReportQuestionId(null)
                              setReportDetails('')
                              setReportError('')
                            }}
                            type="button"
                          >
                            Hủy
                          </button>
                        </div>
                      </form>
                    ) : (
                      <button
                        className="rounded-lg border border-rose-200 px-3 py-2 text-sm font-semibold text-rose-700 transition hover:bg-rose-50"
                        onClick={() => {
                          setReportQuestionId(q.id)
                          setReportType('wrong_answer')
                          setReportDetails('')
                          setReportError('')
                        }}
                        type="button"
                      >
                        Báo lỗi câu này
                      </button>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </main>
    </div>
  )
}

export default function ExamPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-emerald-100 via-teal-50 to-cyan-100">
          <div className="flex flex-col items-center gap-3">
            <div className="w-8 h-8 border-[3px] border-teal-200 border-t-teal-700 rounded-full animate-spin" />
            <p className="text-teal-800 text-sm">Đang tải...</p>
          </div>
        </div>
      }
    >
      <ExamContent />
    </Suspense>
  )
}
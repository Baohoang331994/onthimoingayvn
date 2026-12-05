'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import type { Session } from '@supabase/supabase-js'
import { supabase } from '../../lib/supabase'
import QuestionEditor from './question-editor'

type AdminStats = {
  totalUsers: number
  totalDocuments: number
  totalQuestions: number
  totalExamSessions: number
  premiumOver30Days: number
  totalReports: number
  openReports: number
  totalRequests: number
  openRequests: number
}

type QuestionReport = {
  id: number
  user_id: string
  question_id: number
  law_document_id: string | null
  law_document_title: string
  question_text: string
  report_type: 'wrong_answer' | 'question_error' | 'unclear' | 'other'
  details: string | null
  selected_answer: string | null
  expected_answer: string
  status: 'new' | 'in_review' | 'resolved' | 'dismissed'
  created_at: string
}

type EditableQuestion = {
  id: number
  law_document_id: string
  question_text: string
  option_a: string
  option_b: string
  option_c: string
  option_d: string
  correct_answer: 'A' | 'B' | 'C' | 'D'
  explanation: string | null
}

type QuestionDraft = Omit<EditableQuestion, 'id' | 'law_document_id'>

type UserRequest = {
  id: string
  user_id: string
  request_type: 'feedback' | 'exam_request'
  law_document_id: string | null
  message: string
  status: 'new' | 'in_review' | 'completed' | 'rejected'
  created_at: string
}

type DailyActivity = {
  activity_date: string
  registrations: number
  daily_logins: number
  study_sessions: number
  reports: number
  requests: number
}

type RankingItem = {
  id: string
  title: string
  detail: string
  count: number
}

type AdminRankings = {
  popularDocuments: RankingItem[]
  popularExams: RankingItem[]
  mostActiveAccounts: RankingItem[]
  correctQuestions: RankingItem[]
  incorrectQuestions: RankingItem[]
}

type Announcement = {
  id: string
  title: string
  message: string
  target_user_id: string | null
  user_request_id: string | null
  question_report_id: number | null
  read_at: string | null
  is_active: boolean
  created_at: string
}

type LawDocument = {
  id: string
  code: string
  title: string
  short_title: string | null
  premium_only: boolean
  last_updated_at: string | null
  new_questions_count: number
  update_status: 'updated' | 'updating' | 'stable'
}

type DocumentDraft = {
  code: string
  title: string
  short_title: string
  premium_only: boolean
  last_updated_at: string
  update_status: LawDocument['update_status']
}

type AccountProfile = {
  id: string
  email: string | null
  full_name: string | null
  is_premium: boolean
  premium_activated_at: string | null
}

type UserLeaderboardEntry = {
  id: string
  name: string
  isPremium: boolean
  correctAnswers: number
}

type AdminTab = 'overview' | 'reports' | 'requests' | 'announcements' | 'documents' | 'question-editor' | 'users'

const TABS: { id: AdminTab; label: string; icon: string }[] = [
  { id: 'overview', label: 'Tổng quan', icon: '◈' },
  { id: 'reports', label: 'Báo lỗi câu hỏi', icon: '⚑' },
  { id: 'requests', label: 'Yêu cầu người dùng', icon: '✉' },
  { id: 'announcements', label: 'Thông báo', icon: '◉' },
  { id: 'documents', label: 'Văn bản luật', icon: '▤' },
  { id: 'question-editor', label: 'Chỉnh sửa văn bản', icon: '✎' },
  { id: 'users', label: 'Tài khoản', icon: '◎' },
]

const REPORT_STATUS: Record<QuestionReport['status'], string> = {
  new: 'Mới',
  in_review: 'Đang xử lý',
  resolved: 'Đã giải quyết',
  dismissed: 'Đã bỏ qua',
}

const REQUEST_STATUS: Record<UserRequest['status'], string> = {
  new: 'Mới',
  in_review: 'Đang xem xét',
  completed: 'Hoàn tất',
  rejected: 'Từ chối',
}

function formatDate(value: string) {
  return new Date(value).toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function getPremiumDays(value: string | null) {
  if (!value) return null
  return Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 86_400_000))
}

function isPremiumOver30Days(profile: AccountProfile) {
  return Boolean(
    profile.is_premium
    && profile.premium_activated_at
    && Date.parse(profile.premium_activated_at) < Date.now() - 30 * 86_400_000,
  )
}

function getProfileName(profile: AccountProfile | undefined) {
  return profile?.full_name?.trim() || profile?.email || 'Người dùng'
}

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Đã xảy ra lỗi không xác định.'
}

export default function AdminPage() {
  const router = useRouter()
  const [session, setSession] = useState<Session | null>(null)
  const [authReady, setAuthReady] = useState(false)
  const [accessChecking, setAccessChecking] = useState(true)
  const [isAdmin, setIsAdmin] = useState(false)
  const [activeTab, setActiveTab] = useState<AdminTab>('overview')
  const [dataLoading, setDataLoading] = useState(false)
  const [dataError, setDataError] = useState('')
  const [actionError, setActionError] = useState('')
  const [notice, setNotice] = useState('')
  const [busyKey, setBusyKey] = useState('')
  const [stats, setStats] = useState<AdminStats | null>(null)
  const [dailyActivity, setDailyActivity] = useState<DailyActivity[]>([])
  const [rankings, setRankings] = useState<AdminRankings | null>(null)
  const [rankingRefreshing, setRankingRefreshing] = useState<keyof AdminRankings | null>(null)
  const [rankingExporting, setRankingExporting] = useState<keyof AdminRankings | null>(null)
  const [reports, setReports] = useState<QuestionReport[]>([])
  const [questionEditorOpen, setQuestionEditorOpen] = useState(false)
  const [questionEditorLoading, setQuestionEditorLoading] = useState(false)
  const [questionSaving, setQuestionSaving] = useState(false)
  const [editingQuestion, setEditingQuestion] = useState<EditableQuestion | null>(null)
  const [questionDraft, setQuestionDraft] = useState<QuestionDraft | null>(null)
  const [questionReportContext, setQuestionReportContext] = useState<QuestionReport | null>(null)
  const [questionReportMessage, setQuestionReportMessage] = useState('')
  const [requests, setRequests] = useState<UserRequest[]>([])
  const [requestReplies, setRequestReplies] = useState<Announcement[]>([])
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({})
  const [announcements, setAnnouncements] = useState<Announcement[]>([])
  const [documents, setDocuments] = useState<LawDocument[]>([])
  const [newDocumentDraft, setNewDocumentDraft] = useState<DocumentDraft>({
    code: '',
    title: '',
    short_title: '',
    premium_only: false,
    last_updated_at: '',
    update_status: 'stable',
  })
  const [profiles, setProfiles] = useState<AccountProfile[]>([])
  const [userLeaderboard, setUserLeaderboard] = useState<UserLeaderboardEntry[] | null>(null)
  const [userLeaderboardLoading, setUserLeaderboardLoading] = useState(false)
  const [requesterProfiles, setRequesterProfiles] = useState<AccountProfile[]>([])
  const [userSearch, setUserSearch] = useState('')
  const [announcementTitle, setAnnouncementTitle] = useState('')
  const [announcementMessage, setAnnouncementMessage] = useState('')
  const [announcementAudience, setAnnouncementAudience] = useState<'general' | 'private'>('general')
  const [announcementTarget, setAnnouncementTarget] = useState('')

  useEffect(() => {
    let active = true
    const setAuthState = (nextSession: Session | null) => {
      if (!active) return
      setIsAdmin(false)
      setAccessChecking(Boolean(nextSession))
      setSession(nextSession)
      setAuthReady(true)
    }

    void supabase.auth.getSession().then(({ data }) => {
      setAuthState(data.session)
    }).catch((error: unknown) => {
      if (!active) return
      console.error('Lỗi kiểm tra phiên đăng nhập quản trị:', error)
      setDataError('Không thể kiểm tra phiên đăng nhập. Vui lòng tải lại trang.')
      setAccessChecking(false)
      setAuthReady(true)
    })

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setAuthState(nextSession)
    })

    return () => {
      active = false
      subscription.unsubscribe()
    }
  }, [])

  const refreshData = useCallback(async () => {
    setDataLoading(true)
    setDataError('')
    try {
      const [
        { data: statsData, error: statsError },
        { data: activityRows, error: activityError },
        { data: rankingsData, error: rankingsError },
        { data: reportRows, error: reportsError },
        { data: requestRows, error: requestsError },
        { data: replyRows, error: repliesError },
        { data: announcementRows, error: announcementsError },
        { data: documentRows, error: documentsError },
        { data: profileRows, error: profilesError },
      ] = await Promise.all([
        supabase.rpc('get_admin_dashboard_stats'),
        supabase.rpc('get_admin_daily_activity'),
        supabase.rpc('get_admin_learning_rankings'),
        supabase
          .from('question_reports')
          .select('id, user_id, question_id, law_document_id, law_document_title, question_text, report_type, details, selected_answer, expected_answer, status, created_at')
          .order('created_at', { ascending: false })
          .limit(50),
        supabase
          .from('user_requests')
          .select('id, user_id, request_type, law_document_id, message, status, created_at')
          .order('created_at', { ascending: false })
          .limit(50),
        supabase
          .from('announcements')
          .select('id, title, message, target_user_id, user_request_id, question_report_id, read_at, is_active, created_at')
          .not('user_request_id', 'is', null)
          .order('created_at', { ascending: false })
          .limit(500),
        supabase
          .from('announcements')
          .select('id, title, message, target_user_id, user_request_id, question_report_id, read_at, is_active, created_at')
          .order('created_at', { ascending: false })
          .limit(100),
        supabase
          .from('law_documents')
          .select('id, code, title, short_title, premium_only, last_updated_at, new_questions_count, update_status')
          .order('code', { ascending: true })
          .limit(500),
        supabase
          .from('profiles')
          .select('id, email, full_name, is_premium, premium_activated_at')
          .order('is_premium', { ascending: false })
          .order('premium_activated_at', { ascending: true, nullsFirst: false })
          .order('email', { ascending: true })
          .limit(200),
      ])

      const queryError = statsError || activityError || rankingsError || reportsError || requestsError || repliesError || announcementsError || documentsError || profilesError
      if (queryError) throw queryError
      if (!statsData) throw new Error('Không nhận được số liệu tổng quan từ Supabase.')
      if (!rankingsData) throw new Error('Không nhận được bảng xếp hạng từ Supabase.')

      const requesterIds = Array.from(new Set([
        ...(reportRows ?? []).map((report) => report.user_id),
        ...(requestRows ?? []).map((request) => request.user_id),
      ]))
      let requesterRows: AccountProfile[] = []
      if (requesterIds.length > 0) {
        const { data: requesterData, error: requesterError } = await supabase
          .from('profiles')
          .select('id, email, full_name, is_premium, premium_activated_at')
          .in('id', requesterIds)
        if (requesterError) throw requesterError
        requesterRows = (requesterData ?? []) as AccountProfile[]
      }

      setStats(statsData as AdminStats)
      setDailyActivity((activityRows ?? []) as DailyActivity[])
      setRankings(rankingsData as AdminRankings)
      setReports((reportRows ?? []) as QuestionReport[])
      setRequests((requestRows ?? []) as UserRequest[])
      setRequestReplies((replyRows ?? []) as Announcement[])
      setAnnouncements((announcementRows ?? []) as Announcement[])
      setDocuments((documentRows ?? []) as LawDocument[])
      setProfiles((profileRows ?? []) as AccountProfile[])
      setRequesterProfiles(requesterRows)
    } catch (error) {
      console.error('Lỗi tải dữ liệu quản trị:', error)
      setDataError(`Không tải được dữ liệu quản trị: ${getErrorMessage(error)}`)
    } finally {
      setDataLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!authReady) return
    if (!session) {
      router.replace('/login')
      return
    }

    let active = true
    void (async () => {
      try {
        const { data, error } = await supabase
          .from('profiles')
          .select('is_admin')
          .eq('id', session.user.id)
          .maybeSingle()
        if (!active) return
        if (error) {
          console.error('Lỗi xác minh quyền quản trị:', error)
          setDataError('Không thể xác minh quyền quản trị. Hãy chạy supabase/admin.sql trong Supabase SQL Editor.')
          setAccessChecking(false)
          return
        }
        if (!data?.is_admin) {
          router.replace('/')
          return
        }
        setIsAdmin(true)
        setAccessChecking(false)
        await refreshData()
      } catch (error) {
        if (!active) return
        console.error('Lỗi xác minh quyền quản trị:', error)
        setDataError(`Không thể xác minh quyền quản trị: ${getErrorMessage(error)}`)
        setAccessChecking(false)
      }
    })()

    return () => {
      active = false
    }
  }, [authReady, refreshData, router, session])

  useEffect(() => {
    if (!isAdmin || activeTab !== 'requests') return

    let active = true
    const refreshReplyReceipts = async () => {
      const { data, error } = await supabase
        .from('announcements')
        .select('id, title, message, target_user_id, user_request_id, question_report_id, read_at, is_active, created_at')
        .not('user_request_id', 'is', null)
        .order('created_at', { ascending: false })
        .limit(500)

      if (!active) return
      if (error) {
        console.error('Lỗi cập nhật xác nhận đã đọc:', error)
        setDataError(`Không cập nhật được trạng thái đã xem: ${error.message}`)
        return
      }
      setRequestReplies((data ?? []) as Announcement[])
    }

    void refreshReplyReceipts()
    const intervalId = window.setInterval(() => void refreshReplyReceipts(), 15000)
    window.addEventListener('focus', refreshReplyReceipts)

    return () => {
      active = false
      window.clearInterval(intervalId)
      window.removeEventListener('focus', refreshReplyReceipts)
    }
  }, [activeTab, isAdmin])

  const profilesById = useMemo(
    () => new Map([...profiles, ...requesterProfiles].map((profile) => [profile.id, profile])),
    [profiles, requesterProfiles],
  )

  const filteredProfiles = useMemo(() => {
    const query = userSearch.trim().toLocaleLowerCase('vi')
    if (!query) return profiles
    return profiles.filter((profile) =>
      `${profile.email ?? ''} ${profile.id}`.toLocaleLowerCase('vi').includes(query),
    )
  }, [profiles, userSearch])

  const sortedProfiles = useMemo(
    () => [...filteredProfiles].sort((a, b) => {
      const aNeedsReview = isPremiumOver30Days(a)
      const bNeedsReview = isPremiumOver30Days(b)
      if (aNeedsReview !== bNeedsReview) return aNeedsReview ? -1 : 1
      if (aNeedsReview && bNeedsReview) {
        return Date.parse(a.premium_activated_at!) - Date.parse(b.premium_activated_at!)
      }
      return 0
    }),
    [filteredProfiles],
  )

  const premiumReviewProfiles = useMemo(
    () => profiles
      .filter(isPremiumOver30Days)
      .sort((a, b) => Date.parse(a.premium_activated_at!) - Date.parse(b.premium_activated_at!)),
    [profiles],
  )

  const runAction = async (key: string, successMessage: string, action: () => Promise<void>) => {
    setBusyKey(key)
    setActionError('')
    setNotice('')
    try {
      await action()
      await refreshData()
      setNotice(successMessage)
    } catch (error) {
      console.error('Lỗi thao tác quản trị:', error)
      setActionError(`Không thể hoàn tất thao tác: ${getErrorMessage(error)}`)
    } finally {
      setBusyKey('')
    }
  }

  const refreshRanking = async (key: keyof AdminRankings) => {
    setRankingRefreshing(key)
    setActionError('')
    setNotice('')
    try {
      const { data, error } = await supabase.rpc('get_admin_learning_rankings')
      if (error) throw error
      if (!data) throw new Error('Không nhận được bảng xếp hạng từ Supabase.')
      const refreshed = data as AdminRankings
      setRankings((current) => current ? { ...current, [key]: refreshed[key] } : refreshed)
      setNotice('Đã làm mới bảng xếp hạng.')
    } catch (error) {
      console.error('Lỗi làm mới bảng xếp hạng:', error)
      setActionError(`Không thể làm mới bảng xếp hạng: ${getErrorMessage(error)}`)
    } finally {
      setRankingRefreshing(null)
    }
  }

  const refreshUserLeaderboard = async () => {
    const confirmed = window.confirm(
      'Xác nhận đặt lại mốc bảng xếp hạng từ 00:00 hôm nay theo giờ Việt Nam? Các lượt thi trước hôm nay sẽ không còn được tính. Lịch sử thi không bị xóa.',
    )
    if (!confirmed) return

    setUserLeaderboardLoading(true)
    setActionError('')
    setNotice('')
    try {
      const { error: resetError } = await supabase.rpc('admin_reset_leaderboard')
      if (resetError) throw resetError

      const { data, error } = await supabase.rpc('get_top_exam_leaderboard')
      if (error) throw error
      if (!data) throw new Error('Không nhận được bảng xếp hạng từ Supabase.')

      const entries: UserLeaderboardEntry[] = data.map((entry: {
        user_id: string
        display_name: string
        is_premium: boolean
        correct_answers: number | string
      }) => ({
        id: entry.user_id,
        name: entry.display_name,
        isPremium: entry.is_premium,
        correctAnswers: Number(entry.correct_answers),
      }))
      setUserLeaderboard(entries)
      setNotice('Đã đặt lại mốc và tính lại bảng xếp hạng từ 00:00 hôm nay.')
    } catch (error) {
      console.error('Lỗi làm mới bảng xếp hạng người dùng:', error)
      setActionError(`Không thể làm mới bảng xếp hạng: ${getErrorMessage(error)}`)
    } finally {
      setUserLeaderboardLoading(false)
    }
  }

  const openQuestionEditor = async (questionId: number, report: QuestionReport | null = null) => {
    setQuestionEditorOpen(true)
    setQuestionEditorLoading(true)
    setEditingQuestion(null)
    setQuestionDraft(null)
    setQuestionReportContext(report)
    setQuestionReportMessage(report
      ? 'Cảm ơn bạn đã báo lỗi. Chúng tôi đã kiểm tra và cập nhật câu hỏi theo phản ánh của bạn.'
      : '')
    setActionError('')
    setNotice('')
    try {
      const { data, error } = await supabase
        .from('questions')
        .select('id, law_document_id, question_text, option_a, option_b, option_c, option_d, correct_answer, explanation')
        .eq('id', questionId)
        .maybeSingle()
      if (error) throw error
      if (!data) throw new Error(`Không tìm thấy câu hỏi #${questionId}.`)
      const question = data as EditableQuestion
      setEditingQuestion(question)
      setQuestionDraft({
        question_text: question.question_text,
        option_a: question.option_a,
        option_b: question.option_b,
        option_c: question.option_c,
        option_d: question.option_d,
        correct_answer: question.correct_answer,
        explanation: question.explanation ?? '',
      })
    } catch (error) {
      console.error('Lỗi tải câu hỏi để chỉnh sửa:', error)
      setActionError(`Không thể tải câu hỏi: ${getErrorMessage(error)}`)
    } finally {
      setQuestionEditorLoading(false)
    }
  }

  const closeQuestionEditor = () => {
    setQuestionEditorOpen(false)
    setEditingQuestion(null)
    setQuestionDraft(null)
    setQuestionReportContext(null)
    setQuestionReportMessage('')
  }

  const saveEditedQuestion = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!editingQuestion || !questionDraft) return
    const requiredFields = [
      questionDraft.question_text,
      questionDraft.option_a,
      questionDraft.option_b,
      questionDraft.option_c,
      questionDraft.option_d,
    ]
    if (requiredFields.some((value) => !value.trim())) {
      setActionError('Câu hỏi và cả bốn đáp án không được để trống.')
      return
    }
    if (questionReportContext && !questionReportMessage.trim()) {
      setActionError('Vui lòng nhập tin nhắn gửi tới người báo lỗi.')
      return
    }

    setQuestionSaving(true)
    setActionError('')
    setNotice('')
    let questionWasSaved = false
    try {
      const { error } = await supabase.rpc('admin_import_questions', {
        target_document_id: editingQuestion.law_document_id,
        import_mode: 'update',
        question_rows: [{ question_id: editingQuestion.id, ...questionDraft }],
      })
      if (error) throw error
      questionWasSaved = true

      if (questionReportContext) {
        const { error: announcementError } = await supabase.from('announcements').insert({
          title: 'Câu hỏi bạn báo lỗi đã được cập nhật',
          message: questionReportMessage.trim(),
          target_user_id: questionReportContext.user_id,
          question_report_id: questionReportContext.id,
        })
        if (announcementError) throw new Error(`Câu hỏi đã lưu nhưng không gửi được thông báo riêng: ${announcementError.message}`)

        const { error: reportError } = await supabase
          .from('question_reports')
          .update({ status: 'resolved' })
          .eq('id', questionReportContext.id)
        if (reportError) throw new Error(`Đã gửi thông báo riêng nhưng chưa cập nhật được trạng thái báo lỗi: ${reportError.message}`)
      }

      setNotice(questionReportContext
        ? 'Đã lưu câu hỏi, gửi thông báo riêng và đánh dấu báo lỗi đã giải quyết.'
        : `Đã lưu chỉnh sửa câu hỏi #${editingQuestion.id}.`)
      await refreshData()
      closeQuestionEditor()
    } catch (error) {
      console.error('Lỗi lưu câu hỏi từ bảng quản trị:', error)
      const message = getErrorMessage(error)
      setActionError(questionWasSaved
        ? `Câu hỏi đã được lưu, nhưng bước tiếp theo chưa hoàn tất: ${message}`
        : `Không thể lưu câu hỏi: ${message}`)
    } finally {
      setQuestionSaving(false)
    }
  }

  const updateReportStatus = (report: QuestionReport, status: QuestionReport['status']) =>
    runAction(`report-${report.id}`, 'Đã cập nhật trạng thái báo lỗi.', async () => {
      const { error } = await supabase.from('question_reports').update({ status }).eq('id', report.id)
      if (error) throw error
    })

  const updateRequestStatus = (request: UserRequest, status: UserRequest['status']) =>
    runAction(`request-${request.id}`, 'Đã cập nhật trạng thái yêu cầu.', async () => {
      const { error } = await supabase.from('user_requests').update({ status }).eq('id', request.id)
      if (error) throw error
    })

  const replyToRequest = (request: UserRequest) => {
    const reply = (replyDrafts[request.id] ?? '').trim()
    if (!reply) {
      setActionError('Vui lòng nhập nội dung phản hồi.')
      return
    }

    void runAction(`reply-${request.id}`, 'Đã gửi phản hồi riêng cho người dùng.', async () => {
      const { error } = await supabase.rpc('admin_reply_to_user_request', {
        target_request_id: request.id,
        reply_message: reply,
      })
      if (error) throw error
      setReplyDrafts((current) => ({ ...current, [request.id]: '' }))
    })
  }

  const createAnnouncement = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const title = announcementTitle.trim()
    const message = announcementMessage.trim()
    const target = announcementTarget.trim()
    if (!title || !message) {
      setActionError('Vui lòng nhập tiêu đề và nội dung thông báo.')
      return
    }
    if (announcementAudience === 'private' && !target) {
      setActionError('Vui lòng nhập UUID hoặc email chính xác của người nhận.')
      return
    }

    await runAction(
      'announcement-create',
      announcementAudience === 'private' ? 'Thông báo riêng đã được gửi.' : 'Thông báo chung đã được đăng.',
      async () => {
        let targetUserId: string | null = null
        if (announcementAudience === 'private') {
          const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
          if (uuidPattern.test(target)) {
            const { data, error } = await supabase
              .from('profiles')
              .select('id')
              .eq('id', target)
              .maybeSingle()
            if (error) throw error
            if (!data) throw new Error('Không tìm thấy tài khoản có UUID này.')
            targetUserId = data.id
          } else {
            if (!target.includes('@')) {
              throw new Error('Nhập UUID hợp lệ hoặc email chính xác của người nhận.')
            }
            const emailPattern = target.replace(/[\\%_]/g, '\\$&')
            const { data, error } = await supabase
              .from('profiles')
              .select('id, email')
              .ilike('email', emailPattern)
              .limit(5)
            if (error) throw error
            const matches = (data ?? []).filter(
              (profile) => profile.email?.trim().toLocaleLowerCase('en-US') === target.toLocaleLowerCase('en-US'),
            )
            if (matches.length !== 1) {
              throw new Error(matches.length === 0
                ? 'Không tìm thấy tài khoản có email này.'
                : 'Có nhiều tài khoản trùng email; hãy gửi bằng UUID.')
            }
            targetUserId = matches[0].id
          }
        }

        const { error } = await supabase
          .from('announcements')
          .insert({ title, message, target_user_id: targetUserId })
        if (error) throw error
        setAnnouncementTitle('')
        setAnnouncementMessage('')
        setAnnouncementTarget('')
      },
    )
  }

  const updateAnnouncement = (announcement: Announcement, patch: { is_active?: boolean } | 'delete') =>
    runAction(`announcement-${announcement.id}`, patch === 'delete' ? 'Đã xóa thông báo.' : 'Đã cập nhật thông báo.', async () => {
      const result = patch === 'delete'
        ? await supabase.from('announcements').delete().eq('id', announcement.id)
        : await supabase.from('announcements').update(patch).eq('id', announcement.id)
      if (result.error) throw result.error
    })

  const updateDocument = (document: LawDocument, patch: Partial<Pick<LawDocument, 'premium_only' | 'last_updated_at' | 'update_status'>>) =>
    runAction(`document-${document.id}`, 'Đã lưu cấu hình văn bản.', async () => {
      const { error } = await supabase.from('law_documents').update(patch).eq('id', document.id)
      if (error) throw error
    })

  const createDocument = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const draft = newDocumentDraft
    void runAction('document-create', 'Đã thêm văn bản luật.', async () => {
      const { error } = await supabase.from('law_documents').insert({
        code: draft.code.trim(),
        title: draft.title.trim(),
        short_title: draft.short_title.trim() || null,
        premium_only: draft.premium_only,
        last_updated_at: draft.last_updated_at || null,
        update_status: draft.update_status,
      })
      if (error) throw error
      setNewDocumentDraft({
        code: '',
        title: '',
        short_title: '',
        premium_only: false,
        last_updated_at: '',
        update_status: 'stable',
      })
    })
  }

  const exportQuestionRanking = async (key: 'correctQuestions' | 'incorrectQuestions') => {
    const items = rankings?.[key] ?? []
    if (items.length === 0) return

    setRankingExporting(key)
    setActionError('')
    setNotice('')
    try {
      const questionIds = items.map((item) => {
        const match = /^(\d+)-(?:correct|incorrect)$/.exec(item.id)
        const id = match ? Number(match[1]) : NaN
        if (!Number.isSafeInteger(id) || id < 1) {
          throw new Error(`Không nhận diện được ID câu hỏi từ mục "${item.title}".`)
        }
        return id
      })
      const { data, error } = await supabase
        .from('questions')
        .select('id, law_document_id, question_text, option_a, option_b, option_c, option_d, correct_answer, explanation')
        .in('id', questionIds)
      if (error) throw error

      const questionsById = new Map((data ?? []).map((question) => [question.id, question]))
      if (questionsById.size !== questionIds.length) {
        throw new Error('Một số câu hỏi trong bảng xếp hạng không còn tồn tại. Hãy làm mới bảng rồi thử lại.')
      }

      const documentIds = Array.from(new Set((data ?? []).map((question) => question.law_document_id)))
      const { data: documentRows, error: documentError } = await supabase
        .from('law_documents')
        .select('id, code, title, short_title')
        .in('id', documentIds)
      if (documentError) throw documentError
      const documentsById = new Map((documentRows ?? []).map((document) => [document.id, document]))
      const { default: ExcelJS } = await import('exceljs')
      const workbook = new ExcelJS.Workbook()
      const sheet = workbook.addWorksheet('Questions')
      const headers = [
        'question_id',
        'law_document_id',
        'law_document_code',
        'law_document_title',
        'rank',
        'selection_count',
        'question_text',
        'option_a',
        'option_b',
        'option_c',
        'option_d',
        'correct_answer',
        'explanation',
      ]
      sheet.addRow(headers)
      items.forEach((item, index) => {
        const questionId = questionIds[index]
        const question = questionsById.get(questionId)
        if (!question) throw new Error(`Không tìm thấy câu hỏi #${questionId} khi tạo file Excel.`)
        const document = documentsById.get(question.law_document_id)
        if (!document) throw new Error(`Không tìm thấy văn bản của câu hỏi #${questionId}.`)
        sheet.addRow([
          question.id,
          question.law_document_id,
          document.code,
          document.short_title || document.title,
          index + 1,
          item.count,
          question.question_text,
          question.option_a,
          question.option_b,
          question.option_c,
          question.option_d,
          question.correct_answer,
          question.explanation ?? '',
        ])
      })
      const header = sheet.getRow(1)
      header.font = { bold: true, color: { argb: 'FFFFFFFF' } }
      header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF102C2B' } }
      header.alignment = { vertical: 'middle', wrapText: true }
      sheet.views = [{ state: 'frozen', ySplit: 1 }]
      sheet.autoFilter = { from: 'A1', to: 'M1' }
      sheet.columns = [
        { width: 14 }, { width: 38 }, { width: 24 }, { width: 48 }, { width: 10 },
        { width: 18 }, { width: 60 }, { width: 36 }, { width: 36 }, { width: 36 },
        { width: 36 }, { width: 18 }, { width: 60 },
      ]
      const guide = workbook.addWorksheet('Instructions')
      guide.addRows([
        ['HƯỚNG DẪN CẬP NHẬT NHANH CÂU HỎI'],
        ['Giữ nguyên question_id và law_document_id để hệ thống tìm đúng câu hỏi, kể cả khi câu thuộc nhiều văn bản.'],
        ['Chỉnh nội dung câu hỏi, option_a đến option_d, correct_answer hoặc explanation rồi tải file này lên mục Cập nhật nhanh bằng Excel.'],
        ['Không thay đổi các cột ID; file chỉ cập nhật câu hỏi hiện có, không thêm câu mới.'],
        ['correct_answer chỉ nhận A, B, C hoặc D. Mỗi file nhập tối đa 500 câu hỏi.'],
      ])
      guide.getColumn(1).width = 110
      guide.getRow(1).font = { bold: true, size: 14 }

      const bytes = new Uint8Array(await workbook.xlsx.writeBuffer())
      const buffer = bytes.slice().buffer as ArrayBuffer
      const listName = key === 'correctQuestions' ? 'chon-dung' : 'chon-sai'
      const date = new Date().toISOString().slice(0, 10)
      const url = URL.createObjectURL(new Blob([buffer], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }))
      const link = document.createElement('a')
      link.href = url
      link.download = `100-cau-${listName}-${date}.xlsx`
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      setNotice(`Đã xuất ${items.length} câu hỏi kèm question_id và law_document_id để cập nhật bằng Excel.`)
    } catch (error) {
      console.error('Lỗi xuất bảng xếp hạng câu hỏi:', error)
      setActionError(`Không thể xuất Excel: ${getErrorMessage(error)}`)
    } finally {
      setRankingExporting(null)
    }
  }

  const setPremium = (profile: AccountProfile, enabled: boolean) =>
    runAction(`profile-${profile.id}`, enabled ? 'Đã cấp tài khoản Premium.' : 'Đã gỡ quyền Premium.', async () => {
      const { error } = await supabase.rpc('admin_set_user_premium', {
        target_user_id: profile.id,
        premium_enabled: enabled,
      })
      if (error) throw error
    })

  const signOut = async () => {
    const { error } = await supabase.auth.signOut()
    if (error) {
      console.error('Lỗi đăng xuất:', error)
      setActionError(`Không thể đăng xuất: ${error.message}`)
      return
    }
    router.replace('/login')
  }

  if (!authReady || accessChecking) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f4f7f6]">
        <div className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white px-6 py-5 shadow-sm">
          <span className="h-5 w-5 animate-spin rounded-full border-2 border-emerald-100 border-t-emerald-700" />
          <span className="text-sm font-medium text-slate-600">Đang xác minh quyền quản trị...</span>
        </div>
      </div>
    )
  }

  if (!isAdmin) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f4f7f6] px-4">
        <div className="max-w-md rounded-3xl border border-amber-200 bg-white p-8 text-center shadow-sm">
          <p className="text-3xl">🔐</p>
          <h1 className="mt-4 text-xl font-bold text-slate-900">Chưa thể mở trang quản trị</h1>
          <p className="mt-2 text-sm leading-6 text-slate-600">{dataError || 'Tài khoản này không có quyền quản trị.'}</p>
          <button onClick={() => router.replace('/')} className="mt-5 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white">
            Về trang chính
          </button>
        </div>
      </div>
    )
  }

  const pageTitle = TABS.find((tab) => tab.id === activeTab)?.label ?? 'Tổng quan'
  const managedAnnouncements = announcements.filter(
    (announcement) => !announcement.user_request_id && !announcement.question_report_id,
  )

  return (
    <div className="min-h-screen bg-[#f4f7f6] text-slate-800">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col bg-[#102c2b] text-white lg:flex">
        <div className="flex h-[84px] items-center gap-3 border-b border-white/10 px-6">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-400 text-lg font-black text-[#102c2b]">O</div>
          <div>
            <p className="text-sm font-bold tracking-wide">ÔN THI MỖI NGÀY</p>
            <p className="mt-0.5 text-[11px] text-emerald-200/70">ADMIN CONSOLE</p>
          </div>
        </div>
        <div className="px-4 pt-7">
          <p className="px-3 text-[10px] font-bold uppercase tracking-[0.18em] text-emerald-100/45">Không gian quản trị</p>
          <nav className="mt-3 space-y-1">
            {TABS.map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-medium transition ${
                  activeTab === tab.id ? 'bg-emerald-400 text-[#102c2b] shadow-lg shadow-black/10' : 'text-emerald-50/75 hover:bg-white/8 hover:text-white'
                }`}
              >
                <span className="w-5 text-center text-base" aria-hidden="true">{tab.icon}</span>
                {tab.label}
                {tab.id === 'reports' && stats && stats.openReports > 0 && (
                  <span className={`ml-auto rounded-full px-2 py-0.5 text-[10px] font-bold ${activeTab === tab.id ? 'bg-[#102c2b]/10' : 'bg-rose-400 text-white'}`}>
                    {stats.openReports}
                  </span>
                )}
              </button>
            ))}
          </nav>
        </div>
        <div className="mt-auto border-t border-white/10 p-4">
          <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-100">
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
              Kết nối Supabase
            </div>
            <p className="mt-2 text-[11px] leading-5 text-emerald-50/55">Dữ liệu được bảo vệ bởi quyền admin và Row Level Security.</p>
          </div>
          <button onClick={() => void signOut()} className="mt-3 flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm text-emerald-50/70 transition hover:bg-white/8 hover:text-white">
            <span aria-hidden="true">↪</span> Đăng xuất
          </button>
        </div>
      </aside>

      <div className="lg:pl-64">
        <header className="sticky top-0 z-20 border-b border-slate-200/80 bg-white/90 backdrop-blur-xl">
          <div className="mx-auto flex h-[72px] max-w-[1500px] items-center justify-between gap-4 px-4 sm:px-7">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#102c2b] font-bold text-emerald-300 lg:hidden">O</div>
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-slate-900">{pageTitle}</p>
                <p className="hidden text-xs text-slate-500 sm:block">Trung tâm quản trị · Ôn Thi Mỗi Ngày</p>
              </div>
            </div>
            <div className="flex items-center gap-2 sm:gap-3">
              <button
                onClick={() => void refreshData()}
                disabled={dataLoading}
                className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 transition hover:border-emerald-300 hover:text-emerald-800 disabled:opacity-50 sm:px-4 sm:text-sm"
              >
                {dataLoading ? 'Đang tải...' : 'Làm mới'}
              </button>
              <div className="hidden h-9 w-9 items-center justify-center rounded-full bg-emerald-100 text-sm font-bold text-emerald-900 sm:flex">
                {(session?.user.email?.[0] ?? 'A').toUpperCase()}
              </div>
            </div>
          </div>
          <nav className="flex gap-1 overflow-x-auto px-3 pb-3 lg:hidden">
            {TABS.map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`shrink-0 rounded-lg px-3 py-2 text-xs font-semibold ${activeTab === tab.id ? 'bg-[#102c2b] text-white' : 'bg-slate-100 text-slate-600'}`}
              >
                {tab.label}
              </button>
            ))}
          </nav>
        </header>

        <main className="mx-auto max-w-[1500px] px-4 py-6 sm:px-7 sm:py-8">
          <div className="mb-6">
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-emerald-800">BẢNG ĐIỀU KHIỂN</p>
            <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">{pageTitle}</h1>
            <p className="mt-1 text-sm text-slate-500">Theo dõi hoạt động và quản lý dữ liệu nền tảng.</p>
          </div>

          {dataError && (
            <div role="alert" className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
              <span>{dataError}</span>
              <button onClick={() => void refreshData()} className="font-bold underline">Thử tải lại</button>
            </div>
          )}
          {actionError && <div role="alert" className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{actionError}</div>}
          {notice && <div role="status" className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</div>}

          {dataLoading && !stats && (
            <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">Đang tải dữ liệu Supabase...</div>
          )}

          {activeTab === 'overview' && stats && (
            <div className="space-y-6">
              <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4 2xl:grid-cols-7">
                <StatCard label="Tài khoản" value={stats.totalUsers} detail="Hồ sơ học viên" color="emerald" icon="◎" />
                <StatCard label="Người đăng nhập hôm nay" value={dailyActivity.at(-1)?.daily_logins ?? 0} detail="Tài khoản duy nhất đã đăng nhập" color="blue" icon="↪" />
                <StatCard label="Đăng ký hôm nay" value={dailyActivity.at(-1)?.registrations ?? 0} detail="Tài khoản mới trong ngày" color="violet" icon="＋" />
                <StatCard label="Lượt làm bài hôm nay" value={dailyActivity.at(-1)?.study_sessions ?? 0} detail="Bắt đầu trong ngày" color="blue" icon="↗" />
                <StatCard label="Lượt làm bài" value={stats.totalExamSessions} detail="Phiên thi đã lưu" color="blue" icon="↗" />
                <StatCard label="Văn bản ôn tập" value={stats.totalDocuments} detail={`${stats.totalQuestions.toLocaleString('vi-VN')} câu hỏi`} color="violet" icon="▤" />
                <StatCard label="Premium quá 30 ngày" value={stats.premiumOver30Days} detail="Tài khoản cần được rà soát" color="amber" icon="⏱" />
              </section>
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                <span className="font-semibold">{stats.openReports + stats.openRequests} mục cần xử lý:</span>{' '}
                {stats.openReports} báo lỗi · {stats.openRequests} yêu cầu.
              </div>

              <DailyActivityChart data={dailyActivity} loading={dataLoading} />
              {rankings && (
                <section aria-label="Xếp hạng hoạt động thi" className="grid gap-5 xl:grid-cols-2">
                  <RankingPanel
                    title="Văn bản luật được thi nhiều nhất"
                    description="Xếp theo tổng số lượt làm đề, không tính bài xem trước."
                    countLabel="lượt thi"
                    items={rankings.popularDocuments}
                    onRefresh={() => void refreshRanking('popularDocuments')}
                    refreshing={rankingRefreshing === 'popularDocuments'}
                  />
                  <RankingPanel
                    title="50 đề thi có lượt làm nhiều nhất"
                    description="Đề được phân biệt theo số đề và văn bản luật; dữ liệu cũ chỉ hiện khi xác định chính xác từ câu trả lời đã lưu."
                    emptyText="Chưa có lượt thi xác định được số đề. Các lượt thi mới sẽ được ghi nhận tự động."
                    countLabel="lượt thi"
                    items={rankings.popularExams}
                    onRefresh={() => void refreshRanking('popularExams')}
                    refreshing={rankingRefreshing === 'popularExams'}
                  />
                  <RankingPanel
                    title="50 tài khoản có lượt thi nhiều nhất"
                    description="Xếp theo tổng số bài thi đã lưu, không tính bài xem trước."
                    emptyText="Chưa có tài khoản nào có lượt thi."
                    countLabel="lượt thi"
                    items={rankings.mostActiveAccounts}
                    onRefresh={() => void refreshRanking('mostActiveAccounts')}
                    refreshing={rankingRefreshing === 'mostActiveAccounts'}
                  />
                  <RankingPanel
                    title="100 câu được chọn đúng nhiều nhất"
                    description="Chỉ tính câu đã trả lời trong bài thi, không tính bài xem trước."
                    countLabel="lượt đúng"
                    items={rankings.correctQuestions}
                    onRefresh={() => void refreshRanking('correctQuestions')}
                    refreshing={rankingRefreshing === 'correctQuestions'}
                    onExport={() => void exportQuestionRanking('correctQuestions')}
                    exporting={rankingExporting === 'correctQuestions'}
                    onQuestionSelect={(item) => {
                      const questionId = Number(item.id.split('-')[0])
                      if (Number.isSafeInteger(questionId) && questionId > 0) void openQuestionEditor(questionId)
                    }}
                  />
                  <RankingPanel
                    title="100 câu được chọn sai nhiều nhất"
                    description="Chỉ tính câu đã chọn đáp án sai, không tính câu bỏ trống."
                    countLabel="lượt sai"
                    items={rankings.incorrectQuestions}
                    onRefresh={() => void refreshRanking('incorrectQuestions')}
                    refreshing={rankingRefreshing === 'incorrectQuestions'}
                    onExport={() => void exportQuestionRanking('incorrectQuestions')}
                    exporting={rankingExporting === 'incorrectQuestions'}
                    onQuestionSelect={(item) => {
                      const questionId = Number(item.id.split('-')[0])
                      if (Number.isSafeInteger(questionId) && questionId > 0) void openQuestionEditor(questionId)
                    }}
                  />
                </section>
              )}
              <section className="grid gap-5 lg:grid-cols-[1.25fr_0.75fr]">
                <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h2 className="font-bold text-slate-900">Hàng đợi hỗ trợ</h2>
                      <p className="mt-1 text-sm text-slate-500">Các nội dung đang chờ đội ngũ xem xét.</p>
                    </div>
                    <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-bold text-amber-800">{stats.openReports + stats.openRequests} đang mở</span>
                  </div>
                  <div className="mt-6 grid gap-3 sm:grid-cols-2">
                    <button onClick={() => setActiveTab('reports')} className="rounded-2xl border border-slate-200 p-4 text-left transition hover:border-emerald-300 hover:bg-emerald-50/40">
                      <p className="text-xs font-semibold text-slate-500">Báo lỗi câu hỏi</p>
                      <p className="mt-2 text-3xl font-bold text-slate-900">{stats.openReports.toLocaleString('vi-VN')}</p>
                      <p className="mt-2 text-xs text-slate-500">trên tổng {stats.totalReports.toLocaleString('vi-VN')} báo cáo</p>
                      <ProgressBar value={stats.openReports} total={stats.totalReports} color="bg-emerald-500" />
                    </button>
                    <button onClick={() => setActiveTab('requests')} className="rounded-2xl border border-slate-200 p-4 text-left transition hover:border-blue-300 hover:bg-blue-50/40">
                      <p className="text-xs font-semibold text-slate-500">Yêu cầu & góp ý</p>
                      <p className="mt-2 text-3xl font-bold text-slate-900">{stats.openRequests.toLocaleString('vi-VN')}</p>
                      <p className="mt-2 text-xs text-slate-500">trên tổng {stats.totalRequests.toLocaleString('vi-VN')} yêu cầu</p>
                      <ProgressBar value={stats.openRequests} total={stats.totalRequests} color="bg-blue-500" />
                    </button>
                  </div>
                </div>
                <div className="rounded-2xl border border-amber-200 bg-white p-5 shadow-sm sm:p-6">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h2 className="font-bold text-slate-900">Premium cần rà soát</h2>
                      <p className="mt-1 text-sm text-slate-500">Tài khoản đã Premium trên 30 ngày.</p>
                    </div>
                    <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-bold text-amber-800">{stats.premiumOver30Days} tài khoản</span>
                  </div>
                  {premiumReviewProfiles.length === 0 ? (
                    <p className="mt-5 rounded-xl bg-slate-50 px-3 py-4 text-sm text-slate-500">Chưa có tài khoản nào cần rà soát.</p>
                  ) : (
                    <div className="mt-3 divide-y divide-slate-100">
                      {premiumReviewProfiles.slice(0, 5).map((profile) => (
                        <div key={profile.id} className="flex items-center justify-between gap-3 py-3">
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-slate-800">{getProfileName(profile)}</p>
                            <p className="truncate text-xs text-slate-500">{profile.email || profile.id}</p>
                          </div>
                          <span className="shrink-0 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs font-bold text-amber-800">
                            {getPremiumDays(profile.premium_activated_at)} ngày
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                  <button
                    onClick={() => {
                      setUserSearch('')
                      setActiveTab('users')
                    }}
                    className="mt-3 w-full rounded-xl border border-amber-200 px-3 py-2.5 text-xs font-bold text-amber-900 transition hover:bg-amber-50"
                  >
                    Mở danh sách tài khoản
                  </button>
                </div>
              </section>
              <section className="grid gap-5 lg:grid-cols-2">
                <RecentReports reports={reports.slice(0, 4)} profilesById={profilesById} onOpen={() => setActiveTab('reports')} />
                <RecentRequests requests={requests.slice(0, 4)} profilesById={profilesById} onOpen={() => setActiveTab('requests')} />
              </section>
            </div>
          )}

          {activeTab === 'reports' && (
            <section className="space-y-3">
              <SectionIntro title="Báo lỗi câu hỏi" description="Xem nội dung người học báo cáo và chuyển trạng thái xử lý." count={`${stats?.openReports ?? 0} đang mở`} />
              {reports.length === 0 ? <EmptyState text="Chưa có báo lỗi nào." /> : reports.map((report) => {
                const reportNotice = announcements.find((announcement) => announcement.question_report_id === report.id)
                return (
                <article key={report.id} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-lg bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-800">{report.law_document_title}</span>
                        <span className="text-xs text-slate-400">#{report.id} · {formatDate(report.created_at)}</span>
                        {reportNotice && (
                          <span className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${reportNotice.read_at ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'}`}>
                            {reportNotice.read_at ? `Người dùng đã xem ${formatDate(reportNotice.read_at)}` : 'Người dùng chưa xem'}
                          </span>
                        )}
                      </div>
                      <p className="mt-3 whitespace-pre-line text-sm font-semibold leading-6 text-slate-900">{report.question_text}</p>
                      <p className="mt-1 text-xs text-slate-600">Người gửi: {getProfileName(profilesById.get(report.user_id))}</p>
                      <p className="mt-1 break-all text-[11px] text-slate-500">Email: {profilesById.get(report.user_id)?.email || 'Chưa có email trong hồ sơ'} · UUID: {report.user_id}</p>
                      {report.details && <p className="mt-3 rounded-xl bg-slate-50 p-3 text-sm leading-6 text-slate-700">{report.details}</p>}
                      <p className="mt-3 text-xs text-slate-500">Đáp án người học: {report.selected_answer ?? 'Không có'} <span className="mx-1">·</span> Đáp án hiện tại: {report.expected_answer}</p>
                      <button
                        type="button"
                        onClick={() => void openQuestionEditor(report.question_id, report)}
                        className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-900 transition hover:bg-emerald-100"
                      >
                        Xem và sửa câu hỏi #{report.question_id}
                      </button>
                    </div>
                    <select
                      aria-label={`Trạng thái báo lỗi ${report.id}`}
                      value={report.status}
                      disabled={busyKey === `report-${report.id}`}
                      onChange={(event) => void updateReportStatus(report, event.target.value as QuestionReport['status'])}
                      className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 outline-none focus:border-emerald-500 disabled:opacity-50"
                    >
                      {Object.entries(REPORT_STATUS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                  </div>
                </article>
                )
              })}
            </section>
          )}

          {activeTab === 'requests' && (
            <section className="space-y-3">
              <SectionIntro title="Yêu cầu & góp ý" description="Theo dõi phản hồi, đề xuất văn bản và yêu cầu từ học viên." count={`${stats?.openRequests ?? 0} đang mở`} />
              {requests.length === 0 ? <EmptyState text="Chưa có yêu cầu nào." /> : requests.map((request) => {
                const replies = requestReplies.filter((reply) => reply.user_request_id === request.id)
                return (
                <article key={request.id} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-lg bg-blue-50 px-2.5 py-1 text-xs font-bold text-blue-800">{request.request_type === 'feedback' ? 'Góp ý' : 'Đề xuất đề thi'}</span>
                        <span className="text-xs text-slate-400">{formatDate(request.created_at)}</span>
                      </div>
                      <p className="mt-3 whitespace-pre-line text-sm leading-6 text-slate-800">{request.message}</p>
                      <p className="mt-2 text-xs text-slate-600">Người gửi: {getProfileName(profilesById.get(request.user_id))}</p>
                      <p className="mt-1 break-all text-[11px] text-slate-500">Email: {profilesById.get(request.user_id)?.email || 'Chưa có email trong hồ sơ'} · UUID: {request.user_id}</p>
                    </div>
                    <select
                      aria-label={`Trạng thái yêu cầu ${request.id}`}
                      value={request.status}
                      disabled={busyKey === `request-${request.id}`}
                      onChange={(event) => void updateRequestStatus(request, event.target.value as UserRequest['status'])}
                      className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 outline-none focus:border-emerald-500 disabled:opacity-50"
                    >
                      {Object.entries(REQUEST_STATUS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                  </div>
                  {replies.length > 0 && (
                    <div className="mt-4 space-y-2 border-t border-slate-100 pt-4">
                      {replies.map((reply) => (
                        <div key={reply.id} className="rounded-xl bg-slate-50 p-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-xs font-bold text-slate-700">Phản hồi riêng · {formatDate(reply.created_at)}</p>
                            <span className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${reply.read_at ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'}`}>
                              {reply.read_at ? `Đã xem ${formatDate(reply.read_at)}` : 'Người dùng chưa xem'}
                            </span>
                          </div>
                          <p className="mt-2 whitespace-pre-line text-sm leading-6 text-slate-700">{reply.message}</p>
                        </div>
                      ))}
                    </div>
                  )}
                  <form
                    className="mt-4 border-t border-slate-100 pt-4"
                    onSubmit={(event) => {
                      event.preventDefault()
                      replyToRequest(request)
                    }}
                  >
                    <label htmlFor={`reply-${request.id}`} className="text-xs font-semibold text-slate-600">Gửi phản hồi riêng</label>
                    <textarea
                      id={`reply-${request.id}`}
                      required
                      maxLength={3000}
                      rows={3}
                      value={replyDrafts[request.id] ?? ''}
                      onChange={(event) => setReplyDrafts((current) => ({ ...current, [request.id]: event.target.value }))}
                      placeholder="Người dùng sẽ nhận được thông báo riêng trên trang chính..."
                      className="mt-1.5 w-full resize-y rounded-xl border border-slate-200 px-3.5 py-3 text-sm leading-6 outline-none focus:border-emerald-500"
                    />
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs text-slate-500">Tối đa 3.000 ký tự · trạng thái yêu cầu sẽ chuyển thành hoàn tất.</p>
                      <button
                        type="submit"
                        disabled={busyKey === `reply-${request.id}` || !(replyDrafts[request.id] ?? '').trim()}
                        className="rounded-xl bg-[#102c2b] px-4 py-2.5 text-xs font-bold text-white transition hover:bg-emerald-900 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {busyKey === `reply-${request.id}` ? 'Đang gửi...' : 'Gửi phản hồi'}
                      </button>
                    </div>
                  </form>
                </article>
                )
              })}
            </section>
          )}

          {activeTab === 'announcements' && (
            <section className="grid items-start gap-5 xl:grid-cols-[0.8fr_1.2fr]">
              <form onSubmit={(event) => void createAnnouncement(event)} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
                <p className="text-xs font-bold uppercase tracking-[0.14em] text-emerald-800">Tạo thông báo</p>
                <h2 className="mt-2 text-lg font-bold text-slate-900">Gửi nội dung đến học viên</h2>
                <div className="mt-5 grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1">
                  <button
                    type="button"
                    onClick={() => setAnnouncementAudience('general')}
                    aria-pressed={announcementAudience === 'general'}
                    className={`rounded-lg px-3 py-2.5 text-xs font-bold transition ${announcementAudience === 'general' ? 'bg-white text-emerald-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
                  >
                    Thông báo chung
                  </button>
                  <button
                    type="button"
                    onClick={() => setAnnouncementAudience('private')}
                    aria-pressed={announcementAudience === 'private'}
                    className={`rounded-lg px-3 py-2.5 text-xs font-bold transition ${announcementAudience === 'private' ? 'bg-white text-emerald-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
                  >
                    Gửi riêng
                  </button>
                </div>
                {announcementAudience === 'private' && (
                  <>
                    <label className="mt-4 block text-xs font-semibold text-slate-600" htmlFor="announcement-target">UUID hoặc email người nhận</label>
                    <input
                      id="announcement-target"
                      required
                      maxLength={254}
                      value={announcementTarget}
                      onChange={(event) => setAnnouncementTarget(event.target.value)}
                      className="mt-1.5 w-full rounded-xl border border-slate-200 px-3.5 py-3 text-sm outline-none focus:border-emerald-500"
                      placeholder="UUID hoặc ten@gmail.com"
                      autoCapitalize="none"
                      spellCheck={false}
                    />
                    <p className="mt-1.5 text-xs leading-5 text-slate-500">Email được đối chiếu chính xác, không tìm theo một phần tên.</p>
                  </>
                )}
                <label className="mt-5 block text-xs font-semibold text-slate-600" htmlFor="announcement-title">Tiêu đề</label>
                <input id="announcement-title" required maxLength={160} value={announcementTitle} onChange={(event) => setAnnouncementTitle(event.target.value)} className="mt-1.5 w-full rounded-xl border border-slate-200 px-3.5 py-3 text-sm outline-none focus:border-emerald-500" placeholder="Ví dụ: Lịch bảo trì hệ thống" />
                <label className="mt-4 block text-xs font-semibold text-slate-600" htmlFor="announcement-message">Nội dung</label>
                <textarea id="announcement-message" required maxLength={3000} rows={5} value={announcementMessage} onChange={(event) => setAnnouncementMessage(event.target.value)} className="mt-1.5 w-full resize-y rounded-xl border border-slate-200 px-3.5 py-3 text-sm leading-6 outline-none focus:border-emerald-500" placeholder="Nhập nội dung thông báo..." />
                <button disabled={busyKey === 'announcement-create'} className="mt-4 w-full rounded-xl bg-[#102c2b] px-4 py-3 text-sm font-bold text-white transition hover:bg-emerald-900 disabled:opacity-50">{busyKey === 'announcement-create' ? 'Đang gửi...' : announcementAudience === 'private' ? 'Gửi thông báo riêng' : 'Đăng thông báo chung'}</button>
              </form>
              <div className="space-y-3">
                <SectionIntro title="Thông báo đã đăng" description="Có thể ẩn/hiện hoặc xóa thông báo chung và thông báo riêng." count={`${managedAnnouncements.length} mục`} />
                {managedAnnouncements.length === 0 ? <EmptyState text="Chưa có thông báo." /> : managedAnnouncements.map((announcement) => (
                  <article key={announcement.id} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-bold text-slate-900">{announcement.title}</h3>
                          <span className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${announcement.target_user_id ? 'bg-blue-50 text-blue-800' : 'bg-slate-100 text-slate-600'}`}>{announcement.target_user_id ? 'Thông báo riêng' : 'Thông báo chung'}</span>
                          <span className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${announcement.is_active ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-500'}`}>{announcement.is_active ? 'Đang hiển thị' : 'Đã ẩn'}</span>
                        </div>
                        <p className="mt-2 whitespace-pre-line text-sm leading-6 text-slate-600">{announcement.message}</p>
                        {announcement.target_user_id && (
                          <p className="mt-2 break-all text-xs text-blue-800">
                            Người nhận: {profilesById.get(announcement.target_user_id)?.email || profilesById.get(announcement.target_user_id)?.full_name || announcement.target_user_id}
                          </p>
                        )}
                        {announcement.target_user_id && (
                          <p className={`mt-2 inline-flex rounded-full px-2.5 py-1 text-[10px] font-bold ${announcement.read_at ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'}`}>
                            {announcement.read_at ? `Người dùng đã xem ${formatDate(announcement.read_at)}` : 'Người dùng chưa xem'}
                          </p>
                        )}
                        <p className="mt-3 text-xs text-slate-400">{formatDate(announcement.created_at)}</p>
                      </div>
                      <div className="flex shrink-0 flex-col gap-2">
                        <button disabled={busyKey === `announcement-${announcement.id}`} onClick={() => void updateAnnouncement(announcement, { is_active: !announcement.is_active })} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50">{announcement.is_active ? 'Ẩn' : 'Hiện'}</button>
                        <button disabled={busyKey === `announcement-${announcement.id}`} onClick={() => { if (window.confirm('Xóa thông báo này?')) void updateAnnouncement(announcement, 'delete') }} className="rounded-lg border border-rose-100 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50">Xóa</button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            </section>
          )}

          {activeTab === 'documents' && (
            <section className="space-y-3">
              <SectionIntro title="Cấu hình văn bản luật" description="Quản lý nội dung Premium và trạng thái cập nhật hiển thị trên trang học viên." count={`${documents.length} văn bản`} />
              <form onSubmit={createDocument} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="font-bold text-slate-900">Thêm văn bản</h3>
                    <p className="mt-1 text-xs text-slate-500">Tạo văn bản để sau đó nhập câu hỏi trong mục Chỉnh sửa văn bản.</p>
                  </div>
                  <button type="submit" disabled={busyKey === 'document-create'} className="rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-800 disabled:opacity-50">
                    {busyKey === 'document-create' ? 'Đang thêm...' : 'Thêm văn bản'}
                  </button>
                </div>
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  <label className="text-xs font-semibold text-slate-700">
                    Số hiệu văn bản
                    <input required value={newDocumentDraft.code} onChange={(event) => setNewDocumentDraft((current) => ({ ...current, code: event.target.value }))} placeholder="Ví dụ: 01/2026/TT-BNV" className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-normal outline-none focus:border-emerald-500" />
                  </label>
                  <label className="text-xs font-semibold text-slate-700">
                    Tên đầy đủ
                    <input required value={newDocumentDraft.title} onChange={(event) => setNewDocumentDraft((current) => ({ ...current, title: event.target.value }))} className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-normal outline-none focus:border-emerald-500" />
                  </label>
                  <label className="text-xs font-semibold text-slate-700">
                    Tên hiển thị ngắn (không bắt buộc)
                    <input value={newDocumentDraft.short_title} onChange={(event) => setNewDocumentDraft((current) => ({ ...current, short_title: event.target.value }))} className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-normal outline-none focus:border-emerald-500" />
                  </label>
                  <label className="text-xs font-semibold text-slate-700">
                    Ngày cập nhật hiển thị
                    <input type="date" value={newDocumentDraft.last_updated_at} onChange={(event) => setNewDocumentDraft((current) => ({ ...current, last_updated_at: event.target.value }))} className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-normal outline-none focus:border-emerald-500" />
                  </label>
                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-600">
                    <input type="checkbox" checked={newDocumentDraft.premium_only} onChange={(event) => setNewDocumentDraft((current) => ({ ...current, premium_only: event.target.checked }))} className="h-4 w-4 rounded border-slate-300 accent-emerald-700" />
                    Chỉ dành cho Premium
                  </label>
                  <label className="text-xs font-semibold text-slate-700">
                    Trạng thái cập nhật
                    <select value={newDocumentDraft.update_status} onChange={(event) => setNewDocumentDraft((current) => ({ ...current, update_status: event.target.value as LawDocument['update_status'] }))} className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-semibold outline-none focus:border-emerald-500">
                      <option value="updated">Vừa cập nhật</option>
                      <option value="updating">Đang cập nhật</option>
                      <option value="stable">Đã ổn định</option>
                    </select>
                  </label>
                </div>
              </form>
              <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                <div className="hidden grid-cols-[minmax(0,1.3fr)_110px_170px_180px] gap-4 border-b border-slate-100 bg-slate-50 px-5 py-3 text-[10px] font-bold uppercase tracking-wider text-slate-500 md:grid">
                  <span>Văn bản</span><span>Premium</span><span>Ngày cập nhật</span><span>Trạng thái cập nhật</span>
                </div>
                {documents.length === 0 ? <EmptyState text="Chưa có văn bản luật." /> : documents.map((document) => (
                  <div key={document.id} className="grid gap-3 border-b border-slate-100 px-4 py-4 last:border-b-0 sm:px-5 md:grid-cols-[minmax(0,1.3fr)_110px_170px_180px] md:items-center md:gap-4">
                    <div className="min-w-0">
                      <p className="text-[11px] font-bold text-emerald-800">{document.code}</p>
                      <p className="mt-1 text-sm font-semibold text-slate-900">{document.short_title || document.title}</p>
                      <p className="mt-1 text-xs text-slate-500">+{document.new_questions_count} câu mới · Cập nhật: {document.last_updated_at || 'Chưa ghi nhận'}</p>
                    </div>
                    <label className="flex items-center gap-2 text-xs font-semibold text-slate-600">
                      <input type="checkbox" checked={document.premium_only} disabled={busyKey === `document-${document.id}`} onChange={(event) => void updateDocument(document, { premium_only: event.target.checked })} className="h-4 w-4 rounded border-slate-300 accent-emerald-700" />
                      Chỉ Premium
                    </label>
                    <label className="text-[11px] font-semibold text-slate-600 md:sr-only" htmlFor={`document-updated-${document.id}`}>Ngày cập nhật trên trang chủ</label>
                    <input id={`document-updated-${document.id}`} type="date" aria-label={`Ngày cập nhật hiển thị trên trang chủ: ${document.code}`} value={document.last_updated_at ?? ''} disabled={busyKey === `document-${document.id}`} onChange={(event) => void updateDocument(document, { last_updated_at: event.target.value || null })} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-semibold text-slate-700 outline-none focus:border-emerald-500 disabled:opacity-50" />
                    <select value={document.update_status} disabled={busyKey === `document-${document.id}`} onChange={(event) => void updateDocument(document, { update_status: event.target.value as LawDocument['update_status'] })} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-semibold text-slate-700 outline-none focus:border-emerald-500 disabled:opacity-50">
                      <option value="updated">Vừa cập nhật</option>
                      <option value="updating">Đang cập nhật</option>
                      <option value="stable">Đã ổn định</option>
                    </select>
                  </div>
                ))}
              </div>
              <p className="text-xs leading-5 text-slate-500">Thay đổi quyền Premium tác động trực tiếp đến khả năng truy cập văn bản và câu hỏi tương ứng.</p>
            </section>
          )}

          {activeTab === 'question-editor' && <QuestionEditor documents={documents} />}

          {activeTab === 'users' && (
            <section className="space-y-4">
              <SectionIntro title="Tài khoản học viên" description="Tra cứu hồ sơ và quản lý quyền Premium. Cấp quyền admin chỉ thực hiện trong Supabase SQL Editor." count="Tối đa 200 hồ sơ" />
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4">
                <div>
                  <p className="text-sm font-bold text-slate-900">Quyền Premium</p>
                  <p className="mt-1 text-xs text-slate-500">Thời gian của tài khoản Premium hiện có bắt đầu được ghi nhận từ ngày chạy migration quản trị.</p>
                </div>
                <input value={userSearch} onChange={(event) => setUserSearch(event.target.value)} placeholder="Tìm Gmail hoặc UUID..." aria-label="Tìm tài khoản theo Gmail hoặc UUID" className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-500 sm:w-72" />
              </div>
              <section aria-labelledby="account-leaderboard-title" className="rounded-2xl border border-amber-200 bg-white p-4 shadow-sm sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 id="account-leaderboard-title" className="font-bold text-slate-900">Bảng xếp hạng người dùng</h2>
                    <p className="mt-1 text-xs text-slate-500">Đặt lại mốc tính từ 00:00 hôm nay theo giờ Việt Nam.</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void refreshUserLeaderboard()}
                    disabled={userLeaderboardLoading}
                    className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-sm font-bold text-amber-900 transition hover:bg-amber-100 disabled:cursor-wait disabled:opacity-60"
                  >
                    {userLeaderboardLoading ? 'Đang làm mới...' : 'Làm mới bảng xếp hạng'}
                  </button>
                </div>
                {userLeaderboardLoading ? (
                  <p className="mt-4 text-sm text-slate-500">Đang truy vấn và tính lại bảng xếp hạng...</p>
                ) : userLeaderboard ? (
                  userLeaderboard.length > 0 ? (
                    <ol className="mt-4 space-y-2">
                      {userLeaderboard.map((entry, index) => (
                        <li key={entry.id} className="flex items-center gap-3 rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2.5">
                          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white text-xs font-bold text-slate-500 ring-1 ring-slate-200">
                            {index + 1}
                          </span>
                          <span className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-900">{entry.name}</span>
                          <span className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide ${
                            entry.isPremium
                              ? 'document-premium-badge border border-amber-300 text-amber-950'
                              : 'document-free-badge border border-emerald-200 bg-emerald-50 text-emerald-800'
                          }`}>
                            {entry.isPremium ? 'Premium' : 'Free'}
                          </span>
                          <span className="shrink-0 text-sm font-bold tabular-nums text-emerald-800">
                            {entry.correctAnswers.toLocaleString('vi-VN')} đúng
                          </span>
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <p className="mt-4 text-sm text-slate-500">Chưa có người đạt điều kiện xếp hạng từ mốc bắt đầu hiện tại.</p>
                  )
                ) : (
                  <p className="mt-4 text-sm text-slate-500">Nhấn nút để truy vấn và tính lại bảng xếp hạng ngay.</p>
                )}
              </section>
              <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                {sortedProfiles.length === 0 ? <EmptyState text="Không tìm thấy tài khoản phù hợp." /> : sortedProfiles.map((profile) => (
                  <div key={profile.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-4 last:border-b-0 sm:px-5">
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-100 text-sm font-bold text-slate-600">{(profile.email?.[0] || '?').toUpperCase()}</div>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-slate-900">Gmail: {profile.email || 'Chưa có Gmail trong hồ sơ'}</p>
                        <p className="break-all text-[10px] text-slate-400">UUID: {profile.id}</p>
                      </div>
                    </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {profile.is_premium && (() => {
                          const premiumDays = getPremiumDays(profile.premium_activated_at)
                          return (
                            <span className={`rounded-xl px-3 py-2 text-xs font-semibold ${isPremiumOver30Days(profile) ? 'bg-amber-50 text-amber-800' : 'bg-emerald-50 text-emerald-800'}`}>
                              {premiumDays === null ? 'Chưa ghi nhận ngày kích hoạt' : `Premium ${premiumDays} ngày${isPremiumOver30Days(profile) ? ' · Quá 30 ngày' : ''}`}
                            </span>
                          )
                        })()}
                        <button
                          disabled={busyKey === `profile-${profile.id}`}
                          onClick={() => void setPremium(profile, !profile.is_premium)}
                          className={`rounded-xl px-3.5 py-2 text-xs font-bold transition disabled:opacity-50 ${profile.is_premium ? 'border border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100' : 'bg-[#102c2b] text-white hover:bg-emerald-900'}`}
                        >
                          {busyKey === `profile-${profile.id}` ? 'Đang lưu...' : profile.is_premium ? 'Gỡ Premium' : 'Cấp Premium'}
                        </button>
                      </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </main>
        {questionEditorOpen && (
          <QuestionEditorModal
            loading={questionEditorLoading}
            saving={questionSaving}
            error={actionError}
            question={editingQuestion}
            document={editingQuestion
              ? documents.find((document) => document.id === editingQuestion.law_document_id) ?? null
              : null}
            draft={questionDraft}
            report={questionReportContext}
            reportMessage={questionReportMessage}
            onClose={closeQuestionEditor}
            onChange={(field, value) => setQuestionDraft((current) => current ? { ...current, [field]: value } : current)}
            onReportMessageChange={setQuestionReportMessage}
            onSave={saveEditedQuestion}
          />
        )}
      </div>
    </div>
  )
}

function StatCard({ label, value, detail, color, icon }: { label: string; value: number; detail: string; color: 'emerald' | 'blue' | 'violet' | 'amber'; icon: string }) {
  const tones = {
    emerald: 'bg-emerald-50 text-emerald-800',
    blue: 'bg-blue-50 text-blue-800',
    violet: 'bg-violet-50 text-violet-800',
    amber: 'bg-amber-50 text-amber-800',
  }
  return (
    <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex items-start justify-between">
        <p className="text-sm font-semibold text-slate-500">{label}</p>
        <span className={`flex h-9 w-9 items-center justify-center rounded-xl text-lg ${tones[color]}`}>{icon}</span>
      </div>
      <p className="mt-4 text-3xl font-bold tracking-tight text-slate-950">{value.toLocaleString('vi-VN')}</p>
      <p className="mt-1 text-xs text-slate-500">{detail}</p>
    </article>
  )
}

function RankingPanel({
  title,
  description,
  countLabel,
  items,
  emptyText = 'Chưa có dữ liệu xếp hạng.',
  onRefresh,
  refreshing = false,
  onExport,
  exporting = false,
  onQuestionSelect,
}: {
  title: string
  description: string
  countLabel: string
  items: RankingItem[]
  emptyText?: string
  onRefresh: () => void
  refreshing?: boolean
  onExport?: () => void
  exporting?: boolean
  onQuestionSelect?: (item: RankingItem) => void
}) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-bold text-slate-900">{title}</h2>
          <p className="mt-1 text-sm text-slate-500">{description}</p>
        </div>
        <div className="flex shrink-0 gap-2">
          {onExport && (
            <button
              type="button"
              onClick={onExport}
              disabled={exporting || items.length === 0}
              className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 transition hover:bg-emerald-100 disabled:opacity-50"
            >
              {exporting ? 'Đang xuất...' : 'Xuất Excel'}
            </button>
          )}
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-600 transition hover:border-emerald-300 hover:text-emerald-800 disabled:opacity-50"
          >
            {refreshing ? 'Đang tải...' : 'Làm mới'}
          </button>
        </div>
      </div>
      {items.length === 0 ? (
        <p className="mt-5 rounded-xl bg-slate-50 px-3 py-4 text-sm text-slate-500">{emptyText}</p>
      ) : (
        <ol className="mt-4 max-h-[360px] space-y-2 overflow-y-auto pr-1">
          {items.map((item, index) => (
            <li key={item.id} className="flex items-start gap-3 rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2.5">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white text-xs font-bold text-slate-500 ring-1 ring-slate-200">
                {index + 1}
              </span>
              <div className="min-w-0 flex-1">
                {onQuestionSelect ? (
                  <button
                    type="button"
                    onClick={() => onQuestionSelect(item)}
                    className="text-left text-sm font-semibold text-emerald-900 underline decoration-emerald-200 underline-offset-2 hover:text-emerald-700"
                  >
                    {item.title} · Xem và sửa
                  </button>
                ) : (
                  <p className="text-sm font-semibold text-slate-800">{item.title}</p>
                )}
                <p className="mt-0.5 line-clamp-2 break-words text-xs leading-5 text-slate-500">{item.detail}</p>
              </div>
              <span className="shrink-0 rounded-lg bg-emerald-50 px-2 py-1 text-xs font-bold text-emerald-800">
                {item.count.toLocaleString('vi-VN')} {countLabel}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}

function QuestionEditorModal({
  loading,
  saving,
  error,
  question,
  document,
  draft,
  report,
  reportMessage,
  onClose,
  onChange,
  onReportMessageChange,
  onSave,
}: {
  loading: boolean
  saving: boolean
  error: string
  question: EditableQuestion | null
  document: Pick<LawDocument, 'code' | 'title'> | null
  draft: QuestionDraft | null
  report: QuestionReport | null
  reportMessage: string
  onClose: () => void
  onChange: <K extends keyof QuestionDraft>(field: K, value: QuestionDraft[K]) => void
  onReportMessageChange: (value: string) => void
  onSave: (event: React.FormEvent<HTMLFormElement>) => void
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-6" onMouseDown={(event) => {
      if (event.target === event.currentTarget && !saving) onClose()
    }}>
      <section role="dialog" aria-modal="true" aria-labelledby="question-editor-title" className="max-h-[95vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl sm:p-7">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-emerald-800">Chỉnh sửa ngân hàng câu hỏi</p>
            <h2 id="question-editor-title" className="mt-1 text-xl font-bold text-slate-950">
              {question ? `Câu hỏi #${question.id}` : 'Đang tải câu hỏi...'}
            </h2>
            {question && (
              <dl className="mt-3 grid gap-2 rounded-xl bg-slate-50 p-3 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Số hiệu văn bản</dt>
                  <dd className="mt-0.5 font-bold text-slate-800">{document?.code ?? 'Chưa có thông tin'}</dd>
                </div>
                <div>
                  <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Tên văn bản</dt>
                  <dd className="mt-0.5 font-semibold text-slate-800">{document?.title ?? report?.law_document_title ?? 'Chưa có thông tin'}</dd>
                </div>
              </dl>
            )}
            {report && <p className="mt-2 text-sm text-slate-600">Báo lỗi #{report.id} · Người dùng sẽ được nhận thông báo riêng sau khi lưu.</p>}
          </div>
          <button type="button" onClick={onClose} disabled={saving} aria-label="Đóng trình sửa câu hỏi" className="rounded-lg px-3 py-2 text-lg text-slate-500 hover:bg-slate-100 disabled:opacity-50">×</button>
        </div>

        {error && <p role="alert" className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-800">{error}</p>}

        {loading ? (
          <div className="py-16 text-center text-sm text-slate-500">Đang tải nội dung câu hỏi...</div>
        ) : draft ? (
          <form onSubmit={onSave} className="mt-5 space-y-4">
            <label className="block text-sm font-semibold text-slate-700">
              Nội dung câu hỏi
              <textarea required rows={3} value={draft.question_text} onChange={(event) => onChange('question_text', event.target.value)} className="mt-1.5 w-full resize-y rounded-xl border border-slate-200 px-3.5 py-3 text-sm leading-6 outline-none focus:border-emerald-500" />
            </label>

            <fieldset>
              <legend className="text-sm font-semibold text-slate-700">Các đáp án · chọn đáp án đúng</legend>
              <div className="mt-2 grid gap-3 sm:grid-cols-2">
                {(['A', 'B', 'C', 'D'] as const).map((letter) => {
                  const field = `option_${letter.toLowerCase()}` as 'option_a' | 'option_b' | 'option_c' | 'option_d'
                  return (
                    <label key={letter} className={`rounded-xl border p-3 ${draft.correct_answer === letter ? 'border-emerald-300 bg-emerald-50/60' : 'border-slate-200'}`}>
                      <span className="flex items-center gap-2 text-xs font-bold text-slate-600">
                        <input type="radio" name="correct-answer" value={letter} checked={draft.correct_answer === letter} onChange={() => onChange('correct_answer', letter)} className="accent-emerald-700" />
                        Đáp án {letter}{draft.correct_answer === letter ? ' · Đúng' : ''}
                      </span>
                      <textarea required rows={2} value={draft[field]} onChange={(event) => onChange(field, event.target.value)} aria-label={`Nội dung đáp án ${letter}`} className="mt-2 w-full resize-y rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm leading-5 outline-none focus:border-emerald-500" />
                    </label>
                  )
                })}
              </div>
            </fieldset>

            <label className="block text-sm font-semibold text-slate-700">
              Giải thích
              <textarea rows={4} value={draft.explanation ?? ''} onChange={(event) => onChange('explanation', event.target.value)} className="mt-1.5 w-full resize-y rounded-xl border border-slate-200 px-3.5 py-3 text-sm leading-6 outline-none focus:border-emerald-500" />
            </label>

            {report && (
              <label className="block text-sm font-semibold text-slate-700">
                Tin nhắn gửi tới người báo lỗi
                <textarea
                  required
                  maxLength={3000}
                  rows={3}
                  value={reportMessage}
                  onChange={(event) => onReportMessageChange(event.target.value)}
                  placeholder="Nhập nội dung thông báo riêng gửi tới người dùng..."
                  className="mt-1.5 w-full resize-y rounded-xl border border-slate-200 px-3.5 py-3 text-sm leading-6 outline-none focus:border-emerald-500"
                />
                <span className="mt-1 block text-right text-[11px] font-normal text-slate-400">{reportMessage.length}/3000</span>
              </label>
            )}

            <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-4">
              <button type="button" onClick={onClose} disabled={saving} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50">Hủy</button>
              <button type="submit" disabled={saving} className="rounded-xl bg-[#102c2b] px-4 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-900 disabled:opacity-50">
                {saving ? 'Đang lưu...' : report ? 'Lưu và gửi thông báo riêng' : 'Lưu câu hỏi'}
              </button>
            </div>
          </form>
        ) : (
          <div className="py-8 text-center text-sm text-slate-500">Không có dữ liệu câu hỏi để chỉnh sửa.</div>
        )}
      </section>
    </div>
  )
}

function DailyActivityChart({ data, loading }: { data: DailyActivity[]; loading: boolean }) {
  const width = 900
  const height = 300
  const padding = { top: 18, right: 24, bottom: 42, left: 44 }
  const plotWidth = width - padding.left - padding.right
  const plotHeight = height - padding.top - padding.bottom
  const series = [
    { key: 'registrations' as const, label: 'Đăng ký', color: '#059669' },
    { key: 'daily_logins' as const, label: 'Người đăng nhập', color: '#0f766e' },
    { key: 'study_sessions' as const, label: 'Lượt ôn', color: '#2563eb' },
    { key: 'reports' as const, label: 'Báo lỗi', color: '#f59e0b' },
    { key: 'requests' as const, label: 'Yêu cầu', color: '#8b5cf6' },
  ]
  const maxValue = Math.max(1, ...data.flatMap((day) => series.map(({ key }) => day[key])))
  const x = (index: number) => padding.left + (data.length <= 1 ? plotWidth / 2 : (index / (data.length - 1)) * plotWidth)
  const y = (value: number) => padding.top + plotHeight - (value / maxValue) * plotHeight
  const xLabels = data.length <= 7
    ? data.map((_, index) => index)
    : [0, 3, 6, 9, 13].filter((index) => index < data.length)
  const totals = series.map(({ key, label, color }) => ({
    key,
    label,
    color,
    value: data.reduce((sum, day) => sum + day[key], 0),
  }))

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.14em] text-emerald-800">14 ngày gần nhất</p>
          <h2 className="mt-1 text-lg font-bold text-slate-900">Hoạt động theo ngày</h2>
          <p className="mt-1 text-sm text-slate-500">Người đăng nhập là số tài khoản duy nhất mỗi ngày; các chỉ số khác là tổng lượt phát sinh.</p>
        </div>
        <div className="grid grid-cols-2 gap-x-5 gap-y-2 sm:grid-cols-5">
          {totals.map((item) => (
            <div key={item.key} className="min-w-[74px]">
              <p className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: item.color }} />
                {item.label}
              </p>
              <p className="mt-0.5 pl-3.5 text-sm font-bold text-slate-900">{item.value.toLocaleString('vi-VN')}</p>
            </div>
          ))}
        </div>
      </div>

      {loading && data.length === 0 ? (
        <div className="flex h-64 items-center justify-center text-sm text-slate-500">Đang tải thống kê theo ngày...</div>
      ) : data.length === 0 ? (
        <div className="flex h-64 items-center justify-center text-sm text-slate-500">Chưa có dữ liệu hoạt động trong khoảng thời gian này.</div>
      ) : (
        <div className="mt-4 w-full overflow-hidden">
          <svg
            viewBox={`0 0 ${width} ${height}`}
            role="img"
            aria-label="Biểu đồ hoạt động 14 ngày gồm đăng ký, người đăng nhập, lượt ôn, báo lỗi và yêu cầu"
            className="h-auto w-full"
          >
            {[0, 0.25, 0.5, 0.75, 1].map((fraction) => {
              const value = Math.round(maxValue * fraction)
              const lineY = y(value)
              return (
                <g key={fraction}>
                  <line x1={padding.left} x2={width - padding.right} y1={lineY} y2={lineY} stroke="#e2e8f0" strokeDasharray={fraction === 0 ? undefined : '4 5'} />
                  <text x={padding.left - 10} y={lineY + 4} textAnchor="end" fontSize="11" fill="#94a3b8">{value}</text>
                </g>
              )
            })}
            {series.map((item) => (
              <g key={item.key}>
                <polyline
                  points={data.map((day, index) => `${x(index)},${y(day[item.key])}`).join(' ')}
                  fill="none"
                  stroke={item.color}
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
                {data.map((day, index) => (
                  <circle key={`${item.key}-${day.activity_date}`} cx={x(index)} cy={y(day[item.key])} r="3.5" fill="white" stroke={item.color} strokeWidth="2">
                    <title>{`${day.activity_date}: ${item.label} ${day[item.key]}`}</title>
                  </circle>
                ))}
              </g>
            ))}
            {xLabels.map((index) => (
              <text key={data[index].activity_date} x={x(index)} y={height - 13} textAnchor="middle" fontSize="11" fill="#64748b">
                {new Date(`${data[index].activity_date}T12:00:00Z`).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', timeZone: 'UTC' })}
              </text>
            ))}
          </svg>
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 border-t border-slate-100 pt-3">
        {series.map((item) => (
          <span key={item.key} className="inline-flex items-center gap-2 text-xs text-slate-500">
            <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: item.color }} />
            {item.label}
          </span>
        ))}
      </div>
    </section>
  )
}

function ProgressBar({ value, total, color }: { value: number; total: number; color: string }) {
  const width = total > 0 ? Math.min(100, (value / total) * 100) : 0
  return <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className={`h-full rounded-full ${color}`} style={{ width: `${width}%` }} /></div>
}

function SectionIntro({ title, description, count }: { title: string; description: string; count: string }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div><h2 className="text-lg font-bold text-slate-900">{title}</h2><p className="mt-1 text-sm text-slate-500">{description}</p></div>
      <span className="rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 ring-1 ring-slate-200">{count}</span>
    </div>
  )
}

function EmptyState({ text }: { text: string }) {
  return <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-5 py-12 text-center text-sm text-slate-500">{text}</div>
}

function RecentReports({ reports, profilesById, onOpen }: { reports: QuestionReport[]; profilesById: Map<string, AccountProfile>; onOpen: () => void }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
      <div className="flex items-center justify-between gap-3"><h2 className="font-bold text-slate-900">Báo lỗi mới nhất</h2><button onClick={onOpen} className="text-xs font-bold text-emerald-800 hover:underline">Xem tất cả</button></div>
      {reports.length === 0 ? <p className="py-8 text-center text-sm text-slate-500">Chưa có báo lỗi.</p> : <div className="mt-3 divide-y divide-slate-100">{reports.map((report) => (
        <div key={report.id} className="py-3 first:pt-1 last:pb-0">
          <div className="flex items-center justify-between gap-2"><p className="truncate text-sm font-semibold text-slate-800">{report.law_document_title}</p><span className={`shrink-0 rounded-full px-2 py-1 text-[10px] font-bold ${report.status === 'new' ? 'bg-rose-50 text-rose-700' : 'bg-slate-100 text-slate-600'}`}>{REPORT_STATUS[report.status]}</span></div>
          <p className="mt-1 line-clamp-1 text-xs text-slate-500">{report.details || report.question_text}</p>
          <p className="mt-1 break-all text-[11px] text-slate-400">{getProfileName(profilesById.get(report.user_id))} · {profilesById.get(report.user_id)?.email || 'Chưa có email'} · {report.user_id}</p>
          <p className="mt-1 text-[11px] text-slate-400">{formatDate(report.created_at)}</p>
        </div>
      ))}</div>}
    </div>
  )
}

function RecentRequests({ requests, profilesById, onOpen }: { requests: UserRequest[]; profilesById: Map<string, AccountProfile>; onOpen: () => void }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
      <div className="flex items-center justify-between gap-3"><h2 className="font-bold text-slate-900">Yêu cầu mới nhất</h2><button onClick={onOpen} className="text-xs font-bold text-emerald-800 hover:underline">Xem tất cả</button></div>
      {requests.length === 0 ? <p className="py-8 text-center text-sm text-slate-500">Chưa có yêu cầu.</p> : <div className="mt-3 divide-y divide-slate-100">{requests.map((request) => (
        <div key={request.id} className="py-3 first:pt-1 last:pb-0">
          <div className="flex items-center justify-between gap-2"><p className="text-sm font-semibold text-slate-800">{request.request_type === 'feedback' ? 'Góp ý' : 'Đề xuất đề thi'}</p><span className={`rounded-full px-2 py-1 text-[10px] font-bold ${request.status === 'new' ? 'bg-blue-50 text-blue-700' : 'bg-slate-100 text-slate-600'}`}>{REQUEST_STATUS[request.status]}</span></div>
          <p className="mt-1 line-clamp-1 text-xs text-slate-500">{request.message}</p>
          <p className="mt-1 break-all text-[11px] text-slate-400">{getProfileName(profilesById.get(request.user_id))} · {profilesById.get(request.user_id)?.email || 'Chưa có email'} · {request.user_id}</p>
          <p className="mt-1 text-[11px] text-slate-400">{formatDate(request.created_at)}</p>
        </div>
      ))}</div>}
    </div>
  )
}

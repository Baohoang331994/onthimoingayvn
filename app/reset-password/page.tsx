'use client'

import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'

export default function ResetPasswordPage() {
  const [recoveryReady, setRecoveryReady] = useState(false)
  const [checkingSession, setCheckingSession] = useState(true)
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let active = true
    void supabase.auth.getSession().then(({ data, error: sessionError }) => {
      if (!active) return
      if (sessionError) {
        console.error('Lỗi xác minh phiên khôi phục mật khẩu:', sessionError)
        setError('Không thể xác minh liên kết khôi phục mật khẩu.')
      } else {
        setRecoveryReady(Boolean(data.session))
      }
      setCheckingSession(false)
    }).catch((sessionError: unknown) => {
      if (!active) return
      console.error('Lỗi xác minh phiên khôi phục mật khẩu:', sessionError)
      setError('Không thể xác minh liên kết khôi phục mật khẩu.')
      setCheckingSession(false)
    })

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY' && session) setRecoveryReady(true)
    })

    return () => {
      active = false
      subscription.unsubscribe()
    }
  }, [])

  const updatePassword = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError('')
    setNotice('')
    if (password.length < 8) {
      setError('Mật khẩu mới cần có ít nhất 8 ký tự.')
      return
    }
    if (password !== confirmPassword) {
      setError('Mật khẩu xác nhận không khớp.')
      return
    }

    setSaving(true)
    try {
      const { error: updateError } = await supabase.auth.updateUser({ password })
      if (updateError) throw updateError
      setPassword('')
      setConfirmPassword('')
      setNotice('Đã cập nhật mật khẩu thành công.')
    } catch (caught) {
      console.error('Lỗi cập nhật mật khẩu:', caught)
      setError(caught instanceof Error ? caught.message : 'Không thể cập nhật mật khẩu.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-gradient-to-br from-emerald-100 via-teal-50 to-cyan-100 px-4">
      <section className="w-full max-w-md rounded-2xl border border-white/80 bg-white/95 p-8 shadow-xl shadow-emerald-900/5">
        <h1 className="text-center text-2xl font-bold text-slate-900">Đặt mật khẩu mới</h1>
        <p className="mt-2 text-center text-sm text-slate-500">Ôn Thi Mỗi Ngày</p>

        {error && <p role="alert" className="mt-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
        {notice && <p role="status" className="mt-5 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</p>}

        {checkingSession ? (
          <p className="mt-6 text-center text-sm text-slate-500">Đang xác minh phiên...</p>
        ) : recoveryReady ? (
          <form onSubmit={updatePassword} className="mt-6 space-y-4">
            <label className="block text-sm font-medium text-slate-700">
              Mật khẩu mới
              <input type="password" required minLength={8} autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} className="mt-1.5 w-full rounded-lg border border-slate-300 px-4 py-2.5 text-slate-800 focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-100" />
            </label>
            <label className="block text-sm font-medium text-slate-700">
              Xác nhận mật khẩu
              <input type="password" required minLength={8} autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} className="mt-1.5 w-full rounded-lg border border-slate-300 px-4 py-2.5 text-slate-800 focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-100" />
            </label>
            <button type="submit" disabled={saving} className="w-full rounded-lg bg-emerald-700 py-2.5 font-semibold text-white transition hover:bg-emerald-800 disabled:opacity-60">
              {saving ? 'Đang lưu...' : 'Cập nhật mật khẩu'}
            </button>
          </form>
        ) : (
          <p className="mt-6 rounded-lg bg-slate-50 px-4 py-3 text-center text-sm text-slate-600">Liên kết khôi phục không hợp lệ hoặc đã hết hạn.</p>
        )}
      </section>
    </main>
  )
}

'use client'

import { Suspense, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { supabase } from '../../lib/supabase'

function RegisterForm() {
  const router = useRouter()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(false)
  const [loading, setLoading] = useState(false)
  const [captchaAnswer, setCaptchaAnswer] = useState('')

  // Captcha toán học đơn giản
  const generateCaptcha = () => {
    let a = Math.floor(Math.random() * 9) + 1
    let b = Math.floor(Math.random() * 9) + 1
    const opIndex = Math.floor(Math.random() * 3)
    const op = opIndex === 0 ? '+' : opIndex === 1 ? '−' : '×'
    if (op === '−' && a < b) { const t = a; a = b; b = t }
    const answer = op === '+' ? a + b : op === '−' ? a - b : a * b
    const text = `${a} ${op} ${b} = ?`
    const chars = text.split('').map((ch) => ({
      ch,
      rotate: Math.random() * 24 - 12,
      offsetY: Math.random() * 6 - 3,
    }))
    return { a, b, op, answer, chars }
  }

  const [captcha, setCaptcha] = useState(generateCaptcha)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')

    if (password.length < 6) {
      setError('Mật khẩu phải có ít nhất 6 kí tự')
      return
    }

    if (password !== confirmPassword) {
      setError('Mật khẩu xác nhận không khớp')
      return
    }

    if (parseInt(captchaAnswer, 10) !== captcha.answer) {
      setError('Mã xác nhận không đúng')
      setCaptcha(generateCaptcha())
      setCaptchaAnswer('')
      return
    }

    setLoading(true)

    const { data, error } = await supabase.auth.signUp({ email, password })

    if (error) {
      setError(error.message)
      setLoading(false)
      setCaptcha(generateCaptcha())
      setCaptchaAnswer('')
      return
    }

    // Tạo profile tự động (fallback nếu DB trigger chưa có)
    if (data.user) {
      await supabase.from('profiles').upsert(
        { id: data.user.id, email: data.user.email, full_name: '' },
        { onConflict: 'id' }
      )
    }

    if (data.session) {
      router.push('/')
      router.refresh()
    } else {
      setSuccess(true)
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-emerald-100 via-teal-50 to-cyan-100 px-4">
      <div className="w-full max-w-md rounded-2xl border border-white/80 bg-white/95 p-8 shadow-xl shadow-emerald-900/5">
        <div className="text-center mb-8">
          <h1 className="text-2xl font-bold text-gray-800">Đăng kí</h1>
          <p className="text-gray-500 mt-2">Ôn Thi Mỗi Ngày</p>
        </div>

        {success ? (
          <div className="rounded-lg bg-green-50 border border-green-200 text-green-700 text-sm px-4 py-3">
            Đăng kí thành công! Vui lòng kiểm tra email để xác nhận tài khoản, sau đó{' '}
            <Link href="/login" className="font-medium text-teal-700 hover:underline">
              đăng nhập
            </Link>
            .
          </div>
        ) : (
          <>
            {error && (
              <div className="mb-4 rounded-lg bg-red-50 border border-red-200 text-red-600 text-sm px-4 py-3">
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-5">
              <div>
                <label htmlFor="email" className="block text-sm font-medium text-gray-700 mb-1.5">
                  Email
                </label>
                <input
                  id="email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-lg border border-gray-300 px-4 py-2.5 text-gray-800 focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-100"
                />
              </div>

              <div>
                <label htmlFor="password" className="block text-sm font-medium text-gray-700 mb-1.5">
                  Mật khẩu
                </label>
                <div className="relative">
                  <input
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full rounded-lg border border-gray-300 px-4 py-2.5 pr-11 text-gray-800 focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-100"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                    aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                  >
                    {showPassword ? (
                      <svg xmlns="http://www.w3.org/2000/svg" className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" />
                      </svg>
                    ) : (
                      <svg xmlns="http://www.w3.org/2000/svg" className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                        <path strokeLinecap="round" strokeLinejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                      </svg>
                    )}
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor="confirmPassword" className="block text-sm font-medium text-gray-700 mb-1.5">
                  Xác nhận mật khẩu
                </label>
                <input
                  id="confirmPassword"
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full rounded-lg border border-gray-300 px-4 py-2.5 text-gray-800 focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-100"
                />
              </div>

              <div>
                <label htmlFor="captcha" className="block text-sm font-medium text-gray-700 mb-1.5">
                  Mã xác nhận
                </label>
                <div className="flex items-center gap-3">
                  <div className="rounded-lg border border-gray-300 bg-gray-50 px-4 py-2.5 select-none">
                    <span className="inline-flex text-lg font-bold text-gray-700" style={{ fontFamily: 'monospace' }}>
                      {captcha.chars.map((c, i) => (
                        <span key={i} className="inline-block" style={{ transform: `rotate(${c.rotate}deg) translateY(${c.offsetY}px)` }}>
                          {c.ch === ' ' ? '\u00A0' : c.ch}
                        </span>
                      ))}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => { setCaptcha(generateCaptcha()); setCaptchaAnswer('') }}
                    className="shrink-0 text-gray-400 hover:text-gray-600"
                    aria-label="Tạo mã khác"
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                    </svg>
                  </button>
                  <input
                    id="captcha"
                    type="text"
                    required
                    inputMode="numeric"
                    value={captchaAnswer}
                    onChange={(e) => setCaptchaAnswer(e.target.value)}
                    className="w-24 rounded-lg border border-gray-300 px-3 py-2.5 text-center text-gray-800 focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-100"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-lg bg-gradient-to-r from-emerald-600 to-teal-700 py-2.5 font-semibold text-white shadow-sm shadow-emerald-900/10 transition hover:from-emerald-700 hover:to-teal-800 disabled:opacity-60"
              >
                {loading ? 'Đang tạo tài khoản...' : 'Đăng kí'}
              </button>
            </form>

            <p className="mt-6 text-center text-sm text-gray-500">
              Đã có tài khoản?{' '}
              <Link href="/login" className="font-medium text-teal-700 hover:underline">
                Đăng nhập
              </Link>
            </p>
          </>
        )}
      </div>
    </div>
  )
}

export default function RegisterPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-emerald-100 via-teal-50 to-cyan-100">
          <span className="text-sm text-teal-800">Đang tải...</span>
        </div>
      }
    >
      <RegisterForm />
    </Suspense>
  )
}
import { Suspense } from 'react'
import { connection } from 'next/server'
import { generateCaptcha } from '../../lib/captcha'
import RegisterForm from './register-form'

async function RegistrationForm() {
  await connection()
  return <RegisterForm initialCaptcha={generateCaptcha()} />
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
      <RegistrationForm />
    </Suspense>
  )
}

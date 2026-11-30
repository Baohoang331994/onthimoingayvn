export function generateCaptcha() {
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

export type Captcha = ReturnType<typeof generateCaptcha>

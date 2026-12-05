'use client'

import { useMemo, useRef, useState } from 'react'
import { supabase } from '../../lib/supabase'

type DocumentChoice = {
  id: string
  code: string
  title: string
  short_title: string | null
}

type QuestionRecord = {
  id: number
  question_text: string
  option_a: string
  option_b: string
  option_c: string
  option_d: string
  correct_answer: 'A' | 'B' | 'C' | 'D'
  explanation: string | null
}

type QuestionDraft = Omit<QuestionRecord, 'id'>
type ImportMode = 'add' | 'update'
type ImportRow = QuestionDraft & { question_id?: number; law_document_id?: string }

const QUESTION_FIELDS = [
  'question_id',
  'question_text',
  'option_a',
  'option_b',
  'option_c',
  'option_d',
  'correct_answer',
  'explanation',
] as const

const EXCEL_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const MAX_FILE_BYTES = 10 * 1024 * 1024
const MAX_IMPORT_ROWS = 500

function normalizeText(value: string) {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
}

function questionToDraft(question: QuestionRecord): QuestionDraft {
  return {
    question_text: question.question_text,
    option_a: question.option_a,
    option_b: question.option_b,
    option_c: question.option_c,
    option_d: question.option_d,
    correct_answer: question.correct_answer,
    explanation: question.explanation ?? '',
  }
}

function readCellText(value: unknown, rowNumber: number, header: string) {
  if (value === null || value === undefined || value === '') return ''
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  throw new Error(`Ô "${header}" ở dòng ${rowNumber} phải là văn bản hoặc số, không dùng công thức.`)
}

function validateQuestion(row: ImportRow, rowNumber: number): ImportRow {
  const requiredFields = [
    ['question_text', row.question_text],
    ['option_a', row.option_a],
    ['option_b', row.option_b],
    ['option_c', row.option_c],
    ['option_d', row.option_d],
  ] as const
  const missingField = requiredFields.find(([, value]) => !value.trim())
  if (missingField) throw new Error(`Dòng ${rowNumber}: thiếu nội dung ${missingField[0]}.`)
  if (!['A', 'B', 'C', 'D'].includes(row.correct_answer)) {
    throw new Error(`Dòng ${rowNumber}: đáp án đúng phải là A, B, C hoặc D.`)
  }
  return row
}

function downloadWorkbook(buffer: ArrayBuffer, fileName: string) {
  const url = URL.createObjectURL(new Blob([buffer], { type: EXCEL_MIME_TYPE }))
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function styleHeader(row: { font: object; fill: object; alignment: object }) {
  row.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF102C2B' } }
  row.alignment = { vertical: 'middle', wrapText: true }
}

export default function QuestionEditor({ documents }: { documents: DocumentChoice[] }) {
  const [documentSearch, setDocumentSearch] = useState('')
  const [selectedDocument, setSelectedDocument] = useState<DocumentChoice | null>(null)
  const [questionSearch, setQuestionSearch] = useState('')
  const [questions, setQuestions] = useState<QuestionRecord[]>([])
  const [questionTotalCount, setQuestionTotalCount] = useState(0)
  const [exportBatch, setExportBatch] = useState(0)
  const [editingQuestion, setEditingQuestion] = useState<QuestionRecord | null>(null)
  const [draft, setDraft] = useState<QuestionDraft | null>(null)
  const [importMode, setImportMode] = useState<ImportMode>('add')
  const [importFile, setImportFile] = useState<File | null>(null)
  const [quickUpdateFile, setQuickUpdateFile] = useState<File | null>(null)
  const quickUpdateInputRef = useRef<HTMLInputElement>(null)
  const [questionLoading, setQuestionLoading] = useState(false)
  const [working, setWorking] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const filteredDocuments = useMemo(() => {
    const query = normalizeText(documentSearch.trim())
    if (!query) return documents
    return documents.filter((document) =>
      normalizeText(`${document.code} ${document.title} ${document.short_title ?? ''} ${document.id}`).includes(query),
    )
  }, [documentSearch, documents])

  const loadQuestions = async (document: DocumentChoice, search: string) => {
    setQuestionLoading(true)
    setError('')
    try {
      let query = supabase
        .from('questions')
        .select('id, question_text, option_a, option_b, option_c, option_d, correct_answer, explanation')
        .eq('law_document_id', document.id)
        .order('id', { ascending: true })
        .limit(100)

      const trimmedSearch = search.trim()
      if (/^\d+$/.test(trimmedSearch)) {
        query = query.eq('id', Number(trimmedSearch))
      } else if (trimmedSearch) {
        const pattern = trimmedSearch.replace(/[%_\\]/g, '\\$&')
        query = query.ilike('question_text', `%${pattern}%`)
      }

      const { data, error: queryError } = await query
      if (queryError) throw queryError
      const result = (data ?? []) as QuestionRecord[]
      setQuestions(result)
      setEditingQuestion((current) => result.find((question) => question.id === current?.id) ?? null)
      setDraft((current) => {
        const updated = result.find((question) => question.id === editingQuestion?.id)
        return updated ? questionToDraft(updated) : current
      })
    } catch (caught) {
      console.error('Lỗi tải câu hỏi để chỉnh sửa:', caught)
      setQuestions([])
      setError(caught instanceof Error ? caught.message : 'Không thể tải câu hỏi.')
    } finally {
      setQuestionLoading(false)
    }
  }

  const loadQuestionCount = async (document: DocumentChoice) => {
    const { count, error: countError } = await supabase
      .from('questions')
      .select('id', { count: 'exact', head: true })
      .eq('law_document_id', document.id)
    if (countError) {
      console.error('Lỗi đếm câu hỏi:', countError)
      setError(`Không đếm được câu hỏi của văn bản: ${countError.message}`)
      return
    }
    setQuestionTotalCount(count ?? 0)
  }

  const selectDocument = (document: DocumentChoice) => {
    setNotice('')
    setSelectedDocument(document)
    setQuestions([])
    setQuestionTotalCount(0)
    setExportBatch(0)
    setEditingQuestion(null)
    setDraft(null)
    setQuestionSearch('')
    setImportFile(null)
    void loadQuestions(document, '')
    void loadQuestionCount(document)
  }

  const searchQuestions = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setNotice('')
    if (selectedDocument) void loadQuestions(selectedDocument, questionSearch)
  }

  const saveQuestion = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!selectedDocument || !editingQuestion || !draft) return

    setWorking('save')
    setError('')
    setNotice('')
    try {
      validateQuestion({ ...draft }, 1)
      const { error: saveError } = await supabase.rpc('admin_import_questions', {
        target_document_id: selectedDocument.id,
        import_mode: 'update',
        question_rows: [{ question_id: editingQuestion.id, ...draft }],
      })
      if (saveError) throw saveError
      setNotice(`Đã lưu chỉnh sửa câu hỏi #${editingQuestion.id}.`)
      await loadQuestions(selectedDocument, questionSearch)
    } catch (caught) {
      console.error('Lỗi lưu câu hỏi:', caught)
      setError(caught instanceof Error ? caught.message : 'Không thể lưu câu hỏi.')
    } finally {
      setWorking('')
    }
  }

  const createTemplate = async () => {
    setWorking('template')
    setError('')
    setNotice('')
    try {
      const { default: ExcelJS } = await import('exceljs')
      const workbook = new ExcelJS.Workbook()
      const questionsSheet = workbook.addWorksheet('Questions')
      questionsSheet.addRow(QUESTION_FIELDS)
      styleHeader(questionsSheet.getRow(1))
      questionsSheet.views = [{ state: 'frozen', ySplit: 1 }]
      questionsSheet.columns = [
        { width: 14 },
        { width: 60 },
        { width: 36 },
        { width: 36 },
        { width: 36 },
        { width: 36 },
        { width: 18 },
        { width: 60 },
      ]

      const guide = workbook.addWorksheet('Instructions')
      guide.addRows([
        ['HƯỚNG DẪN NHẬP CÂU HỎI'],
        ['Chọn một văn bản trong trang quản trị trước khi nhập file.'],
        ['Chế độ Thêm: điền nội dung, bốn đáp án, đáp án đúng; question_id để trống.'],
        ['Chế độ Cập nhật: dùng file đã xuất từ hệ thống, giữ nguyên question_id.'],
        ['correct_answer chỉ nhận A, B, C hoặc D. Mỗi file tối đa 500 câu hỏi.'],
        ['Không đổi tên các cột ở dòng đầu và không nhập công thức vào ô dữ liệu.'],
        ['Cột: question_id, question_text, option_a, option_b, option_c, option_d, correct_answer, explanation'],
      ])
      guide.getColumn(1).width = 110
      guide.getRow(1).font = { bold: true, size: 14 }

      const bytes = new Uint8Array(await workbook.xlsx.writeBuffer())
      const buffer = bytes.slice().buffer as ArrayBuffer
      downloadWorkbook(buffer, 'mau-cau-hoi-on-thi.xlsx')
      setNotice('Đã tải file mẫu Excel.')
    } catch (caught) {
      console.error('Lỗi tạo file mẫu Excel:', caught)
      setError(caught instanceof Error ? caught.message : 'Không tạo được file mẫu Excel.')
    } finally {
      setWorking('')
    }
  }

  const exportQuestions = async () => {
    if (!selectedDocument) return
    setWorking('export')
    setError('')
    setNotice('')
    try {
      const { default: ExcelJS } = await import('exceljs')
      const { count, error: countError } = await supabase
        .from('questions')
        .select('id', { count: 'exact', head: true })
        .eq('law_document_id', selectedDocument.id)
      if (countError) throw countError
      if (count === null) throw new Error('Không lấy được tổng số câu hỏi của văn bản.')
      if (count === 0) throw new Error('Văn bản này chưa có câu hỏi để xuất.')
      const start = exportBatch * MAX_IMPORT_ROWS
      if (start >= count) throw new Error('Lô xuất này không còn câu hỏi. Hãy chọn lại lô đầu tiên.')
      const end = Math.min(start + MAX_IMPORT_ROWS, count)
      setQuestionTotalCount(count)

      const exportedQuestions: QuestionRecord[] = []
      for (let offset = start; offset < end; offset += 1000) {
        const { data, error: queryError } = await supabase
          .from('questions')
          .select('id, question_text, option_a, option_b, option_c, option_d, correct_answer, explanation')
          .eq('law_document_id', selectedDocument.id)
          .order('id', { ascending: true })
          .range(offset, Math.min(offset + 999, end - 1))
        if (queryError) throw queryError
        exportedQuestions.push(...((data ?? []) as QuestionRecord[]))
      }

      const workbook = new ExcelJS.Workbook()
      const sheet = workbook.addWorksheet('Questions')
      sheet.addRow(QUESTION_FIELDS)
      for (const question of exportedQuestions) {
        sheet.addRow([
          question.id,
          question.question_text,
          question.option_a,
          question.option_b,
          question.option_c,
          question.option_d,
          question.correct_answer,
          question.explanation ?? '',
        ])
      }
      styleHeader(sheet.getRow(1))
      sheet.views = [{ state: 'frozen', ySplit: 1 }]
      sheet.autoFilter = { from: 'A1', to: 'H1' }
      sheet.columns = [
        { width: 14 },
        { width: 60 },
        { width: 36 },
        { width: 36 },
        { width: 36 },
        { width: 36 },
        { width: 18 },
        { width: 60 },
      ]

      const bytes = new Uint8Array(await workbook.xlsx.writeBuffer())
      const buffer = bytes.slice().buffer as ArrayBuffer
      const safeCode = selectedDocument.code.replace(/[^a-zA-Z0-9_-]/g, '-')
      downloadWorkbook(buffer, `cau-hoi-${safeCode}-lo-${exportBatch + 1}.xlsx`)
      setNotice(`Đã xuất câu ${start + 1}–${end} trên tổng ${count.toLocaleString('vi-VN')}. Có thể dùng lô này ở chế độ Cập nhật.`)
    } catch (caught) {
      console.error('Lỗi xuất câu hỏi Excel:', caught)
      setError(caught instanceof Error ? caught.message : 'Không xuất được câu hỏi.')
    } finally {
      setWorking('')
    }
  }

  const parseWorkbook = async (file: File, mode: ImportMode, globalUpdate = false) => {
    if (globalUpdate && mode !== 'update') {
      throw new Error('Cập nhật nhanh chỉ hỗ trợ sửa câu hỏi hiện có.')
    }
    if (!globalUpdate && !selectedDocument) throw new Error('Hãy chọn văn bản trước khi nhập câu hỏi.')
    if (file.size > MAX_FILE_BYTES) throw new Error('File Excel phải nhỏ hơn 10 MB.')

    const { default: ExcelJS } = await import('exceljs')
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(await file.arrayBuffer())
    const sheet = workbook.getWorksheet('Questions') ?? workbook.worksheets[0]
    if (!sheet) throw new Error('Không tìm thấy sheet chứa dữ liệu câu hỏi.')
    if (sheet.rowCount > MAX_IMPORT_ROWS + 1) {
      throw new Error(`Mỗi file chỉ được có tối đa ${MAX_IMPORT_ROWS} dòng câu hỏi.`)
    }

    const headers = Array.from({ length: sheet.getRow(1).cellCount }, (_, index) =>
      readCellText(sheet.getRow(1).getCell(index + 1).value, 1, 'tiêu đề cột').toLowerCase(),
    )
    const headerIndexes = new Map(headers.map((header, index) => [header, index + 1]))
    const requiredHeaders = globalUpdate ? [...QUESTION_FIELDS, 'law_document_id'] : QUESTION_FIELDS
    const missingHeader = requiredHeaders.find((header) => !headerIndexes.has(header))
    if (missingHeader) throw new Error(`Thiếu cột "${missingHeader}" trong file Excel.`)

    const rows: ImportRow[] = []
    for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
      const row = sheet.getRow(rowNumber)
      const valueFor = (header: string) => {
        const column = headerIndexes.get(header)
        return column ? readCellText(row.getCell(column).value, rowNumber, header) : ''
      }
      const content = requiredHeaders.map(valueFor)
      if (content.every((value) => !value)) continue

      const answer = valueFor('correct_answer').toUpperCase()
      const rowData: ImportRow = {
        question_text: valueFor('question_text'),
        option_a: valueFor('option_a'),
        option_b: valueFor('option_b'),
        option_c: valueFor('option_c'),
        option_d: valueFor('option_d'),
        correct_answer: answer as QuestionDraft['correct_answer'],
        explanation: valueFor('explanation'),
      }

      if (globalUpdate) {
        const documentId = valueFor('law_document_id')
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(documentId)) {
          throw new Error(`Dòng ${rowNumber}: law_document_id phải là UUID hợp lệ.`)
        }
        rowData.law_document_id = documentId
      }

      if (mode === 'update') {
        const questionId = Number(valueFor('question_id'))
        if (!Number.isSafeInteger(questionId) || questionId < 1) {
          throw new Error(`Dòng ${rowNumber}: question_id phải là số nguyên dương.`)
        }
        rowData.question_id = questionId
      } else if (valueFor('question_id')) {
        throw new Error(`Dòng ${rowNumber}: file có question_id; hãy chọn chế độ Cập nhật để tránh thêm trùng câu hỏi.`)
      }
      rows.push(validateQuestion(rowData, rowNumber))
      if (rows.length > MAX_IMPORT_ROWS) {
        throw new Error(`Mỗi file chỉ được có tối đa ${MAX_IMPORT_ROWS} câu hỏi.`)
      }
    }

    if (rows.length === 0) throw new Error('File không có câu hỏi nào để nhập.')
    return rows
  }

  const importQuestions = async () => {
    if (!selectedDocument || !importFile) return
    setWorking('import')
    setError('')
    setNotice('')
    try {
      const rows = await parseWorkbook(importFile, importMode)
      const { data, error: importError } = await supabase.rpc('admin_import_questions', {
        target_document_id: selectedDocument.id,
        import_mode: importMode,
        question_rows: rows,
      })
      if (importError) throw importError
      const count = Number(data ?? rows.length)
      setNotice(importMode === 'add'
        ? `Đã thêm ${count.toLocaleString('vi-VN')} câu hỏi vào ${selectedDocument.code}.`
        : `Đã cập nhật ${count.toLocaleString('vi-VN')} câu hỏi trong ${selectedDocument.code}.`)
      setImportFile(null)
      await Promise.all([
        loadQuestions(selectedDocument, questionSearch),
        loadQuestionCount(selectedDocument),
      ])
    } catch (caught) {
      console.error('Lỗi nhập câu hỏi từ Excel:', caught)
      setError(caught instanceof Error ? caught.message : 'Không thể nhập câu hỏi từ file Excel.')
    } finally {
      setWorking('')
    }
  }

  const importQuickUpdates = async () => {
    if (!quickUpdateFile) return
    setWorking('quick-update')
    setError('')
    setNotice('')
    try {
      const rows = await parseWorkbook(quickUpdateFile, 'update', true)
      const questionRows = rows.map((row, index) => {
        if (!row.question_id || !row.law_document_id) {
          throw new Error(`Dòng ${index + 2}: thiếu question_id hoặc law_document_id.`)
        }
        return {
          question_id: row.question_id,
          law_document_id: row.law_document_id,
          question_text: row.question_text,
          option_a: row.option_a,
          option_b: row.option_b,
          option_c: row.option_c,
          option_d: row.option_d,
          correct_answer: row.correct_answer,
          explanation: row.explanation,
        }
      })
      const { data, error: importError } = await supabase.rpc('admin_update_questions_by_id', {
        question_rows: questionRows,
      })
      if (importError) throw importError
      const count = Number(data ?? questionRows.length)
      setQuickUpdateFile(null)
      if (quickUpdateInputRef.current) quickUpdateInputRef.current.value = ''
      setNotice(`Đã cập nhật ${count.toLocaleString('vi-VN')} câu hỏi theo ID trên các văn bản tương ứng.`)
      if (selectedDocument) {
        await Promise.all([
          loadQuestions(selectedDocument, questionSearch),
          loadQuestionCount(selectedDocument),
        ])
      }
    } catch (caught) {
      console.error('Lỗi cập nhật nhanh câu hỏi từ Excel:', caught)
      setError(caught instanceof Error ? caught.message : 'Không thể cập nhật câu hỏi từ file Excel.')
    } finally {
      setWorking('')
    }
  }

  const updateDraft = (field: keyof QuestionDraft, value: string) => {
    setDraft((current) => current ? { ...current, [field]: value } : current)
  }

  return (
    <section className="space-y-5">
      <div>
        <h2 className="text-lg font-bold text-slate-900">Chỉnh sửa văn bản và câu hỏi</h2>
        <p className="mt-1 text-sm text-slate-500">Tìm văn bản theo số hiệu, tên hoặc UUID; chỉnh sửa từng câu hoặc nhập/xuất file Excel.</p>
      </div>

      {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</p>}
      {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</p>}

      <section className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="font-bold text-emerald-950">Cập nhật nhanh bằng Excel · không cần chọn văn bản</h3>
            <p className="mt-1 max-w-3xl text-sm leading-5 text-emerald-900/80">
              Dùng file xuất từ bảng “100 câu được chọn đúng/sai nhiều nhất”. Hệ thống đối chiếu question_id và law_document_id, chỉ sửa câu hiện có.
            </p>
          </div>
          <span className="rounded-full bg-white px-3 py-1 text-[11px] font-semibold text-emerald-800">Tối đa {MAX_IMPORT_ROWS} câu/file</span>
        </div>
        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          <input
            ref={quickUpdateInputRef}
            type="file"
            accept=".xlsx"
            aria-label="Chọn file Excel để cập nhật nhanh câu hỏi theo ID"
            onChange={(event) => setQuickUpdateFile(event.target.files?.[0] ?? null)}
            className="min-w-0 flex-1 rounded-xl border border-emerald-200 bg-white px-2 py-2 text-xs text-slate-600 file:mr-2 file:rounded-lg file:border-0 file:bg-emerald-50 file:px-2 file:py-1.5 file:text-xs file:font-semibold"
          />
          <button type="button" disabled={working !== '' || !quickUpdateFile} onClick={() => void importQuickUpdates()} className="shrink-0 rounded-xl bg-emerald-800 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-emerald-900 disabled:cursor-not-allowed disabled:opacity-50">
            {working === 'quick-update' ? 'Đang cập nhật...' : 'Cập nhật theo ID'}
          </button>
        </div>
        {quickUpdateFile && <p className="mt-2 truncate text-[11px] text-emerald-900/70">{quickUpdateFile.name} · {(quickUpdateFile.size / 1024).toFixed(0)} KB</p>}
      </section>

      <div className="grid items-start gap-5 xl:grid-cols-[310px_minmax(0,1fr)]">
        <aside className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <label htmlFor="law-document-search" className="text-xs font-bold text-slate-700">Tìm văn bản</label>
          <input
            id="law-document-search"
            value={documentSearch}
            onChange={(event) => setDocumentSearch(event.target.value)}
            placeholder="Số hiệu, tên hoặc UUID..."
            className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-emerald-500"
          />
          <p className="mb-2 mt-3 text-[11px] text-slate-500">{filteredDocuments.length} văn bản khớp</p>
          <div className="max-h-[55vh] space-y-1 overflow-y-auto">
            {filteredDocuments.map((document) => (
              <button
                key={document.id}
                type="button"
                onClick={() => selectDocument(document)}
                className={`w-full rounded-xl border px-3 py-3 text-left transition ${
                  selectedDocument?.id === document.id
                    ? 'border-emerald-300 bg-emerald-50'
                    : 'border-transparent hover:border-slate-200 hover:bg-slate-50'
                }`}
              >
                <span className="block text-[11px] font-bold text-emerald-800">{document.code}</span>
                <span className="mt-1 block text-sm font-semibold leading-5 text-slate-800">{document.short_title || document.title}</span>
                <span className="mt-1 block break-all text-[10px] text-slate-400">{document.id}</span>
              </button>
            ))}
            {filteredDocuments.length === 0 && <p className="px-2 py-6 text-center text-xs text-slate-500">Không tìm thấy văn bản.</p>}
          </div>
        </aside>

        {!selectedDocument ? (
          <div className="flex min-h-64 items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
            Chọn văn bản ở danh sách bên trái để xem và chỉnh sửa câu hỏi.
          </div>
        ) : (
          <div className="min-w-0 space-y-5">
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-bold text-emerald-800">{selectedDocument.code}</p>
                  <h3 className="mt-1 text-lg font-bold text-slate-900">{selectedDocument.short_title || selectedDocument.title}</h3>
                  <p className="mt-1 break-all text-[11px] text-slate-400">UUID: {selectedDocument.id}</p>
                </div>
                <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600">{questions.length}{questions.length === 100 ? '+' : ''} / {questionTotalCount.toLocaleString('vi-VN')} câu</span>
              </div>

              <div className="mt-5 grid gap-4 border-t border-slate-100 pt-4 lg:grid-cols-2">
                <div>
                  <h4 className="text-sm font-bold text-slate-800">File Excel</h4>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" disabled={working !== ''} onClick={() => void createTemplate()} className="rounded-xl border border-slate-200 px-3 py-2.5 text-xs font-bold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50">
                      {working === 'template' ? 'Đang tạo...' : 'Tải file mẫu'}
                    </button>
                    <button type="button" disabled={working !== ''} onClick={() => void exportQuestions()} className="rounded-xl bg-[#102c2b] px-3 py-2.5 text-xs font-bold text-white transition hover:bg-emerald-900 disabled:opacity-50">
                      {working === 'export' ? 'Đang xuất...' : 'Xuất câu hỏi văn bản'}
                    </button>
                    {questionTotalCount > MAX_IMPORT_ROWS && (
                      <label className="flex items-center gap-2 text-xs text-slate-600">
                        Lô
                        <select value={exportBatch} onChange={(event) => setExportBatch(Number(event.target.value))} className="rounded-lg border border-slate-200 bg-white px-2 py-2 text-xs font-semibold">
                          {Array.from({ length: Math.ceil(questionTotalCount / MAX_IMPORT_ROWS) }, (_, index) => {
                            const start = index * MAX_IMPORT_ROWS + 1
                            const end = Math.min((index + 1) * MAX_IMPORT_ROWS, questionTotalCount)
                            return <option key={index} value={index}>{start}–{end}</option>
                          })}
                        </select>
                      </label>
                    )}
                  </div>
                </div>
                <div>
                  <h4 className="text-sm font-bold text-slate-800">Thêm hoặc cập nhật bằng Excel</h4>
                  <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2">
                    <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-600">
                      <input type="radio" checked={importMode === 'add'} onChange={() => setImportMode('add')} className="accent-emerald-700" />
                      Thêm câu hỏi
                    </label>
                    <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-600">
                      <input type="radio" checked={importMode === 'update'} onChange={() => setImportMode('update')} className="accent-emerald-700" />
                      Cập nhật theo question_id
                    </label>
                  </div>
                  <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                    <input
                      type="file"
                      accept=".xlsx"
                      aria-label="Chọn file Excel câu hỏi"
                      onChange={(event) => setImportFile(event.target.files?.[0] ?? null)}
                      className="min-w-0 flex-1 rounded-xl border border-slate-200 px-2 py-2 text-xs text-slate-600 file:mr-2 file:rounded-lg file:border-0 file:bg-slate-100 file:px-2 file:py-1.5 file:text-xs file:font-semibold"
                    />
                    <button type="button" disabled={working !== '' || !importFile} onClick={() => void importQuestions()} className="shrink-0 rounded-xl bg-emerald-700 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50">
                      {working === 'import' ? 'Đang nhập...' : importMode === 'add' ? 'Thêm từ Excel' : 'Cập nhật từ Excel'}
                    </button>
                  </div>
                  {importFile && <p className="mt-2 truncate text-[11px] text-slate-500">{importFile.name} · {(importFile.size / 1024).toFixed(0)} KB · tối đa 500 câu</p>}
                </div>
              </div>
              <p className="mt-4 rounded-xl bg-amber-50 px-3 py-2.5 text-xs leading-5 text-amber-900">
                Cập nhật bằng Excel chỉ sửa các câu có question_id thuộc văn bản đang chọn; không có câu nào sẽ được thêm tự động. Dùng nút Xuất để lấy file có sẵn ID.
              </p>
            </section>

            <div className="grid items-start gap-5 2xl:grid-cols-[minmax(260px,0.8fr)_minmax(0,1.2fr)]">
              <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <form onSubmit={searchQuestions} className="flex gap-2">
                  <input
                    value={questionSearch}
                    onChange={(event) => setQuestionSearch(event.target.value)}
                    placeholder="Số câu hoặc nội dung..."
                    aria-label="Tìm câu hỏi theo ID hoặc nội dung"
                    className="min-w-0 flex-1 rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-emerald-500"
                  />
                  <button disabled={questionLoading} className="rounded-xl border border-slate-200 px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50">Tìm</button>
                </form>
                <p className="mt-2 text-[11px] leading-5 text-slate-500">Mặc định hiện 100 câu đầu tiên. Tìm theo ID câu hỏi hoặc một đoạn nội dung.</p>
                <div className="mt-3 max-h-[60vh] space-y-1 overflow-y-auto">
                  {questionLoading ? (
                    <p className="py-8 text-center text-xs text-slate-500">Đang tải câu hỏi...</p>
                  ) : questions.length === 0 ? (
                    <p className="py-8 text-center text-xs text-slate-500">Không có câu hỏi phù hợp.</p>
                  ) : questions.map((question) => (
                    <button
                      key={question.id}
                      type="button"
                      onClick={() => {
                        setEditingQuestion(question)
                        setDraft(questionToDraft(question))
                        setError('')
                        setNotice('')
                      }}
                      className={`w-full rounded-xl border p-3 text-left transition ${
                        editingQuestion?.id === question.id
                          ? 'border-emerald-300 bg-emerald-50'
                          : 'border-transparent hover:border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <span className="text-[11px] font-bold text-emerald-800">Câu #{question.id}</span>
                      <span className="mt-1 line-clamp-3 block text-xs leading-5 text-slate-700">{question.question_text}</span>
                    </button>
                  ))}
                </div>
              </section>

              {editingQuestion && draft ? (
                <form onSubmit={(event) => void saveQuestion(event)} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-xs font-bold uppercase tracking-wider text-emerald-800">Chỉnh sửa câu hỏi</p>
                      <h3 className="mt-1 text-lg font-bold text-slate-900">Câu #{editingQuestion.id}</h3>
                    </div>
                    <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600">Đáp án đúng: {draft.correct_answer}</span>
                  </div>

                  <label htmlFor="question-text" className="mt-5 block text-xs font-semibold text-slate-600">Nội dung câu hỏi</label>
                  <textarea id="question-text" required rows={4} value={draft.question_text} onChange={(event) => updateDraft('question_text', event.target.value)} className="mt-1.5 w-full resize-y rounded-xl border border-slate-200 px-3.5 py-3 text-sm leading-6 outline-none focus:border-emerald-500" />

                  <fieldset className="mt-4 space-y-3">
                    <legend className="text-xs font-semibold text-slate-600">Đáp án lựa chọn · chọn đáp án đúng</legend>
                    {(['A', 'B', 'C', 'D'] as const).map((letter) => {
                      const field = `option_${letter.toLowerCase()}` as 'option_a' | 'option_b' | 'option_c' | 'option_d'
                      return (
                        <div key={letter} className={`flex items-start gap-3 rounded-xl border p-3 ${draft.correct_answer === letter ? 'border-emerald-300 bg-emerald-50/60' : 'border-slate-200'}`}>
                          <input type="radio" name="correct-answer" value={letter} checked={draft.correct_answer === letter} onChange={() => updateDraft('correct_answer', letter)} aria-label={`Đặt lựa chọn ${letter} là đáp án đúng`} className="mt-2 h-4 w-4 accent-emerald-700" />
                          <label htmlFor={`option-${letter}`} className="mt-1 text-xs font-bold text-slate-600">{letter}</label>
                          <textarea id={`option-${letter}`} required rows={2} value={draft[field]} onChange={(event) => updateDraft(field, event.target.value)} className="min-w-0 flex-1 resize-y rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm leading-5 outline-none focus:border-emerald-500" />
                        </div>
                      )
                    })}
                  </fieldset>

                  <label htmlFor="question-explanation" className="mt-4 block text-xs font-semibold text-slate-600">Giải thích (không bắt buộc)</label>
                  <textarea id="question-explanation" rows={3} value={draft.explanation ?? ''} onChange={(event) => updateDraft('explanation', event.target.value)} className="mt-1.5 w-full resize-y rounded-xl border border-slate-200 px-3.5 py-3 text-sm leading-6 outline-none focus:border-emerald-500" />

                  <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
                    <p className="text-xs text-slate-500">Các thay đổi sẽ áp dụng ngay cho những bài ôn tập tiếp theo.</p>
                    <button type="submit" disabled={working === 'save'} className="rounded-xl bg-emerald-700 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-800 disabled:opacity-50">
                      {working === 'save' ? 'Đang lưu...' : 'Lưu câu hỏi'}
                    </button>
                  </div>
                </form>
              ) : (
                <div className="flex min-h-64 items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
                  Chọn một câu hỏi để chỉnh sửa nội dung, đáp án và giải thích.
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  )
}

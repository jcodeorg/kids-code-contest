import ExcelJS from 'exceljs'

export type ExportRow = Record<string, string | number | boolean | null>

export type ContestExport = {
  contest: ExportRow
  entries: ExportRow[]
  works: ExportRow[]
  evaluations: ExportRow[]
  users: ExportRow[]
  reviewerRoles: ExportRow[]
}

const SHEETS: { name: string; key: keyof Omit<ContestExport, 'contest'>; columns: string[] }[] = [
  {
    name: '応募・保護者',
    key: 'entries',
    columns: ['entry_id', 'contest_id', 'user_id', 'work_id', 'work_number', 'entry_type', 'team_name', 'team_members', 'name', 'name_kana', 'school_name', 'grade', 'guardian_name', 'guardian_email', 'guardian_phone', 'guardian_consent', 'guardian_consent_at', 'guardian_agreed_ip', 'status', 'is_primary_passed', 'created_at'],
  },
  {
    name: '作品',
    key: 'works',
    columns: ['work_id', 'user_id', 'title', 'category', 'has_hardware', 'short_description', 'detailed_description', 'work_url', 'video_type', 'video_location', 'thumbnail_url', 'created_at', 'updated_at'],
  },
  {
    name: '審査',
    key: 'evaluations',
    columns: ['evaluation_id', 'entry_id', 'title', 'work_number', 'grade', 'evaluator_id', 'phase', 'score_originality', 'score_skill', 'score_effort', 'score_purpose', 'score_other', 'total_score', 'public_comment', 'private_comment', 'is_comment_published', 'status', 'updated_at'],
  },
  {
    name: 'ユーザー',
    key: 'users',
    columns: ['user_id', 'email', 'name', 'name_kana', 'auth_provider', 'current_role_id', 'is_active', 'created_at', 'updated_at'],
  },
  {
    name: '審査担当ロール',
    key: 'reviewerRoles',
    columns: ['user_id', 'role_id', 'assigned_at'],
  },
]

export const EXPORT_COLUMNS = Object.fromEntries(SHEETS.map(({ key, columns }) => [key, columns])) as Record<typeof SHEETS[number]['key'], string[]>
export const CONTEST_COLUMNS = ['contest_id', 'title', 'year', 'status', 'is_active', 'entry_start_at', 'entry_end_at', 'created_at']

export class ExportDataError extends Error {}

function addSheet(workbook: ExcelJS.Workbook, name: string, columns: string[], rows: ExportRow[]) {
  if (rows.length >= 1_048_576) throw new ExportDataError(`${name}: Excelの行数上限を超えています`)
  const sheet = workbook.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] })
  sheet.addRow(columns)
  columns.forEach((_, index) => { sheet.getColumn(index + 1).width = 20 })
  sheet.getRow(1).font = { bold: true }
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } }
  for (const row of rows) {
    const values = columns.map((column) => {
      const value = row[column]
      if (value === undefined) throw new ExportDataError(`${name}: ${column} が取得できません`)
      if (typeof value === 'string') {
        if (value.length > 32_767) throw new ExportDataError(`${name}: ${column} がExcelのセル文字数上限を超えています`)
        for (const character of value) {
          const code = character.codePointAt(0)!
          if (code <= 8 || code === 11 || code === 12 || (code >= 14 && code <= 31) || code === 127 ||
              (code >= 0xd800 && code <= 0xdfff) || code === 0xfffe || code === 0xffff) {
            throw new ExportDataError(`${name}: ${column} にExcelで保存できない文字が含まれています`)
          }
        }
      }
      if (typeof value === 'number' && (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))) {
        throw new ExportDataError(`${name}: ${column} の数値を正確に出力できません`)
      }
      return value
    })
    sheet.addRow(values)
  }
}

export async function createContestWorkbook(data: ContestExport) {
  const workbook = new ExcelJS.Workbook()
  addSheet(workbook, 'コンテスト', CONTEST_COLUMNS, [data.contest])
  for (const sheet of SHEETS) addSheet(workbook, sheet.name, sheet.columns, data[sheet.key])
  return workbook.xlsx.writeBuffer()
}

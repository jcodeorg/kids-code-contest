import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import ts from 'typescript'
import ExcelJS from 'exceljs'

const source = fs.readFileSync(new URL('./contest-export.ts', import.meta.url), 'utf8')
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2017, esModuleInterop: true } }).outputText
const exports = {}
const load = vm.runInThisContext(`(function(exports, require) { ${js}\n})`)
load(exports, createRequire(import.meta.url))

function row(columns, values = {}) {
  return Object.assign(Object.fromEntries(columns.map((key) => [key, null])), values)
}

function sample() {
  return {
    contest: row(exports.CONTEST_COLUMNS, { contest_id: 1, title: '大会' }),
    entries: [row(exports.EXPORT_COLUMNS.entries, { entry_id: 1, work_id: 2, work_number: 'A-001', grade: '5年', name: '=1+1', guardian_phone: '001234', guardian_consent_token: 'secret' })],
    works: [row(exports.EXPORT_COLUMNS.works, { work_id: 2, title: '作品', detailed_description: '説明\n本文' })],
    evaluations: [row(exports.EXPORT_COLUMNS.evaluations, { entry_id: 1, title: '作品', work_number: 'A-001', grade: '5年', score_other: 4.3, private_comment: '非公開' })],
    users: [],
    reviewerRoles: [],
  }
}

test('writes all sheets with raw values, safe text cells and no consent token', async () => {
  const buffer = await exports.createContestWorkbook(sample())
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(buffer)
  assert.deepEqual(workbook.worksheets.map((sheet) => sheet.name), ['コンテスト', '応募・保護者', '作品', '審査', 'ユーザー', '審査担当ロール'])
  const entries = workbook.getWorksheet('応募・保護者')
  const headers = entries.getRow(1).values
  assert.equal(headers.includes('guardian_consent_token'), false)
  assert.equal(entries.getRow(2).getCell(headers.indexOf('name')).value, '=1+1')
  assert.equal(entries.getRow(2).getCell(headers.indexOf('guardian_phone')).value, '001234')
  const evaluations = workbook.getWorksheet('審査')
  const evaluationHeaders = evaluations.getRow(1).values
  assert.equal(evaluations.getRow(2).getCell(evaluationHeaders.indexOf('title')).value, '作品')
  assert.equal(evaluations.getRow(2).getCell(evaluationHeaders.indexOf('work_number')).value, 'A-001')
  assert.equal(evaluations.getRow(2).getCell(evaluationHeaders.indexOf('grade')).value, '5年')
  assert.equal(evaluations.getRow(2).getCell(evaluationHeaders.indexOf('score_other')).value, 4.3)
  assert.equal(evaluations.getRow(2).getCell(evaluationHeaders.indexOf('private_comment')).value, '非公開')
})

test('rejects values Excel cannot preserve instead of silently truncating them', async () => {
  for (const text of ['a'.repeat(32768), 'text\u0001']) {
    const data = sample()
    data.works[0].detailed_description = text
    await assert.rejects(exports.createContestWorkbook(data), { name: 'Error' })
  }
})

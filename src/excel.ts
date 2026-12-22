import ExcelJS from 'exceljs'
type Sheet = [string, string[], (string | number)[][]]
export async function workbook(name: string, source: string, sheets: Sheet[]) {
  const wb = new ExcelJS.Workbook()
  for (const [title, labels, rows] of sheets) {
    const ws = wb.addWorksheet(title, {
      views: [{ state: 'frozen', xSplit: 1, ySplit: 3, showGridLines: false }],
    })
    ws.addRow([name + ' · ' + title])
    ws.addRow([source])
    ws.addRow(labels)
    for (const r of [1, 2]) {
      ws.mergeCells(r, 1, r, labels.length)
      const cell = ws.getCell(r, 1)
      cell.font = {
        name: 'Calibri',
        size: r === 1 ? 14 : 11,
        bold: r === 1,
        color: { argb: r === 1 ? 'FFFFFFFF' : 'FF15534C' },
      }
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: r === 1 ? 'FF163744' : 'FFE6F6F1' } }
      cell.alignment = { vertical: 'middle', indent: 1, wrapText: true }
      ws.getRow(r).height = r === 1 ? 32 : 47
    }
    const widths = labels.map((l, i) =>
      Math.min(65, Math.max(18, l.length + 7, ...rows.map((r) => String(r[i] ?? '').length + 4))),
    )
    ws.getRow(3).height = 30
    labels.forEach((l, i) => {
      ws.getColumn(i + 1).width = widths[i]
      const c = ws.getCell(3, i + 1)
      c.font = { bold: true, color: { argb: 'FFFFFFFF' } }
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF006F64' } }
      c.alignment = { vertical: 'middle', indent: 1, wrapText: true }
    })
    rows.forEach((r, j) => {
      const row = ws.addRow(r)
      row.height =
        20 * Math.max(1, ...r.map((v, i) => Math.ceil((String(v ?? '').length * 1.1) / (widths[i] - 2))))
      row.eachCell((c, col) => {
        const l = labels[col - 1]
        if (typeof c.value === 'number')
          c.numFmt = l.includes('/ngày')
            ? '#,##0.00'
            : l.includes('km')
              ? '#,##0.000'
              : l === 'Kinh độ' || l === 'Vĩ độ'
                ? '0.000000'
                : '#,##0'
        c.alignment = { vertical: 'middle', wrapText: true, indent: 1 }
        if (j % 2 === 0) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F7F6' } }
      })
    })
    ws.autoFilter = { from: { row: 3, column: 1 }, to: { row: 3 + rows.length, column: labels.length } }
    ws.pageSetup = {
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      printTitlesRow: '1:3',
    }
  }
  const result = await wb.xlsx.writeBuffer()
  return new Blob([new Uint8Array(result)], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
}

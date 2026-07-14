// Read the generated xlsx and print first few rows
const ExcelJS = require('exceljs');

(async () => {
  for (const path of [
    'E:\\cqh-图纸\\订单\\不知道谁的8.3\\钣金\\移栽机8.3_喷漆.xlsx',
    'E:\\cqh-图纸\\订单\\不知道谁的8.3\\顶升移栽输送线800x2500x750H\\钣金\\顶升移栽机构_喷漆.xlsx',
  ]) {
    console.log('\n==========', path, '==========');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(path);
    const ws = wb.worksheets[0];
    console.log('sheet name:', ws.name);
    console.log('total rows:', ws.rowCount, 'cols:', ws.columnCount);
    for (let r = 1; r <= Math.min(6, ws.rowCount); r++) {
      const row = ws.getRow(r);
      const cells = [];
      for (let c = 1; c <= 4; c++) {
        const cell = row.getCell(c);
        cells.push(cell.value == null ? '' : String(cell.value));
      }
      console.log(`  row ${r}: ${cells.join(' | ')}`);
    }
  }
})().catch(e => { console.error(e); process.exit(1); });

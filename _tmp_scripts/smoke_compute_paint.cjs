// Smoke test: import assemblyBomDb.mjs and call computePaintBomForAssembly
const path = require('path');
require('tsx/cjs');
// 实际上我们用 dynamic import + .mjs
(async () => {
  const mod = await import('file:///E:/code/code/my_typescript/server/assemblyBomDb.mjs');
  console.log('exports:', Object.keys(mod).filter(k => typeof mod[k] === 'function').sort());

  const res1 = await mod.computePaintBomForAssembly({
    assemblyPath: 'E:\\cqh-图纸\\订单\\不知道谁的8.3\\移栽机8.3.SLDASM',
  });
  console.log('\n=== 移栽机8.3 ===');
  console.log('success:', res1.success);
  console.log('message:', res1.message);
  console.log('excelPath:', res1.excelPath);
  console.log('itemCount:', res1.itemCount, '(db=' + res1.dbItemCount + ', cached=' + res1.cachedItemCount + ')');
  console.log('items (前 10):');
  for (const r of (res1.items || []).slice(0, 10)) console.log(' ', r.partName, '|', r.color, '| qty=' + r.quantity, '| src=' + r.source);

  const res2 = await mod.computePaintBomForAssembly({
    assemblyPath: 'E:\\cqh-图纸\\订单\\不知道谁的8.3\\顶升移栽输送线800x2500x750H\\顶升移栽机构.SLDASM',
  });
  console.log('\n=== 顶升移栽机构 (无 cached) ===');
  console.log('success:', res2.success);
  console.log('message:', res2.message);
  console.log('itemCount:', res2.itemCount);
  for (const r of (res2.items || [])) console.log(' ', r.partName, '|', r.color, '| qty=' + r.quantity, '| src=' + r.source);
})().catch(e => { console.error(e); process.exit(1); });

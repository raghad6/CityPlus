import ExcelJS from 'exceljs';

export const SYNTHETIC_DEPARTMENTS = [
  { name: 'دائرة الهندسة', nameEn: 'Engineering Department' },
  { name: 'دائرة المياه والصرف الصحي', nameEn: 'Water & Sanitation Department' },
  { name: 'دائرة الكهرباء والإنارة', nameEn: 'Electricity & Lighting Department' },
  { name: 'دائرة الخدمات والبيئة', nameEn: 'Services & Environment Department' },
] as const;

export const SYNTHETIC_DURA_EXPECTED = {
  headerRow: 3,
  totalRows: 40,
  created: 35,
  updated: 2,
  unchanged: 0,
  skippedTotals: 2,
  rejected: 1,
  minWarnings: 2,
  ignoredColumn: 'ملاحظات إدارية داخلية',
} as const;

/**
 * Builds a realistic 40-row synthetic Arabic municipal development-plan workbook (.xlsx).
 * Strictly synthetic data — zero real municipal or personal records.
 */
export async function buildSyntheticDuraWorkbook(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'City+ Synthetic Test Fixture';
  const ws = wb.addWorksheet('خطة التطوير 2025', { views: [{ rightToLeft: true }] });

  // Row 1: Title banner (tests auto header detection skipping non-header banner rows)
  ws.getRow(1).values = ['الخطة التطويرية التجريبية - بلدية نموذجية لعام 2025'];
  // Row 2: Blank separator row
  // Row 3: Arabic headers + 1 unmatched/ignored column
  const headers = [
    'رقم البرنامج',
    'اسم البرنامج',
    'رقم مكون المشروع',
    'اسم مكون المشروع/البرنامج',
    'القسم المسؤول',
    'أقسام مشاركة',
    'التكلفة التقديرية لكامل المشروع ×1000$',
    'التكلفة التقديرية للسنة ×1000$',
    'سنة الخطة',
    'تاريخ البدء',
    'تاريخ الانتهاء المتوقع',
    'حالة المشروع',
    'نسبة التنفيذ %',
    'ما تم صرفه خلال العام ×1000$',
    'مستوى الإنجاز',
    SYNTHETIC_DURA_EXPECTED.ignoredColumn,
  ];
  ws.getRow(3).values = headers;

  const programs = [
    { num: '1', name: 'برنامج تطوير البنية التحتية والطرق' },
    { num: '2', name: 'برنامج تحسين شبكات المياه والصرف' },
    { num: '3', name: 'برنامج الطاقة المتجددة والإنارة' },
    { num: '4', name: 'برنامج المرافق العامة والبيئة' },
  ];

  const statuses = ['لم يبدأ', 'قيد التنفيذ', 'مكتمل', 'متأخر'];
  const levels = ['ممتاز', 'جيد', 'متوسط', 'ضعيف'];
  const deptNames = SYNTHETIC_DEPARTMENTS.map((d) => d.name);

  let rowIdx = 4;

  // 34 valid unique synthetic Arabic project rows
  for (let i = 1; i <= 34; i++) {
    const prog = programs[(i - 1) % programs.length];
    const dept = deptNames[(i - 1) % deptNames.length];
    const extraDept1 = deptNames[i % deptNames.length];
    const extraDept2 = deptNames[(i + 1) % deptNames.length];
    const extraDepts = i % 3 === 0 ? `${extraDept1}، ${extraDept2}` : i % 2 === 0 ? extraDept1 : '';
    const status = statuses[(i - 1) % statuses.length];
    const level = levels[(i - 1) % levels.length];
    const compNum = `${prog.num}.${i}`;
    const totalCost = i % 5 === 0 ? `1,${100 + i * 10}` : 80 + i * 15;
    const yearCost = 40 + i * 5;
    const spent = status === 'لم يبدأ' ? 0 : status === 'مكتمل' ? yearCost : Math.round(yearCost * 0.45);
    const usePctFmt = i % 2 === 0;
    const pctValue = status === 'لم يبدأ' ? 0 : status === 'مكتمل' ? (usePctFmt ? 1 : 100) : usePctFmt ? 0.45 : 45;
    const startDate = new Date(Date.UTC(2025, (i - 1) % 6, 10));
    const dueDate = new Date(Date.UTC(2025, 6 + ((i - 1) % 6), 20));

    const row = ws.getRow(rowIdx);
    row.values = [
      prog.num,
      prog.name,
      compNum,
      `مشروع بلدي نموذجي رقم ${i} - ${prog.name.split(' ')[1]}`,
      dept,
      extraDepts,
      totalCost,
      yearCost,
      2025,
      startDate,
      dueDate,
      status,
      pctValue,
      spent,
      level,
      `مرجع داخلي #${i}`,
    ];
    if (usePctFmt) {
      row.getCell(13).numFmt = '0%';
    }
    rowIdx++;

    // Insert a completely blank separator row after row 17 (must NOT be counted in totalRows)
    if (i === 17) {
      rowIdx++;
    }
  }

  // 2 within-file duplicate/update rows (updating component 1.1 and 2.2)
  ws.getRow(rowIdx).values = [
    '1',
    programs[0].name,
    '1.1',
    `مشروع بلدي نموذجي رقم 1 - ${programs[0].name.split(' ')[1]}`,
    deptNames[0],
    '',
    95,
    45,
    2025,
    new Date(Date.UTC(2025, 0, 10)),
    new Date(Date.UTC(2025, 6, 20)),
    'قيد التنفيذ',
    65,
    30,
    'جيد',
    'تحديث لاحق داخل الملف 1',
  ];
  rowIdx++;

  ws.getRow(rowIdx).values = [
    '2',
    programs[1].name,
    '2.2',
    `مشروع بلدي نموذجي رقم 2 - ${programs[1].name.split(' ')[1]}`,
    deptNames[1],
    deptNames[2],
    110,
    50,
    2025,
    new Date(Date.UTC(2025, 1, 10)),
    new Date(Date.UTC(2025, 7, 20)),
    'قيد التنفيذ',
    0.8,
    40,
    'ممتاز',
    'تحديث لاحق داخل الملف 2',
  ];
  ws.getRow(rowIdx).getCell(13).numFmt = '0%';
  rowIdx++;

  // 1 row with unknown department + unknown status (imports with WARNING issues)
  ws.getRow(rowIdx).values = [
    '4',
    programs[3].name,
    '4.35',
    'مشروع تجريبي ببيانات تحتاج مراجعة',
    'قسم غير مسجل بالنظام',
    'قسم مشارك غير موجود',
    120,
    60,
    2025,
    'تاريخ-غير-صالح',
    new Date(Date.UTC(2025, 10, 15)),
    'حالة غير معتمدة',
    125,
    25,
    'مستوى غير معروف',
    'صف يحتوي تحذيرات متعددة',
  ];
  rowIdx++;

  // 1 non-blank row missing both componentName and programName (rejected ERROR)
  ws.getRow(rowIdx).values = [
    '99',
    '',
    '99.1',
    '',
    deptNames[0],
    '',
    50,
    20,
    2025,
    '',
    '',
    'لم يبدأ',
    0,
    0,
    '',
    'صف مرفوض لعدم وجود اسم',
  ];
  rowIdx++;

  // 2 summary/total rows (skippedTotals = 2)
  // Total row #1: total label in componentName
  ws.getRow(rowIdx).values = [
    '',
    '',
    '',
    'المجموع الكلي للخطة التطويرية',
    '',
    '',
    5500,
    2400,
    '',
    '',
    '',
    '',
    '',
    1100,
    '',
    '',
  ];
  rowIdx++;

  // Total row #2: empty componentName & programName, total label in another cell
  ws.getRow(rowIdx).values = [
    'الإجمالي الفرعي',
    '',
    '',
    '',
    '',
    '',
    1800,
    900,
    '',
    '',
    '',
    '',
    '',
    450,
    '',
    '',
  ];

  return Buffer.from(await wb.xlsx.writeBuffer());
}

/**
 * Builds a small clean workbook without within-file duplicate rows for verifying exact zero-update idempotency.
 */
export async function buildCleanSimpleWorkbook(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('مشاريع نظيفة', { views: [{ rightToLeft: true }] });
  ws.addRow([
    'رقم البرنامج',
    'اسم البرنامج',
    'رقم مكون المشروع',
    'اسم مكون المشروع/البرنامج',
    'القسم المسؤول',
    'التكلفة التقديرية لكامل المشروع ×1000$',
    'سنة الخطة',
    'حالة المشروع',
    'نسبة التنفيذ %',
  ]);
  ws.addRow(['10', 'برنامج نظيف', '10.1', 'مشروع نظيف أول', SYNTHETIC_DEPARTMENTS[0].name, 200, 2025, 'قيد التنفيذ', 40]);
  ws.addRow(['10', 'برنامج نظيف', '10.2', 'مشروع نظيف ثان', SYNTHETIC_DEPARTMENTS[1].name, 300, 2025, 'لم يبدأ', 0]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

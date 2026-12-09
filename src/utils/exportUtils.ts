import { InspectionReport, CAPARecord } from '../types';
import { getReportOql, getReportOqlDefects } from './oqlCalculator';
import {
  escapeHtml,
  sanitizeExportFilename,
  sanitizeReportHtml,
  sanitizeSpreadsheetCell,
} from './exportSecurity';

type ExcelCellValue = string | number;

function strCell(val: unknown): { value: string; type: StringConstructor } {
  return {
    value: String(sanitizeSpreadsheetCell(val)),
    type: String,
  };
}

function numCell(val: unknown): { value: number; type: NumberConstructor } {
  const num = Number(val);
  return {
    value: Number.isFinite(num) ? num : 0,
    type: Number,
  };
}

function headerRow(labels: string[]) {
  return labels.map((label) => ({
    value: label,
    type: String,
    fontWeight: 'bold' as const,
  }));
}

function triggerBlobDownload(blob: Blob, filename: string) {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  link.rel = 'noopener noreferrer';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  setTimeout(() => {
    link.remove();
    URL.revokeObjectURL(objectUrl);
  }, 1500);
}

export async function exportReportsToExcel(
  reports: InspectionReport[],
  filename: string = 'Garment_Quality_Analytics_Reports.xlsx'
) {
  const { default: writeXlsxFile } = await import('write-excel-file/universal-single-thread');

  const overviewHeaders = headerRow([
    'Sl. No',
    'Report Number',
    'Inspection Date',
    'Buyer',
    'Factory',
    'Order Number',
    'Style Number',
    'Product Description',
    'Order Qty',
    'Inspected Qty',
    'Critical Defects',
    'Major Defects',
    'Minor Defects',
    'Total Defects',
    'OQL (%)',
    'Result',
    'Inspection Level',
    'Data Status',
  ]);

  const overviewRows = reports.map((r, index) => [
    numCell(index + 1),
    strCell(r.reportNumber),
    strCell(r.inspectionDate),
    strCell(r.buyer),
    strCell(r.factory),
    strCell(r.orderNumber),
    strCell(r.styleNumber),
    strCell(r.productDescription),
    numCell(r.orderQuantity),
    numCell(r.inspectedQuantity),
    numCell(r.criticalDefectQuantity),
    numCell(r.majorDefectQuantity),
    numCell(r.minorDefectQuantity),
    numCell(r.totalDefectQuantity),
    strCell(`${getReportOql(r).toFixed(2)}%`),
    strCell(r.inspectionResult),
    strCell(r.inspectionLevel),
    strCell(r.isDemo ? 'DEMO DATA' : 'Actual Report'),
  ]);

  const defectsHeaders = headerRow([
    'Report Number',
    'Order Number',
    'Style Number',
    'Defect Sl',
    'Original Defect Description',
    'Standard Defect Name',
    'Defect Group ID',
    'Severity',
    'Defect Quantity',
    'Remarks',
  ]);

  const defectsRows: (
    | { value: string; type: StringConstructor }
    | { value: number; type: NumberConstructor }
  )[][] = [];

  reports.forEach((r) => {
    (r.defects || []).forEach((d, idx) => {
      defectsRows.push([
        strCell(r.reportNumber),
        strCell(r.orderNumber),
        strCell(r.styleNumber),
        numCell(idx + 1),
        strCell(d.originalDefectName),
        strCell(d.standardDefectName),
        strCell(d.defectGroupId),
        strCell(d.severity),
        numCell(d.defectQuantity),
        strCell(d.remarks || ''),
      ]);
    });
  });

  const safeName = sanitizeExportFilename(filename, 'Garment_Quality_Analytics_Reports.xlsx');
  const blob = await writeXlsxFile([
    {
      data: [overviewHeaders, ...overviewRows],
      sheet: 'OQL Inspection Reports',
    },
    {
      data: [defectsHeaders, ...defectsRows],
      sheet: 'Defects Breakdown',
    },
  ]).toBlob();

  triggerBlobDownload(blob, safeName);
}

export async function exportCapaToExcel(
  capas: CAPARecord[],
  filename: string = 'CAPA_Management_Log.xlsx'
) {
  const { default: writeXlsxFile } = await import('write-excel-file/universal-single-thread');

  const headers = headerRow([
    'CAPA ID',
    'Report No',
    'Buyer',
    'Order No',
    'Style No',
    'Defect Name',
    'Defect Group',
    'Severity',
    'Defect Qty',
    'Status',
    'Effectiveness',
    'Responsible Person',
    'Department',
    'Target Date',
    'Root Cause',
    'Correction',
    'Corrective Action',
    'Preventive Action',
    'Monitoring Method',
  ]);

  const rows = capas.map((c) => [
    strCell(c.capaId),
    strCell(c.reportNumber),
    strCell(c.buyer),
    strCell(c.orderNumber),
    strCell(c.styleNumber),
    strCell(c.defectName),
    strCell(c.defectGroup),
    strCell(c.defectSeverity),
    numCell(c.defectQuantity),
    strCell(c.capaStatus),
    strCell(c.effectivenessStatus),
    strCell(c.responsiblePerson),
    strCell(c.responsibleDepartment),
    strCell(c.targetCompletionDate),
    strCell(c.rootCause),
    strCell(c.correction),
    strCell(c.correctiveAction),
    strCell(c.preventiveAction),
    strCell(c.monitoringMethod),
  ]);

  const safeName = sanitizeExportFilename(filename, 'CAPA_Management_Log.xlsx');
  const blob = await writeXlsxFile([headers, ...rows], {
    sheet: 'CAPA Log',
  }).toBlob();

  triggerBlobDownload(blob, safeName);
}

export function printQualityReport(title: string, contentHtml: string) {
  if (typeof document === 'undefined') return;

  const safeTitle = escapeHtml(title);
  const safeContentHtml = sanitizeReportHtml(contentHtml);
  const generatedStr = escapeHtml(new Date().toLocaleString());
  const yearStr = escapeHtml(new Date().getFullYear());

  const html = `
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="utf-8" />
        <title>${safeTitle} - OQL: Analysis, (Garments Quality)</title>
        <style>
          body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color: #0f172a; margin: 24px; padding: 0; }
          .header { border-bottom: 2px solid #0284c7; padding-bottom: 12px; margin-bottom: 20px; display: flex; justify-content: space-between; align-items: flex-end; }
          .title { font-size: 22px; font-weight: 700; color: #0f172a; }
          .subtitle { font-size: 13px; color: #0284c7; font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em; }
          .meta { font-size: 12px; color: #64748b; text-align: right; }
          table { width: 100%; border-collapse: collapse; margin-top: 16px; font-size: 12px; }
          th { background: #f1f5f9; text-align: left; padding: 8px 10px; border: 1px solid #cbd5e1; font-weight: 600; color: #1e293b; }
          td { padding: 8px 10px; border: 1px solid #e2e8f0; }
          tr:nth-child(even) { background: #f8fafc; }
          .footer { margin-top: 30px; border-top: 1px solid #cbd5e1; padding-top: 10px; font-size: 11px; color: #64748b; text-align: center; }
          .badge-passed { background: #dcfce7; color: #166534; padding: 2px 6px; border-radius: 4px; font-weight: 600; }
          .badge-failed { background: #fee2e2; color: #991b1b; padding: 2px 6px; border-radius: 4px; font-weight: 600; }
        </style>
      </head>
      <body>
        <div class="header">
          <div>
            <div class="title">OQL: Analysis, (Garments Quality)</div>
            <div class="subtitle">Northern Fashions Ltd. &bull; OQL: Analysis</div>
          </div>
          <div class="meta">
            <div><strong>Report:</strong> ${safeTitle}</div>
            <div><strong>Generated:</strong> ${generatedStr}</div>
          </div>
        </div>
        <div>
          ${safeContentHtml}
        </div>
        <div class="footer">
          <strong>OQL: Analysis, (Garments Quality)</strong><br/>
          Confidential QMS Audit Documentation &copy; ${yearStr} Northern Fashions Ltd.
        </div>
      </body>
    </html>
  `;

  // Print via a clean hidden iframe using srcdoc (avoids window.open, document.write, and inline scripts)
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.setAttribute('aria-hidden', 'true');

  const cleanup = () => {
    setTimeout(() => {
      if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
    }, 1000);
  };

  iframe.onload = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } catch {
      // ignore print dialog blocks
    } finally {
      cleanup();
    }
  };

  iframe.srcdoc = html;
  document.body.appendChild(iframe);
}

/**
 * Export complete Quality Management Presentation as a PowerPoint (.pptx) slide deck
 * Designed for Northern Fashions Ltd. & BESTSELLER management reviews
 */
export async function exportDashboardToPptx(
  reports: InspectionReport[],
  capas: CAPARecord[],
  activeMonth?: string
) {
  const pptxModule = await import('pptxgenjs');
  const PptxGen = pptxModule.default || pptxModule;
  const pptx = new (PptxGen as any)();

  pptx.layout = 'LAYOUT_16x9';
  pptx.author = 'Northern Fashions Ltd. - OQL: Analysis';
  pptx.company = 'Northern Fashions Ltd.';
  pptx.subject = 'Quality Performance & OQL Compliance Review';

  const totalReports = reports.length;
  const totalOrder = reports.reduce((s, r) => s + (Number(r.orderQuantity) || 0), 0);
  const totalInspected = reports.reduce((s, r) => s + (Number(r.inspectedQuantity) || 0), 0);
  const totalDefects = reports.reduce((s, r) => s + (Number(r.totalDefectQuantity) || 0), 0);
  const criticalDefects = reports.reduce((s, r) => s + (Number(r.criticalDefectQuantity) || 0), 0);
  const majorDefects = reports.reduce((s, r) => s + (Number(r.majorDefectQuantity) || 0), 0);
  const minorDefects = reports.reduce((s, r) => s + (Number(r.minorDefectQuantity) || 0), 0);
  const oqlDefects = reports.reduce((s, r) => s + getReportOqlDefects(r), 0);
  const passed = reports.filter((r) => r.inspectionResult === 'PASSED').length;
  const passRate = totalReports > 0 ? ((passed / totalReports) * 100).toFixed(1) : '0.0';
  const overallOql = totalInspected > 0 ? ((oqlDefects / totalInspected) * 100).toFixed(2) : '0.00';

  // Slide 1: Cover Page
  const slide1 = pptx.addSlide();
  slide1.background = { color: '07182E' };
  slide1.addText('NORTHERN FASHIONS LTD.', {
    x: 0.8,
    y: 1.5,
    fontSize: 16,
    bold: true,
    color: '84CC16',
  });
  slide1.addText('OQL: Analysis, (Garments Quality)', {
    x: 0.8,
    y: 2.1,
    fontSize: 36,
    bold: true,
    color: 'FFFFFF',
  });
  slide1.addText(`BESTSELLER Observed Quality Level (OQL) Performance Review &bull; ${activeMonth || 'All Months'}`, {
    x: 0.8,
    y: 3.1,
    fontSize: 16,
    color: 'CBD5E1',
  });
  slide1.addText(`Generated: ${new Date().toLocaleDateString()} | Target OQL Threshold: 4.50%`, {
    x: 0.8,
    y: 4.5,
    fontSize: 12,
    color: '94A3B8',
  });

  // Slide 2: Executive KPI Summary
  const slide2 = pptx.addSlide();
  slide2.addText('Executive Quality Metrics Overview', {
    x: 0.8,
    y: 0.6,
    fontSize: 22,
    bold: true,
    color: '0F172A',
  });

  const kpiRows = [
    [
      { text: 'Key Performance Metric', options: { bold: true, fill: { color: '0F172A' }, color: 'FFFFFF' } },
      { text: 'Value / Count', options: { bold: true, fill: { color: '0F172A' }, color: 'FFFFFF' } },
      { text: 'Benchmark / Target', options: { bold: true, fill: { color: '0F172A' }, color: 'FFFFFF' } },
      { text: 'Status', options: { bold: true, fill: { color: '0F172A' }, color: 'FFFFFF' } },
    ],
    ['Inspection Reports Logged', `${totalReports} reports`, 'Daily Audits', 'Active'],
    ['Total Order Quantity', `${totalOrder.toLocaleString()} pcs`, '-', '-'],
    ['Total Inspected Quantity', `${totalInspected.toLocaleString()} pcs`, 'AQL Level II', '-'],
    ['Total Defects Found', `${totalDefects} pcs (Crit: ${criticalDefects}, Maj: ${majorDefects}, Min: ${minorDefects})`, '-', '-'],
    ['Overall Observed Quality Level (OQL)', `${overallOql}%`, '<= 4.50%', Number(overallOql) <= 4.5 ? 'On Target' : 'Exceeds Target'],
    ['Inspection Pass Rate', `${passRate}% (${passed}/${totalReports})`, '>= 90.0%', Number(passRate) >= 90 ? 'Achieved' : 'Needs Improvement'],
  ];

  slide2.addTable(kpiRows, {
    x: 0.8,
    y: 1.4,
    w: 8.5,
    colW: [2.8, 2.0, 2.2, 1.5],
    fontSize: 11,
    rowH: 0.35,
    border: { pt: 0.5, color: 'CBD5E1' },
  });

  // Slide 3: Highest Defect Breakdown
  const slide3 = pptx.addSlide();
  slide3.addText('Highest Defect Frequency & Analysis', {
    x: 0.8,
    y: 0.6,
    fontSize: 20,
    bold: true,
    color: '0F172A',
  });

  const defectMap = new Map<string, number>();
  reports.forEach((r) => {
    (r.defects || []).forEach((d) => {
      const name = d.standardDefectName || d.originalDefectName;
      defectMap.set(name, (defectMap.get(name) || 0) + (Number(d.defectQuantity) || 1));
    });
  });
  const topDefects = Array.from(defectMap.entries()).sort((a, b) => b[1] - a[1]).slice(0, 7);

  if (topDefects.length > 0) {
    const defectRows = [
      [
        { text: 'Rank', options: { bold: true, fill: { color: '0284C7' }, color: 'FFFFFF' } },
        { text: 'Defect Description', options: { bold: true, fill: { color: '0284C7' }, color: 'FFFFFF' } },
        { text: 'Quantity Affected', options: { bold: true, fill: { color: '0284C7' }, color: 'FFFFFF' } },
        { text: 'Defect Rate (% of Inspected)', options: { bold: true, fill: { color: '0284C7' }, color: 'FFFFFF' } },
      ],
      ...topDefects.map(([name, count], i) => [
        `#${i + 1}`,
        name,
        `${count} pcs`,
        totalInspected > 0 ? `${((count / totalInspected) * 100).toFixed(2)}%` : '0.00%',
      ]),
    ];
    slide3.addTable(defectRows, {
      x: 0.8,
      y: 1.4,
      w: 8.5,
      colW: [0.8, 4.5, 1.6, 1.6],
      fontSize: 11,
      rowH: 0.4,
      border: { pt: 0.5, color: 'CBD5E1' },
    });
  } else {
    slide3.addText('No defects recorded in uploaded reports.', { x: 0.8, y: 2.0, fontSize: 13, color: '64748B' });
  }

  // Slide 4: Root Cause Analysis (RCA) & CAPA Action Plans
  const slide4 = pptx.addSlide();
  slide4.addText('RCA & CAPA - Corrective & Preventive Action Plan', {
    x: 0.8,
    y: 0.6,
    fontSize: 20,
    bold: true,
    color: '0F172A',
  });

  const capaToExport = capas.length > 0 ? capas.slice(0, 5) : [];
  if (capaToExport.length > 0) {
    const capaRows = [
      [
        { text: 'SL', options: { bold: true, fill: { color: '0F172A' }, color: 'FFFFFF' } },
        { text: 'Defect Name', options: { bold: true, fill: { color: '0F172A' }, color: 'FFFFFF' } },
        { text: 'Root Cause', options: { bold: true, fill: { color: '0F172A' }, color: 'FFFFFF' } },
        { text: 'Corrective Action', options: { bold: true, fill: { color: '0F172A' }, color: 'FFFFFF' } },
        { text: 'Preventive Action', options: { bold: true, fill: { color: '0F172A' }, color: 'FFFFFF' } },
        { text: 'Responsible', options: { bold: true, fill: { color: '0F172A' }, color: 'FFFFFF' } },
        { text: 'Status', options: { bold: true, fill: { color: '0F172A' }, color: 'FFFFFF' } },
      ],
      ...capaToExport.map((c, i) => [
        `${i + 1}`,
        c.defectName,
        c.rootCause || 'Root cause analyzed via 5-Why method',
        c.correctiveAction || c.correction || 'Immediate containment & rework',
        c.preventiveAction || 'Machine calibration & operator training',
        c.responsiblePerson || 'Quality In-charge',
        c.capaStatus,
      ]),
    ];
    slide4.addTable(capaRows, {
      x: 0.5,
      y: 1.3,
      w: 9.0,
      colW: [0.5, 1.6, 1.8, 1.8, 1.7, 0.9, 0.7],
      fontSize: 9,
      rowH: 0.45,
      border: { pt: 0.5, color: 'CBD5E1' },
    });
  } else {
    slide4.addText('No active CAPA records saved yet. Create CAPAs in the RCA & CAPA module to populate presentation slides.', {
      x: 0.8,
      y: 2.0,
      fontSize: 12,
      color: '64748B',
    });
  }

  const filename = sanitizeExportFilename(
    `Northern_Fashions_QMS_Presentation_${activeMonth || 'Report'}.pptx`,
    'Northern_Fashions_QMS_Presentation.pptx'
  );
  await pptx.writeFile({ fileName: filename });
}

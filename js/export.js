const DIAS_LABEL = ["MIÉ", "JUE", "VIE", "SÁB", "DOM", "LUN", "MAR"];
const DIAS_KEYS = ["MIERCOLES", "JUEVES", "VIERNES", "SABADO", "DOMINGO", "LUNES", "MARTES"];

export function groupByEtiqueta(asignaciones = []) {
  const grupos = new Map();
  for (const row of asignaciones) {
    const key = (row.etiqueta || "Sin Etiqueta").trim();
    if (!grupos.has(key)) grupos.set(key, []);
    grupos.get(key).push(row);
  }
  return grupos;
}

export function exportSchedulePDF({ meta, asignaciones }) {
  const grupos = groupByEtiqueta(asignaciones);
  const {
    razonSocial = "Sin Razón Social", division = "N/A", sucursal = "N/A",
    departamento = "N/A", numDepto = "0000", numSemana = "--", rangoFechas = "--"
  } = meta;

  const bloquesHTML = Array.from(grupos.entries()).map(([etiqueta, items]) => {
    const filas = items.map((emp) => {
      const celdas = DIAS_KEYS.map((diaKey) => {
        const cell = emp.dias?.[diaKey] || { text: "OFF", flag: "off" };
        return `<td class="cell flag-${cell.flag || "neutral"}">${cell.text}</td>`;
      }).join("");
      return `<tr><td class="col-name">${emp.nombre}</td><td class="col-id">${emp.idHorario}</td>${celdas}<td class="col-firma"></td></tr>`;
    }).join("");

    return `
      <section class="bloque-etiqueta">
        <h3>${etiqueta} <span>(${items.length})</span></h3>
        <table>
          <thead><tr><th class="col-name">COLABORADOR</th><th class="col-id">ID</th>${DIAS_LABEL.map((d) => `<th>${d}</th>`).join("")}<th class="col-firma">FIRMA</th></tr></thead>
          <tbody>${filas}</tbody>
        </table>
      </section>`;
  }).join("");

  const win = window.open("", "_blank");
  if (!win) { alert("Permite ventanas emergentes para generar el PDF."); return; }

  win.document.write(`<!doctype html><html lang="es"><head><meta charset="utf-8" /><title>Horario Sem ${numSemana}</title>
    <style>
      @page { size: landscape; margin: 10mm; }
      body { font-family: Arial, sans-serif; color: #16221b; margin: 0; font-size: 10.5px; }
      .doc-header { display: grid; grid-template-columns: 1.5fr 1fr; border-bottom: 3px solid #1b7a43; padding-bottom: 6px; margin-bottom: 10px; }
      .doc-header h1 { margin: 0 0 4px; font-size: 15px; color: #1b7a43; }
      .meta-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 3px 10px; font-size: 10px; }
      .meta-right { text-align: right; font-size: 10px; }
      .bloque-etiqueta { margin-bottom: 12px; page-break-inside: avoid; }
      .bloque-etiqueta h3 { margin: 0 0 3px; padding: 3px 8px; background: #16221b; color: #fff; font-size: 11px; }
      table { width: 100%; border-collapse: collapse; table-layout: fixed; }
      th, td { border: 1px solid #cbd5cf; padding: 4px; text-align: center; }
      th { background: #eef3f0; font-size: 9px; }
      .col-name { width: 20%; text-align: left; font-weight: 600; }
      .col-id { width: 13%; font-size: 9px; }
      .col-firma { width: 11%; height: 22px; }
      .flag-over { background: #fde8e8; color: #b71c1c; font-weight: 700; }
      .flag-under { background: #fff8db; color: #8a6100; font-weight: 700; }
      .flag-ok { background: #e8f5ee; color: #1b7a43; font-weight: 600; }
      .flag-off { background: #eef2f0; color: #5b6b62; }
      .firmas-jefes { margin-top: 28px; display: grid; grid-template-columns: repeat(3, 1fr); gap: 28px; page-break-inside: avoid; }
      .firma-box { border-top: 1px solid #16221b; padding-top: 5px; text-align: center; font-size: 10px; }
    </style></head><body>
    <header class="doc-header">
      <div><h1>${razonSocial}</h1>
        <div class="meta-grid">
          <div><strong>División:</strong> ${division}</div><div><strong>Sucursal:</strong> ${sucursal}</div>
          <div><strong>Departamento:</strong> ${departamento}</div><div><strong>N° Depto:</strong> ${numDepto}</div>
          <div><strong>Semana:</strong> ${numSemana}</div>
        </div>
      </div>
      <div class="meta-right"><div><strong>Rango:</strong> ${rangoFechas}</div><div><strong>Fecha:</strong> ${new Date().toLocaleDateString("es-MX")}</div></div>
    </header>
    ${bloquesHTML || "<p>Sin colaboradores para exportar.</p>"}
    <footer class="firmas-jefes">
      <div class="firma-box"><strong>Elaboró</strong><span>Jefe de Área</span></div>
      <div class="firma-box"><strong>Revisó</strong><span>Operaciones</span></div>
      <div class="firma-box"><strong>Autorizó</strong><span>Gerencia de Sucursal</span></div>
    </footer>
    <script>window.onload = () => window.print();</script>
  </body></html>`);
  win.document.close();
}

export function exportScheduleCSV({ meta, asignaciones }) {
  const grupos = groupByEtiqueta(asignaciones);
  const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = [
    ["Razón Social", meta.razonSocial || ""].map(esc).join(","),
    ["División", meta.division || "", "Sucursal", meta.sucursal || ""].map(esc).join(","),
    ["Departamento", meta.departamento || "", "N° Depto", meta.numDepto || ""].map(esc).join(","),
    ["Semana", meta.numSemana || "", "Rango", meta.rangoFechas || ""].map(esc).join(","),
    ""
  ];
  for (const [etiqueta, items] of grupos.entries()) {
    lines.push(esc(`BLOQUE: ${etiqueta}`));
    lines.push(["COLABORADOR", "ID ASIGNADO", ...DIAS_LABEL, "FIRMA"].map(esc).join(","));
    for (const emp of items) {
      lines.push([emp.nombre, emp.idHorario, ...DIAS_KEYS.map((k) => emp.dias?.[k]?.text || "OFF"), ""].map(esc).join(","));
    }
    lines.push("");
  }
  const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `Horario_Sem${meta.numSemana || "XX"}_${meta.numDepto || "0000"}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

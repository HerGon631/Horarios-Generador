// js/export.js
export const ETIQUETA_ORDER = ["Administrativo", "Auxiliar", "Capacitación", "Apoyo"];

export function groupByEtiqueta(asignaciones = []) {
  const grupos = new Map();
  for (const row of asignaciones) {
    const key = (row.etiqueta || "Sin Etiqueta").trim();
    if (!grupos.has(key)) grupos.set(key, []);
    grupos.get(key).push(row);
  }
  const ordered = new Map();
  for (const k of ETIQUETA_ORDER) {
    if (grupos.has(k)) { ordered.set(k, grupos.get(k)); grupos.delete(k); }
  }
  for (const [k, v] of grupos.entries()) ordered.set(k, v);
  return ordered;
}

export function buildScheduleDocumentHTML({ meta, asignaciones, weekDays = [], autoPrint = false }) {
  const grupos = groupByEtiqueta(asignaciones);
  const {
    razonSocial = "Sin Razón Social",
    division = "N/A",
    sucursal = "N/A",
    departamento = "N/A",
    numDepto = "0000",
    numSemana = "--",
    rangoFechas = "--"
  } = meta;

  const days = weekDays.length
    ? weekDays
    : [
        { key: "MIERCOLES", label: "MIÉ" },
        { key: "JUEVES", label: "JUE" },
        { key: "VIERNES", label: "VIE" },
        { key: "SABADO", label: "SÁB" },
        { key: "DOMINGO", label: "DOM" },
        { key: "LUNES", label: "LUN" },
        { key: "MARTES", label: "MAR" }
      ];

  const bloquesHTML = Array.from(grupos.entries())
    .map(([etiqueta, items]) => {
      const filas = items
        .map((emp) => {
          const celdas = days
            .map((d) => {
              const cell = emp.dias?.[d.key] || { text: "OFF", flag: "off" };
              return `<td class="cell flag-${cell.flag || "neutral"}">${cell.text}</td>`;
            })
            .join("");
          return `<tr>
            <td class="col-num">${emp.numEmpleado || "-"}</td>
            <td class="col-name">
              <div class="emp-name">${emp.nombre}</div>
              <div class="emp-id">ID: ${emp.idHorario || "SIN_ID"}</div>
            </td>
            ${celdas}
            <td class="col-firma"></td>
          </tr>`;
        })
        .join("");

      return `
        <section class="bloque-etiqueta">
          <h3>${etiqueta} <span>(${items.length})</span></h3>
          <table>
            <thead>
              <tr>
                <th class="col-num">N° EMPLEADO</th>
                <th class="col-name">COLABORADOR</th>
                ${days.map((d) => `<th>${d.label}</th>`).join("")}
                <th class="col-firma">FIRMA</th>
              </tr>
            </thead>
            <tbody>${filas}</tbody>
          </table>
        </section>`;
    })
    .join("");

  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <title>Horario Sem ${numSemana}</title>
  <style>
    @page { size: landscape; margin: 10mm; }
    body { font-family: Arial, sans-serif; color: #2d3b32; margin: 0; font-size: 10.5px; background: #fff; }
    .doc-header { display: grid; grid-template-columns: 1.5fr 1fr; border-bottom: 3px solid #84bc29; padding-bottom: 6px; margin-bottom: 10px; }
    .doc-header h1 { margin: 0 0 4px; font-size: 15px; color: #63911b; }
    .meta-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 3px 10px; font-size: 10px; }
    .meta-right { text-align: right; font-size: 10px; }
    .bloque-etiqueta { margin-bottom: 12px; page-break-inside: avoid; }
    .bloque-etiqueta h3 { margin: 0 0 3px; padding: 3px 8px; background: #2d3b32; color: #fff; font-size: 11px; }
    table { width: 100%; border-collapse: collapse; table-layout: fixed; }
    th, td { border: 1px solid #cbd5cf; padding: 4px; text-align: center; word-wrap: break-word; }
    th { background: #eef7df; font-size: 9px; }
    .col-num { width: 10%; font-weight: 600; }
    .col-name { width: 24%; text-align: left; }
    .emp-name { font-weight: 700; }
    .emp-id { font-size: 8.5px; color: #5c6b61; margin-top: 2px; }
    .col-firma { width: 10%; height: 24px; }
    .flag-over { background: #fde8e8; color: #b71c1c; font-weight: 700; }
    .flag-under { background: #fff8db; color: #8a6100; font-weight: 700; }
    .flag-ok { background: #eef7df; color: #5c9e19; font-weight: 600; }
    .flag-off { background: #f1f5f0; color: #5c6b61; }
    .firmas-jefes { margin-top: 64px; padding-top: 16px; display: grid; grid-template-columns: repeat(4, 1fr); gap: 24px; page-break-inside: avoid; }
    .firma-box { border-top: 1px solid #2d3b32; padding-top: 5px; text-align: center; font-size: 9.5px; }
    .firma-box strong { display: block; margin-bottom: 2px; }
  </style>
</head>
<body>
  <header class="doc-header">
    <div>
      <h1>${razonSocial}</h1>
      <div class="meta-grid">
        <div><strong>División:</strong> ${division}</div>
        <div><strong>Sucursal:</strong> ${sucursal}</div>
        <div><strong>Departamento:</strong> ${departamento}</div>
        <div><strong>N° Depto:</strong> ${numDepto}</div>
        <div><strong>Semana:</strong> ${numSemana}</div>
      </div>
    </div>
    <div class="meta-right">
      <div><strong>Rango:</strong> ${rangoFechas}</div>
      <div><strong>Fecha de creación:</strong> ${new Date().toLocaleDateString("es-MX")}</div>
    </div>
  </header>
  ${bloquesHTML || "<p>Sin colaboradores para mostrar. Genera un horario primero.</p>"}
  <footer class="firmas-jefes">
    <div class="firma-box"><strong>Jefe de Departamento</strong><span>Elabora</span></div>
    <div class="firma-box"><strong>Subgerente de Área</strong><span>Autoriza</span></div>
    <div class="firma-box"><strong>Subgerente de RRHH</strong><span>Vo. Bo.</span></div>
    <div class="firma-box"><strong>Gerente de Operaciones</strong><span>Vo. Bo.</span></div>
  </footer>
  ${autoPrint ? "<script>window.onload = () => window.print();</script>" : ""}
</body>
</html>`;
}

export function openSchedulePrintOrPDF({ meta, asignaciones, weekDays }) {
  const win = window.open("", "_blank");
  if (!win) {
    alert("Permite ventanas emergentes para imprimir o exportar el PDF.");
    return;
  }
  win.document.write(buildScheduleDocumentHTML({ meta, asignaciones, weekDays, autoPrint: true }));
  win.document.close();
}

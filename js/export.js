import { ETIQUETA_ORDER } from "./engine.js";

export function groupByEtiqueta(asignaciones = []) {
  const map = new Map(ETIQUETA_ORDER.map((k) => [k, []]));
  for (const emp of asignaciones) {
    const key = ETIQUETA_ORDER.includes(emp.etiqueta) ? emp.etiqueta : "Auxiliar";
    map.get(key).push(emp);
  }
  return map;
}

export function buildScheduleDocumentHTML({ meta = {}, asignaciones = [], weekDays = [], autoPrint = false }) {
  const grupos = groupByEtiqueta(asignaciones);
  const sections = Array.from(grupos.entries())
    .map(([etiqueta, items]) => `
      <h3>${etiqueta} (${items.length})</h3>
      <table>
        <thead>
          <tr>
            <th>N° Emp.</th><th>Colaborador / ID</th>
            ${weekDays.map((d) => `<th>${d.label}</th>`).join("")}
          </tr>
        </thead>
        <tbody>
          ${items.map((emp) => `
            <tr>
              <td>${emp.numEmpleado || "-"}</td>
              <td><strong>${emp.nombre}</strong><br><small>ID: ${emp.idHorario}</small></td>
              ${weekDays.map((d) => `<td class="flag-${emp.dias?.[d.key]?.flag || "off"}">${emp.dias?.[d.key]?.text || "OFF"}</td>`).join("")}
            </tr>`).join("")}
        </tbody>
      </table>`)
    .join("");

  return `<!doctype html>
  <html lang="es">
  <head>
    <meta charset="utf-8" />
    <style>
      @page { size: landscape; margin: 12mm; }
      body { font-family: Arial, sans-serif; font-size: 11px; color: #222; }
      .header { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; margin-bottom: 10px; }
      table { width: 100%; border-collapse: collapse; margin-bottom: 10px; }
      th, td { border: 1px solid #999; padding: 4px 6px; text-align: left; }
      th { background: #eef7df; }
      .flag-under { background: #fff8db; color: #8a6100; font-weight: 700; }
      .flag-over { background: #fde8e8; color: #c62828; font-weight: 700; }
      .firmas { display: grid; grid-template-columns: repeat(4, 1fr); gap: 16px; margin-top: 28px; text-align: center; }
      .firma { border-top: 1px solid #333; padding-top: 4px; }
    </style>
  </head>
  <body>
    <div class="header">
      <div><strong>Razón Social:</strong> ${meta.razonSocial || "-"}</div>
      <div><strong>Sucursal:</strong> ${meta.sucursal || "-"}</div>
      <div><strong>Depto:</strong> ${meta.departamento || "-"}</div>
      <div><strong>Semana:</strong> ${meta.numSemana || "-"} (${meta.rangoFechas || "-"})</div>
    </div>
    ${sections}
    <div class="firmas">
      <div class="firma">Elaboró</div>
      <div class="firma">Jefe de Departamento</div>
      <div class="firma">Gerencia</div>
      <div class="firma">Recursos Humanos</div>
    </div>
    ${autoPrint ? "<script>window.onload=()=>window.print();</script>" : ""}
  </body></html>`;
}

export function openSchedulePrintOrPDF(params) {
  const html = buildScheduleDocumentHTML({ ...params, autoPrint: true });
  const win = window.open("", "_blank");
  if (!win) return;
  win.document.write(html);
  win.document.close();
}

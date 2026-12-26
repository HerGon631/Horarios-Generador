import { evaluateShiftDuration, buildDefaultTemplates46h } from "./templates-46h.js";
import { filtrarIncidenciasActivas } from "./incidencias.js";

const DIAS_SEMANA = ["MIERCOLES", "JUEVES", "VIERNES", "SABADO", "DOMINGO", "LUNES", "MARTES"];

function indexarIncidencias(incidencias, fechasSemanaMap) {
  const activas = filtrarIncidenciasActivas(incidencias);
  const porStaff = new Map();
  for (const inc of activas) {
    if (!porStaff.has(inc.staffId)) {
      porStaff.set(inc.staffId, { incapacidadDias: new Set(), vacacionesDias: new Set(), solicitudDescanso: new Set() });
    }
    const bucket = porStaff.get(inc.staffId);
    for (const [dia, fechaIso] of Object.entries(fechasSemanaMap)) {
      if (fechaIso >= inc.fechaInicio && fechaIso <= inc.fechaFin) {
        if (inc.tipo === "incapacidad") bucket.incapacidadDias.add(dia);
        else if (inc.tipo === "vacaciones") bucket.vacacionesDias.add(dia);
        else if (inc.tipo === "descanso") bucket.solicitudDescanso.add(dia);
      }
    }
  }
  return porStaff;
}

function scoreTemplate(template, staffInc, pesosVentaPorDia) {
  let score = 0;
  for (const dia of DIAS_SEMANA) {
    const esOff = String(template.dias?.[dia] || "").toUpperCase() === "OFF";
    const peso = pesosVentaPorDia[dia] ?? 0;
    if (esOff) {
      if (staffInc.solicitudDescanso.has(dia)) score += 100;
      if (staffInc.vacacionesDias.has(dia)) score -= 50;
      score -= peso;
    }
  }
  return score;
}

export function generateSchedule({ staffList = [], incidencias = [], templates46h = [], salesWeek = [], fechasSemanaMap = {} }) {
  const catalog = templates46h.length ? templates46h : buildDefaultTemplates46h();
  const incMap = indexarIncidencias(incidencias, fechasSemanaMap);
  const pesosVentaPorDia = Object.fromEntries(salesWeek.map((d) => [d.dia, d.pesoVenta || 0]));
  const asignaciones = [];
  const coberturaPorDia = Object.fromEntries(DIAS_SEMANA.map((d) => [d, 0]));

  for (const emp of staffList) {
    if (emp.activo === false) continue;
    const inc = incMap.get(emp.id) || { incapacidadDias: new Set(), vacacionesDias: new Set(), solicitudDescanso: new Set() };

    if (inc.incapacidadDias.size === 7) {
      asignaciones.push({
        staffId: emp.id, nombre: emp.nombre, etiqueta: emp.etiqueta || "Auxiliar",
        idHorario: "INCAPACIDAD",
        dias: Object.fromEntries(DIAS_SEMANA.map((d) => [d, { text: "INC", flag: "neutral" }]))
      });
      continue;
    }

    const mejor = [...catalog].sort((a, b) => scoreTemplate(b, inc, pesosVentaPorDia) - scoreTemplate(a, inc, pesosVentaPorDia))[0];
    const diasEvaluados = {};

    for (const dia of DIAS_SEMANA) {
      if (inc.incapacidadDias.has(dia)) { diasEvaluados[dia] = { text: "INC", flag: "neutral" }; continue; }
      if (inc.vacacionesDias.has(dia)) { diasEvaluados[dia] = { text: "VAC", flag: "neutral" }; continue; }
      const ev = evaluateShiftDuration(mejor?.dias?.[dia] || "OFF", mejor?.descripcion || "");
      diasEvaluados[dia] = ev;
      if (ev.text !== "OFF") coberturaPorDia[dia]++;
    }

    asignaciones.push({
      staffId: emp.id, nombre: emp.nombre, etiqueta: emp.etiqueta || "Auxiliar",
      idHorario: mejor?.id || "SIN_ID", dias: diasEvaluados
    });
  }

  return { asignaciones, coberturaPorDia };
}

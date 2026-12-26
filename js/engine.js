// js/engine.js
import { evaluateShiftDuration, buildDefaultTemplates46h } from "./templates-46h.js";
import { filtrarIncidenciasActivas } from "./incidencias.js";

const DAY_KEYS_BY_JS = ["DOMINGO", "LUNES", "MARTES", "MIERCOLES", "JUEVES", "VIERNES", "SABADO"];
const DAY_SHORT_BY_KEY = {
  DOMINGO: "Dom",
  LUNES: "Lun",
  MARTES: "Mar",
  MIERCOLES: "Mié",
  JUEVES: "Jue",
  VIERNES: "Vie",
  SABADO: "Sáb"
};

/**
 * Construye los 7 días reales de la semana a partir de la fecha inicial seleccionada.
 * Ej: "2026-12-30" -> [{ key: "MIERCOLES", iso: "2026-12-30", label: "Mié30" }, ...]
 */
export function buildWeekDays(startDateIso) {
  const base = startDateIso ? new Date(`${startDateIso}T12:00:00`) : new Date();
  const days = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(base);
    d.setDate(base.getDate() + i);
    const key = DAY_KEYS_BY_JS[d.getDay()];
    const iso = d.toISOString().slice(0, 10);
    const dd = String(d.getDate()).padStart(2, "0");
    days.push({ key, iso, label: `${DAY_SHORT_BY_KEY[key]}${dd}` });
  }
  return days;
}

function indexarIncidencias(incidencias, weekDays) {
  const activas = filtrarIncidenciasActivas(incidencias);
  const porStaff = new Map();
  for (const inc of activas) {
    if (!porStaff.has(inc.staffId)) {
      porStaff.set(inc.staffId, {
        incapacidadDias: new Set(),
        vacacionesDias: new Set(),
        solicitudDescanso: new Set(),
        solicitudHorario: []
      });
    }
    const bucket = porStaff.get(inc.staffId);
    for (const wd of weekDays) {
      if (wd.iso >= inc.fechaInicio && wd.iso <= inc.fechaFin) {
        if (inc.tipo === "incapacidad") bucket.incapacidadDias.add(wd.key);
        else if (inc.tipo === "vacaciones") bucket.vacacionesDias.add(wd.key);
        else if (inc.tipo === "descanso") bucket.solicitudDescanso.add(wd.key);
        else if (inc.tipo === "horario") bucket.solicitudHorario.push({ dia: wd.key, detalle: inc.detalle });
      }
    }
  }
  return porStaff;
}

function scoreTemplate(template, staffInc, pesosVentaPorDia, weekDays) {
  let score = 0;
  for (const wd of weekDays) {
    const esOff = String(template.dias?.[wd.key] || "").toUpperCase() === "OFF";
    const peso = pesosVentaPorDia[wd.key] ?? 0;
    if (esOff) {
      if (staffInc.solicitudDescanso.has(wd.key)) score += 100;
      if (staffInc.vacacionesDias.has(wd.key)) score -= 50;
      score -= peso;
    }
  }
  return score;
}

export function generateSchedule({
  staffList = [],
  incidencias = [],
  templates46h = [],
  salesWeek = [],
  weekDays = []
}) {
  const days = weekDays.length ? weekDays : buildWeekDays("2026-12-30");
  const catalog = templates46h.length ? templates46h : buildDefaultTemplates46h();
  const incMap = indexarIncidencias(incidencias, days);
  const pesosVentaPorDia = Object.fromEntries(salesWeek.map((d) => [d.dia, d.pesoVenta || 0]));
  const asignaciones = [];
  const coberturaPorDia = Object.fromEntries(days.map((d) => [d.key, 0]));

  for (const emp of staffList) {
    if (emp.activo === false) continue;

    const inc = incMap.get(emp.id) || {
      incapacidadDias: new Set(),
      vacacionesDias: new Set(),
      solicitudDescanso: new Set(),
      solicitudHorario: []
    };

    // 1. Respeta horario predeterminado si el colaborador tiene uno fijo
    let elegido = emp.defaultTemplateId
      ? catalog.find((t) => t.id === emp.defaultTemplateId)
      : null;

    // 2. Si no tiene predeterminado (o aunque tenga incapacidad), asigna un ID válido para RH
    if (!elegido) {
      elegido = [...catalog].sort(
        (a, b) =>
          scoreTemplate(b, inc, pesosVentaPorDia, days) -
          scoreTemplate(a, inc, pesosVentaPorDia, days)
      )[0];
    }

    const diasEvaluados = {};
    for (const wd of days) {
      const rawShift = elegido?.dias?.[wd.key] || "OFF";
      const esOff = String(rawShift).toUpperCase() === "OFF";

      // Incapacidad: absorbe descanso (se muestra INC) pero mantiene ID asignado para RH
      if (inc.incapacidadDias.has(wd.key)) {
        diasEvaluados[wd.key] = { text: "INC", flag: "neutral" };
        continue;
      }

      // Vacaciones: NO consume descanso (si el ID tiene OFF ese día, se respeta OFF)
      if (inc.vacacionesDias.has(wd.key)) {
        diasEvaluados[wd.key] = esOff
          ? { text: "OFF", flag: "off" }
          : { text: "VAC", flag: "neutral" };
        continue;
      }

      const ev = evaluateShiftDuration(rawShift, elegido?.descripcion || "");
      diasEvaluados[wd.key] = ev;
      if (ev.text !== "OFF") coberturaPorDia[wd.key]++;
    }

    asignaciones.push({
      staffId: emp.id,
      nombre: emp.nombre,
      puesto: emp.puesto || "",
      etiqueta: emp.etiqueta || "Auxiliar",
      idHorario: elegido?.id || catalog[0]?.id || "SIN_ID",
      dias: diasEvaluados
    });
  }

  return { asignaciones, coberturaPorDia, weekDays: days };
}

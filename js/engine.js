import { evaluateShiftDuration, buildDefaultTemplates46h, getTotalHours, normalizeShiftText } from "./templates-46h.js";
import { filtrarIncidenciasActivas } from "./incidencias.js";

export const ETIQUETA_ORDER = ["Administrativo", "Auxiliar", "Apoyo", "Capacitación"];
const ETIQUETA_RANK = Object.fromEntries(ETIQUETA_ORDER.map((t, i) => [t, ETIQUETA_ORDER.length - i]));
const DAY_KEYS_BY_JS = ["DOMINGO", "LUNES", "MARTES", "MIERCOLES", "JUEVES", "VIERNES", "SABADO"];
const DAY_SHORT_BY_KEY = {
  DOMINGO: "Dom", LUNES: "Lun", MARTES: "Mar", MIERCOLES: "Mié",
  JUEVES: "Jue", VIERNES: "Vie", SABADO: "Sáb"
};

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

export function computeWorkloadScores(salesWeek = []) {
  const maxImp = Math.max(1, ...salesWeek.map((d) => Number(d.importe || 0)));
  const maxUni = Math.max(1, ...salesWeek.map((d) => Number(d.unidades || 0)));
  const maxPed = Math.max(1, ...salesWeek.map((d) => Number(d.pedidos || 0)));

  const raw = salesWeek.map((d) => {
    const picoCount = String(d.horasPico || "").split(",").map((s) => s.trim()).filter(Boolean).length;
    const score =
      (Number(d.importe || 0) / maxImp) * 0.45 +
      (Number(d.unidades || 0) / maxUni) * 0.2 +
      (Number(d.pedidos || 0) / maxPed) * 0.25 +
      Math.min(picoCount, 4) * 0.025;
    return { dia: d.dia, score };
  });

  const total = raw.reduce((a, b) => a + b.score, 0) || 1;
  return Object.fromEntries(raw.map((r) => [r.dia, Number(((r.score / total) * 100).toFixed(1))]));
}

export function extractStartSlots(catalog = []) {
  const slots = new Set();
  for (const tpl of catalog) {
    for (const v of Object.values(tpl.dias || {})) {
      const norm = normalizeShiftText(v);
      const m = norm.match(/^(\d{2}:\d{2})-\d{2}:\d{2}$/);
      if (m) slots.add(m[1]);
    }
  }
  return Array.from(slots).sort();
}

function toMinutes(hhmm) {
  if (!hhmm || !hhmm.includes(":")) return null;
  const [h, m] = hhmm.split(":").map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
}

export function findBestTemplateForManualDraft(manualDays = {}, catalog = []) {
  if (!catalog.length) return null;
  const entries = Object.entries(manualDays).filter(([, v]) => String(v || "").trim() !== "");
  if (!entries.length) return catalog[0];

  let best = catalog[0];
  let bestScore = -Infinity;
  for (const tpl of catalog) {
    let score = 0;
    for (const [dayKey, rawVal] of entries) {
      const desired = normalizeShiftText(rawVal);
      const tplVal = normalizeShiftText(tpl.dias?.[dayKey] || "OFF");
      if ((desired === "OFF") === (tplVal === "OFF")) score += 25;
      if (desired === tplVal) score += 65;
      else if (desired !== "OFF" && tplVal !== "OFF") {
        const [dS, dE] = desired.split("-").map(toMinutes);
        const [tS, tE] = tplVal.split("-").map(toMinutes);
        if (dS !== null && tS !== null) score += Math.max(0, 35 - Math.abs(dS - tS) / 10);
        if (dE !== null && tE !== null) score += Math.max(0, 20 - Math.abs(dE - tE) / 15);
      }
    }
    if (score > bestScore) { bestScore = score; best = tpl; }
  }
  return best;
}

export const findSimilarTemplate = findBestTemplateForManualDraft;

function getShiftStartSlot(shiftRaw) {
  const norm = normalizeShiftText(shiftRaw);
  const m = norm.match(/^(\d{2}:\d{2})-\d{2}:\d{2}$/);
  return m ? m[1] : "";
}

function indexarIncidencias(incidencias, weekDays, staffList) {
  const activas = filtrarIncidenciasActivas(incidencias || []);
  const staffMap = new Map(staffList.map((s) => [s.id, s]));
  const porStaff = new Map();

  for (const inc of activas) {
    if (!porStaff.has(inc.staffId)) {
      porStaff.set(inc.staffId, {
        incapacidadDias: new Set(), vacacionesDias: new Set(), solicitudDescanso: new Set(), extraOffDays: 0
      });
    }
    const bucket = porStaff.get(inc.staffId);
    const emp = staffMap.get(inc.staffId);
    const offKey = emp?.defaultOffDay || "";
    const end = new Date(`${inc.fechaFin || inc.fechaInicio}T12:00:00`);
    const cruzada = Boolean(offKey) && inc.tipo === "vacaciones" && weekDays.some(
      (wd) => wd.iso >= inc.fechaInicio && wd.iso <= (inc.fechaFin || inc.fechaInicio) && wd.key === offKey
    );
    const effEnd = new Date(end);
    if (cruzada) { effEnd.setDate(effEnd.getDate() + 1); bucket.extraOffDays += 1; }
    const effIso = effEnd.toISOString().slice(0, 10);

    for (const wd of weekDays) {
      if (wd.iso >= inc.fechaInicio && wd.iso <= effIso) {
        if (inc.tipo === "incapacidad") bucket.incapacidadDias.add(wd.key);
        else if (inc.tipo === "vacaciones") bucket.vacacionesDias.add(wd.key);
        else if (inc.tipo === "descanso") bucket.solicitudDescanso.add(wd.key);
      }
    }
  }
  return porStaff;
}

function buildEvaluatedDays(emp, tpl, manualDays, hasManual, inc, days) {
  const diasEvaluados = {};
  for (const wd of days) {
    const manualVal = hasManual ? String(manualDays?.[wd.key] || "").trim() : "";
    const rawShift = manualVal || tpl?.dias?.[wd.key] || "OFF";
    const esOff = normalizeShiftText(rawShift) === "OFF";

    if (inc.incapacidadDias.has(wd.key)) { diasEvaluados[wd.key] = { text: "INC", flag: "neutral" }; continue; }
    if (inc.vacacionesDias.has(wd.key)) { diasEvaluados[wd.key] = esOff ? { text: "OFF", flag: "off" } : { text: "VAC", flag: "neutral" }; continue; }
    const ev = evaluateShiftDuration(rawShift, tpl?.descripcion || "");
    diasEvaluados[wd.key] = { ...ev, colorOverride: tpl?.colorOverride || "" };
  }
  return diasEvaluados;
}

export function generateScheduleProposal({
  staffList = [],
  incidencias = [],
  templates46h = [],
  salesWeek = [],
  weekDays = [],
  draftAssignments = {},
  distributionRules = {},
  yellowMaxConfig = { maxPerDay: 0, tolerance: 1 },
  seed = 0
}) {
  const days = weekDays.length ? weekDays : buildWeekDays("2026-12-30");
  const catalog = templates46h.length ? templates46h : buildDefaultTemplates46h();
  const workloadByDay = computeWorkloadScores(salesWeek);
  const salesByDay = Object.fromEntries((salesWeek || []).map((d) => [d.dia, d]));
  const incMap = indexarIncidencias(incidencias, days, staffList);

  const maxYellow = Math.max(0, Number(yellowMaxConfig?.maxPerDay ?? 0));
  const tolerance = Math.max(0, Number(yellowMaxConfig?.tolerance ?? 1));
  const DIST_MARGIN = 1;

  const activeSlots = Object.entries(distributionRules || {})
    .filter(([, cfg]) => Number(cfg?.cantidad ?? 0) >= 1)
    .sort(([a], [b]) => a.localeCompare(b));

  const countByDaySlot = {};
  const adminCountByDaySlot = {};
  const dayWorkCount = Object.fromEntries(days.map((d) => [d.key, 0]));
  for (const wd of days) {
    countByDaySlot[wd.key] = {};
    adminCountByDaySlot[wd.key] = {};
    for (const [slot] of activeSlots) {
      countByDaySlot[wd.key][slot] = 0;
      adminCountByDaySlot[wd.key][slot] = 0;
    }
  }

  const activeStaff = staffList.filter((e) => e.activo !== false);
  const orderedStaff = [...activeStaff].sort((a, b) => (ETIQUETA_RANK[b.etiqueta] || 0) - (ETIQUETA_RANK[a.etiqueta] || 0));
  const rotatedStaff = orderedStaff.length
    ? orderedStaff.map((_, idx) => orderedStaff[(idx + seed) % orderedStaff.length])
    : [];

  const warnings = [];
  const usedIds = new Set();

  const tplActiveByDay = Object.fromEntries(
    days.map((wd) => [
      wd.key,
      catalog.filter((t) => normalizeShiftText(t.dias?.[wd.key] || "OFF") !== "OFF").length
    ])
  );

  const capacityByDay = {};
  for (const wd of days) {
    let offCount = 0;
    for (const emp of activeStaff) {
      const inc = incMap.get(emp.id);
      if (inc?.incapacidadDias.has(wd.key) || inc?.vacacionesDias.has(wd.key) || inc?.solicitudDescanso.has(wd.key)) {
        offCount++;
      }
    }
    capacityByDay[wd.key] = { active: activeStaff.length, off: offCount, available: Math.max(0, activeStaff.length - offCount) };
  }

  const getEffectiveShift = (emp, tpl, manualDays, hasManual, inc, wdKey) => {
    if (inc.incapacidadDias.has(wdKey) || inc.vacacionesDias.has(wdKey)) return "OFF";
    const manualVal = hasManual ? String(manualDays?.[wdKey] || "").trim() : "";
    return normalizeShiftText(manualVal || tpl?.dias?.[wdKey] || "OFF");
  };

  const addCounts = (emp, tpl, manualDays, hasManual, inc, delta) => {
    for (const wd of days) {
      const sh = getEffectiveShift(emp, tpl, manualDays, hasManual, inc, wd.key);
      if (sh !== "OFF") dayWorkCount[wd.key] = Math.max(0, dayWorkCount[wd.key] + delta);

      const slot = getShiftStartSlot(sh);
      if (!slot || !Object.prototype.hasOwnProperty.call(countByDaySlot[wd.key], slot)) continue;
      countByDaySlot[wd.key][slot] = Math.max(0, countByDaySlot[wd.key][slot] + delta);
      if (emp.etiqueta === "Administrativo") {
        adminCountByDaySlot[wd.key][slot] = Math.max(0, adminCountByDaySlot[wd.key][slot] + delta);
      }
    }
  };

  const scoreCandidate = (emp, tpl, inc, empIdx, catIdx) => {
    let s = 0;
    for (const wd of days) {
      const blocked = inc.incapacidadDias.has(wd.key) || inc.vacacionesDias.has(wd.key);
      const sh = blocked ? "OFF" : normalizeShiftText(tpl.dias?.[wd.key] || "OFF");
      const isOff = sh === "OFF";

      if (!isOff && dayWorkCount[wd.key] === 0) s += 1600;
      else if (!isOff && dayWorkCount[wd.key] < Math.max(1, Math.floor(capacityByDay[wd.key].available * 0.5))) s += 180;

      if (!blocked && emp.defaultOffDay === wd.key) {
        if (isOff) s += 160;
        else s += dayWorkCount[wd.key] === 0 ? 900 : -240;
      }

      const sale = salesByDay[wd.key];
      if (!isOff && sale?.operacionInicio && sale?.operacionFin) {
        const [tS, tE] = sh.split("-").map(toMinutes);
        const oS = toMinutes(sale.operacionInicio);
        const oE = toMinutes(sale.operacionFin);
        if (tS !== null && tE !== null && oS !== null && oE !== null) {
          const diff = Math.abs(tS - oS) + Math.abs(tE - oE);
          s += Math.max(0, 80 - diff / 8);
        }
      }

      const slot = getShiftStartSlot(sh);
      if (!slot) continue;
      const cfg = distributionRules?.[slot];
      const req = Number(cfg?.cantidad || 0);
      if (req < 1) continue;

      const cur = countByDaySlot[wd.key]?.[slot] || 0;
      const adminCur = adminCountByDaySlot[wd.key]?.[slot] || 0;
      const allowedTags = Array.isArray(cfg?.etiquetas) ? cfg.etiquetas : [];
      const tagOk = !allowedTags.length || allowedTags.includes(emp.etiqueta);

      if (cur === 0) s += 520;
      else if (cur < req) s += 260 * (req - cur);
      else if (cur < req + DIST_MARGIN) s += 30;
      else s -= 110;

      if (emp.etiqueta === "Administrativo" && adminCur === 0) s += 240;
      if (tagOk) s += 70;
      else s -= 70;

      if (!isOff) s += (Number(workloadByDay[wd.key] || 0) * 0.25) + getTotalHours(sh) * 0.5;
    }

    if (usedIds.has(tpl.id)) s -= 40;
    s += ((catIdx * 13 + empIdx * 7 + seed * 19) % 17);
    return s;
  };

  const rows = rotatedStaff.map((emp, empIdx) => {
    const inc = incMap.get(emp.id) || {
      incapacidadDias: new Set(), vacacionesDias: new Set(), solicitudDescanso: new Set(), extraOffDays: 0
    };
    if (inc.extraOffDays > 0) warnings.push(`${emp.nombre}: vacaciones + descanso OFF (+${inc.extraOffDays} día).`);

    const rawDraft = draftAssignments?.[emp.id] || null;
    const manualDays = rawDraft?.dias && typeof rawDraft.dias === "object" ? rawDraft.dias : rawDraft;
    const hasManual = manualDays && Object.values(manualDays).some((v) => String(v || "").trim() !== "");

    let elegido = catalog[0];
    if (hasManual) {
      elegido = findBestTemplateForManualDraft(manualDays, catalog);
      warnings.push(`${emp.nombre}: borrador resuelto a ID ${elegido?.id || "SIN_ID"}.`);
    } else {
      let bestScore = -Infinity;
      for (let i = 0; i < catalog.length; i++) {
        const tpl = catalog[i];
        const s = scoreCandidate(emp, tpl, inc, empIdx, i);
        if (s > bestScore) { bestScore = s; elegido = tpl; }
      }
    }

    if (elegido?.id) usedIds.add(elegido.id);
    addCounts(emp, elegido, manualDays, hasManual, inc, +1);
    return { emp, inc, manualDays, hasManual, tpl: elegido };
  });

  const computeGlobalPenalty = () => {
    let p = 0;
    for (const wd of days) {
      if (capacityByDay[wd.key].available > 0 && dayWorkCount[wd.key] === 0) p += 10000;
      for (const [slot, cfg] of activeSlots) {
        const req = Number(cfg.cantidad || 0);
        const cur = countByDaySlot[wd.key]?.[slot] || 0;
        if (cur === 0) p += 800;
        else if (cur < req) p += 200 * (req - cur);
      }
    }
    return p;
  };

  for (let pass = 0; pass < 3; pass++) {
    for (const row of rows) {
      if (row.hasManual) continue;
      const currentPenalty = computeGlobalPenalty();
      if (currentPenalty === 0) break;

      addCounts(row.emp, row.tpl, row.manualDays, false, row.inc, -1);
      let bestTpl = row.tpl;
      let bestPenalty = currentPenalty;

      for (const cand of catalog) {
        addCounts(row.emp, cand, row.manualDays, false, row.inc, +1);
        const p = computeGlobalPenalty();
        addCounts(row.emp, cand, row.manualDays, false, row.inc, -1);
        if (p < bestPenalty) { bestPenalty = p; bestTpl = cand; }
      }
      row.tpl = bestTpl;
      addCounts(row.emp, row.tpl, row.manualDays, false, row.inc, +1);
    }
  }

  // Respaldo duro: si algún día con disponibilidad sigue en 0, forzar un ID que trabaje ese día
  for (const wd of days) {
    if (capacityByDay[wd.key].available === 0 || dayWorkCount[wd.key] > 0) continue;
    const candidateTpl = catalog.find((t) => normalizeShiftText(t.dias?.[wd.key] || "OFF") !== "OFF");
    const targetRow = rows.find((r) => !r.hasManual);
    if (candidateTpl && targetRow) {
      addCounts(targetRow.emp, targetRow.tpl, targetRow.manualDays, false, targetRow.inc, -1);
      targetRow.tpl = candidateTpl;
      addCounts(targetRow.emp, targetRow.tpl, targetRow.manualDays, false, targetRow.inc, +1);
      warnings.push(`Respaldo aplicado en ${wd.label}: se asignó ${candidateTpl.id} a ${targetRow.emp.nombre}.`);
    }
  }

  const coberturaPorDia = Object.fromEntries(days.map((d) => [d.key, 0]));
  const yellowCountByDay = Object.fromEntries(days.map((d) => [d.key, 0]));
  const yellowDaysUsed = new Set();

  const asignaciones = rows.map(({ emp, inc, manualDays, hasManual, tpl }) => {
    const diasEvaluados = buildEvaluatedDays(emp, tpl, manualDays, hasManual, inc, days);
    for (const wd of days) {
      const cell = diasEvaluados[wd.key];
      if (cell && cell.text !== "OFF") coberturaPorDia[wd.key]++;
      if (cell?.flag === "under") {
        yellowCountByDay[wd.key] += 1;
        yellowDaysUsed.add(wd.label);
      }
    }
    return {
      staffId: emp.id,
      numEmpleado: emp.numEmpleado || "",
      nombre: emp.nombre,
      puesto: emp.puesto || "",
      etiqueta: emp.etiqueta || "Auxiliar",
      idHorario: tpl?.id || "SIN_ID",
      dias: diasEvaluados
    };
  });

  for (const wd of days) {
    const cap = capacityByDay[wd.key];
    warnings.push(
      `Capacidad ${wd.label}: ${cap.available} disp. (${cap.active} activos - ${cap.off} OFF/inc) · cubiertos ${coberturaPorDia[wd.key]} · IDs activos en catálogo: ${tplActiveByDay[wd.key]}/${catalog.length}.`
    );
    if (coberturaPorDia[wd.key] === 0 && cap.available > 0) {
      warnings.push(`Sin cobertura total (0) en ${wd.label} — revisa si el CSV de plantillas tiene OFF en ${wd.key}.`);
    }
    for (const [slot, cfg] of activeSlots) {
      const req = Number(cfg.cantidad || 0);
      const cur = countByDaySlot[wd.key]?.[slot] || 0;
      const adm = adminCountByDaySlot[wd.key]?.[slot] || 0;
      if (cur === 0) warnings.push(`Sin cobertura (0/${req}) en ${wd.label} ${slot} — revisa IDs o borradores.`);
      else if (cur < req) warnings.push(`Cobertura parcial (${cur}/${req}) en ${wd.label} ${slot}.`);
      if (adm === 0 && (cfg.etiquetas || []).includes("Administrativo")) {
        warnings.push(`Sin Administrativo en ${wd.label} ${slot} (se cubrió con otra etiqueta).`);
      }
    }
  }

  if (maxYellow > 0) {
    warnings.push(`Límite <9h: máx ${maxYellow}/día (+${tolerance}). Días usados: ${Array.from(yellowDaysUsed).join(", ") || "ninguno"}.`);
  }

  return { asignaciones, coberturaPorDia, warnings, weekDays: days, workloadByDay, capacityByDay };
}

export function generateScheduleVariants(params) {
  const proposal = generateScheduleProposal({ ...params, seed: params.seed || 0 });
  return { variants: [proposal], activeIndex: 0, ...proposal };
}

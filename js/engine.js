import { evaluateShiftDuration, buildDefaultTemplates46h, getTotalHours, normalizeShiftText } from "./templates-46h.js";
import { filtrarIncidenciasActivas } from "./incidencias.js";

export const ETIQUETA_ORDER = ["Administrativo", "Auxiliar", "Apoyo", "Capacitación"];
const ETIQUETA_RANK = Object.fromEntries(ETIQUETA_ORDER.map((t, i) => [t, ETIQUETA_ORDER.length - i]));
const DAY_KEYS_BY_JS = ["DOMINGO", "LUNES", "MARTES", "MIERCOLES", "JUEVES", "VIERNES", "SABADO"];
export const ALL_DAYS = ["MIERCOLES", "JUEVES", "VIERNES", "SABADO", "DOMINGO", "LUNES", "MARTES"];
const DAY_SHORT_BY_KEY = {
  DOMINGO: "Dom", LUNES: "Lun", MARTES: "Mar", MIERCOLES: "Mié",
  JUEVES: "Jue", VIERNES: "Vie", SABADO: "Sáb"
};

function normalizeDayKey(raw = "") {
  const s = String(raw || "")
    .trim()
    .toUpperCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  if (s.startsWith("MIE")) return "MIERCOLES";
  if (s.startsWith("JUE")) return "JUEVES";
  if (s.startsWith("VIE")) return "VIERNES";
  if (s.startsWith("SAB")) return "SABADO";
  if (s.startsWith("DOM")) return "DOMINGO";
  if (s.startsWith("LUN")) return "LUNES";
  if (s.startsWith("MAR")) return "MARTES";
  return s;
}

function normalizeSlotKey(raw = "") {
  const m = String(raw || "").trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return String(raw || "").trim();
  return `${m[1].padStart(2, "0")}:${m[2]}`;
}

export function normalizeDistributionRules(raw = {}) {
  const out = Object.fromEntries(ALL_DAYS.map((d) => [d, {}]));
  if (!raw || typeof raw !== "object") return out;

  const isLegacyFlat = Object.keys(raw).some((k) => /^\d{1,2}:\d{2}$/.test(k.trim()));
  if (isLegacyFlat) {
    for (const [slotRaw, cfg] of Object.entries(raw)) {
      if (!cfg || typeof cfg !== "object") continue;
      const slot = normalizeSlotKey(slotRaw);
      const normalized = {
        cantidad: Math.max(0, Number(cfg.cantidad || 0)),
        etiquetas: Array.isArray(cfg.etiquetas) ? [...cfg.etiquetas] : []
      };
      for (const d of ALL_DAYS) {
        out[d][slot] = { ...normalized, etiquetas: [...normalized.etiquetas] };
      }
    }
    return out;
  }

  for (const [dayRaw, slotsObj] of Object.entries(raw)) {
    const dk = normalizeDayKey(dayRaw);
    if (!out[dk] || !slotsObj || typeof slotsObj !== "object") continue;
    for (const [slotRaw, cfg] of Object.entries(slotsObj)) {
      if (!cfg || typeof cfg !== "object") continue;
      const slot = normalizeSlotKey(slotRaw);
      out[dk][slot] = {
        cantidad: Math.max(0, Number(cfg.cantidad || 0)),
        etiquetas: Array.isArray(cfg.etiquetas) ? [...cfg.etiquetas] : []
      };
    }
  }
  return out;
}

function getNormalizedTemplateDays(tpl = {}) {
  const out = {};
  const src = tpl?.dias && typeof tpl.dias === "object" ? tpl.dias : {};
  for (const [k, v] of Object.entries(src)) {
    const nk = normalizeDayKey(k);
    if (nk) out[nk] = v;
  }
  for (const d of ALL_DAYS) {
    if (!(d in out)) out[d] = "OFF";
  }
  return out;
}

function countTemplateOffDays(tpl = {}) {
  const daysMap = getNormalizedTemplateDays(tpl);
  return ALL_DAYS.reduce((acc, d) => acc + (normalizeShiftText(daysMap[d]) === "OFF" ? 1 : 0), 0);
}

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
    return { dia: normalizeDayKey(d.dia), score };
  });

  const total = raw.reduce((a, b) => a + b.score, 0) || 1;
  return Object.fromEntries(raw.map((r) => [r.dia, Number(((r.score / total) * 100).toFixed(1))]));
}

export function extractStartSlots(catalog = []) {
  const slots = new Set();
  for (const tpl of catalog) {
    const daysMap = getNormalizedTemplateDays(tpl);
    for (const v of Object.values(daysMap)) {
      const norm = normalizeShiftText(v);
      const m = norm.match(/^(\d{1,2}:\d{2})-\d{1,2}:\d{2}$/);
      if (m) slots.add(normalizeSlotKey(m[1]));
    }
  }
  return Array.from(slots).sort();
}

function toMinutes(hhmm) {
  if (!hhmm || !hhmm.includes(":")) return null;
  const [h, m] = hhmm.split(":").map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
}

export function findBestTemplateForManualDraft(manualDays = {}, catalog = [], context = {}) {
  if (!catalog.length) return null;
  const normalizedManual = {};
  for (const [k, v] of Object.entries(manualDays || {})) {
    const nk = normalizeDayKey(k);
    if (nk && String(v || "").trim() !== "") normalizedManual[nk] = String(v).trim();
  }
  const entries = Object.entries(normalizedManual);
  if (!entries.length) return catalog[0];

  const days = context.days || ALL_DAYS.map((key) => ({ key }));
  const defaultOff = normalizeDayKey(context.defaultOffDay || "");
  const rulesByDay = context.rulesByDay || {};
  const countByDaySlot = context.countByDaySlot || {};
  const empEtiqueta = context.etiqueta || "";

  let best = catalog[0];
  let bestScore = -Infinity;
  for (const tpl of catalog) {
    const tplDays = getNormalizedTemplateDays(tpl);
    let score = 0;

    for (const [dayKey, rawVal] of entries) {
      const desired = normalizeShiftText(rawVal);
      const tplVal = normalizeShiftText(tplDays[dayKey] || "OFF");
      if ((desired === "OFF") === (tplVal === "OFF")) score += 30;
      if (desired === tplVal) score += 70;
      else if (desired !== "OFF" && tplVal !== "OFF") {
        const [dS, dE] = desired.split("-").map(toMinutes);
        const [tS, tE] = tplVal.split("-").map(toMinutes);
        if (dS !== null && tS !== null) score += Math.max(0, 40 - Math.abs(dS - tS) / 10);
        if (dE !== null && tE !== null) score += Math.max(0, 20 - Math.abs(dE - tE) / 15);
      }
    }

    if (defaultOff) {
      score += normalizeShiftText(tplDays[defaultOff]) === "OFF" ? 160 : -140;
    }

    for (const wd of days) {
      const slot = getShiftStartSlot(tplDays[wd.key]);
      if (!slot) continue;
      const cfg = rulesByDay[wd.key]?.[slot];
      const req = Number(cfg?.cantidad || 0);
      if (req < 1) continue;
      const cur = countByDaySlot[wd.key]?.[slot] || 0;
      const tags = Array.isArray(cfg?.etiquetas) ? cfg.etiquetas : [];
      if (cur < req) score += 120;
      else score -= 60;
      if (!tags.length || tags.includes(empEtiqueta)) score += 35;
    }

    if (score > bestScore) { bestScore = score; best = tpl; }
  }
  return best;
}

export const findSimilarTemplate = findBestTemplateForManualDraft;

function getShiftStartSlot(shiftRaw) {
  const norm = normalizeShiftText(shiftRaw);
  const m = norm.match(/^(\d{1,2}:\d{2})-\d{1,2}:\d{2}$/);
  return m ? normalizeSlotKey(m[1]) : "";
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
    const offKey = normalizeDayKey(emp?.defaultOffDay || "");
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

// Siempre usa la plantilla del ID asignado (nunca plasma texto crudo del borrador)
function buildEvaluatedDays(tpl, inc, days) {
  const tplDays = getNormalizedTemplateDays(tpl);
  const diasEvaluados = {};
  for (const wd of days) {
    const rawShift = tplDays[wd.key] || "OFF";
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
  const incMap = indexarIncidencias(incidencias, days, staffList);
  const rulesByDay = normalizeDistributionRules(distributionRules);

  const maxYellow = Math.max(0, Number(yellowMaxConfig?.maxPerDay ?? 0));
  const tolerance = Math.max(0, Number(yellowMaxConfig?.tolerance ?? 1));
  const DIST_MARGIN = 1;

  const activeStaff = staffList.filter((e) => e.activo !== false);
  const orderedStaff = [...activeStaff].sort((a, b) => (ETIQUETA_RANK[b.etiqueta] || 0) - (ETIQUETA_RANK[a.etiqueta] || 0));
  const rotatedStaff = orderedStaff.length
    ? orderedStaff.map((_, idx) => orderedStaff[(idx + seed) % orderedStaff.length])
    : [];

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

  const effectiveRulesByDay = {};
  const activeSlotsByDay = {};
  const countByDaySlot = {};
  const adminCountByDaySlot = {};
  const dayTotalByDay = {};

  for (const wd of days) {
    const rawDayCfg = rulesByDay[wd.key] || {};
    const entries = Object.entries(rawDayCfg)
      .filter(([, cfg]) => Number(cfg?.cantidad ?? 0) >= 1)
      .sort(([a], [b]) => a.localeCompare(b));

    const sumReq = entries.reduce((acc, [, cfg]) => acc + Number(cfg.cantidad || 0), 0);
    const avail = capacityByDay[wd.key]?.available ?? activeStaff.length;
    const scale = sumReq > avail && sumReq > 0 ? avail / sumReq : 1;

    const dayScaled = {};
    const activeEntries = [];
    countByDaySlot[wd.key] = {};
    adminCountByDaySlot[wd.key] = {};
    dayTotalByDay[wd.key] = 0;

    for (const [slot, cfg] of entries) {
      const scaledQty = scale < 1 ? Math.max(0, Math.round(Number(cfg.cantidad) * scale)) : Number(cfg.cantidad);
      dayScaled[slot] = { ...cfg, cantidad: scaledQty };
      if (scaledQty >= 1) {
        activeEntries.push([slot, dayScaled[slot]]);
        countByDaySlot[wd.key][slot] = 0;
        adminCountByDaySlot[wd.key][slot] = 0;
      }
    }
    effectiveRulesByDay[wd.key] = dayScaled;
    activeSlotsByDay[wd.key] = activeEntries;
  }

  const warnings = [];
  const usedIds = new Set();

  const addCounts = (emp, tpl, delta) => {
    const tplDays = getNormalizedTemplateDays(tpl);
    for (const wd of days) {
      const rawShift = tplDays[wd.key] || "OFF";
      if (normalizeShiftText(rawShift) !== "OFF") {
        dayTotalByDay[wd.key] = Math.max(0, dayTotalByDay[wd.key] + delta);
      }
      const slot = getShiftStartSlot(rawShift);
      if (!slot || !Object.prototype.hasOwnProperty.call(countByDaySlot[wd.key], slot)) continue;
      countByDaySlot[wd.key][slot] = Math.max(0, countByDaySlot[wd.key][slot] + delta);
      if (emp.etiqueta === "Administrativo") {
        adminCountByDaySlot[wd.key][slot] = Math.max(0, adminCountByDaySlot[wd.key][slot] + delta);
      }
    }
  };

  const rows = rotatedStaff.map((emp, empIdx) => {
    const inc = incMap.get(emp.id) || {
      incapacidadDias: new Set(), vacacionesDias: new Set(), solicitudDescanso: new Set(), extraOffDays: 0
    };
    if (inc.extraOffDays > 0) warnings.push(`${emp.nombre}: vacaciones + descanso OFF (+${inc.extraOffDays} día).`);

    const rawDraft = draftAssignments?.[emp.id] || null;
    const rawDays = rawDraft?.dias && typeof rawDraft.dias === "object" ? rawDraft.dias : rawDraft;
    const manualDays = {};
    if (rawDays && typeof rawDays === "object") {
      for (const [k, v] of Object.entries(rawDays)) {
        const nk = normalizeDayKey(k);
        if (nk && String(v || "").trim() !== "") manualDays[nk] = String(v).trim();
      }
    }
    const hasManual = Object.keys(manualDays).length > 0;
    const allowedOffDays = 1 + inc.incapacidadDias.size + inc.vacacionesDias.size + inc.solicitudDescanso.size;
    const defaultOff = normalizeDayKey(emp.defaultOffDay || "");

    let elegido = catalog[0];
    if (hasManual) {
      elegido = findBestTemplateForManualDraft(manualDays, catalog, {
        days,
        defaultOffDay: defaultOff,
        rulesByDay: effectiveRulesByDay,
        countByDaySlot,
        etiqueta: emp.etiqueta
      });
      warnings.push(`${emp.nombre}: borrador mapeado a plantilla ID ${elegido?.id || "SIN_ID"}.`);
    } else {
      let bestScore = -Infinity;
      for (let i = 0; i < catalog.length; i++) {
        const tpl = catalog[i];
        const tplDays = getNormalizedTemplateDays(tpl);
        let s = 0;

        const tplOffCount = countTemplateOffDays(tpl);
        if (defaultOff) {
          if (normalizeShiftText(tplDays[defaultOff]) === "OFF") s += 420;
          else s -= 260;
        }
        if (tplOffCount > allowedOffDays) s -= (tplOffCount - allowedOffDays) * 320;
        else if (tplOffCount === allowedOffDays) s += 160;

        for (const wd of days) {
          const slot = getShiftStartSlot(tplDays[wd.key]);
          if (!slot) continue;
          const cfg = effectiveRulesByDay[wd.key]?.[slot];
          const req = Number(cfg?.cantidad || 0);
          if (req < 1) continue;

          const cur = countByDaySlot[wd.key]?.[slot] || 0;
          const adminCur = adminCountByDaySlot[wd.key]?.[slot] || 0;
          const allowedTags = Array.isArray(cfg?.etiquetas) ? cfg.etiquetas : [];
          const tagOk = !allowedTags.length || allowedTags.includes(emp.etiqueta);

          if (cur === 0) s += 480;
          else if (cur < req) s += 260 * (req - cur);
          else if (cur < req + DIST_MARGIN) s += 30;
          else s -= 130;

          if (emp.etiqueta === "Administrativo" && adminCur === 0) s += 220;
          if (tagOk) s += 80;
          else s -= 90;

          const avail = capacityByDay[wd.key]?.available ?? activeStaff.length;
          if (dayTotalByDay[wd.key] >= avail && normalizeShiftText(tplDays[wd.key]) !== "OFF") {
            s -= 220;
          }
        }

        for (const wd of days) {
          const sh = normalizeShiftText(tplDays[wd.key] || "OFF");
          const load = Number(workloadByDay[wd.key] || 0);
          if (sh !== "OFF") s += load * 1.4 + getTotalHours(sh) * 0.4;
          else if (load > 16) s -= load * 0.8;
        }

        if (usedIds.has(tpl.id)) s -= 35;
        s += ((i * 13 + empIdx * 7 + seed * 19) % 13);

        if (s > bestScore) { bestScore = s; elegido = tpl; }
      }
    }

    if (elegido?.id) usedIds.add(elegido.id);
    addCounts(emp, elegido, +1);
    return { emp, inc, hasManual, tpl: elegido };
  });

  // Balanceo de cobertura diaria y slots activos respetando OFF predeterminados
  for (const row of rows) {
    if (row.hasManual) continue;
    const defaultOff = normalizeDayKey(row.emp.defaultOffDay || "");
    const allowedOffDays = 1 + row.inc.incapacidadDias.size + row.inc.vacacionesDias.size + row.inc.solicitudDescanso.size;

    const hasGap = days.some((wd) => {
      const avail = capacityByDay[wd.key]?.available ?? activeStaff.length;
      const activeEntries = activeSlotsByDay[wd.key] || [];
      const reqSum = activeEntries.reduce((a, [, cfg]) => a + Number(cfg.cantidad || 0), 0);
      const target = Math.min(avail, reqSum || avail);
      return dayTotalByDay[wd.key] < target;
    });
    if (!hasGap) continue;

    addCounts(row.emp, row.tpl, -1);
    let bestTpl = row.tpl;
    let bestPenalty = Infinity;

    for (const cand of catalog) {
      const candDays = getNormalizedTemplateDays(cand);
      addCounts(row.emp, cand, +1);

      let deficit = 0;
      for (const wd of days) {
        const avail = capacityByDay[wd.key]?.available ?? activeStaff.length;
        const activeEntries = activeSlotsByDay[wd.key] || [];
        const reqSum = activeEntries.reduce((a, [, cfg]) => a + Number(cfg.cantidad || 0), 0);
        const target = Math.min(avail, reqSum || avail);
        deficit += Math.max(0, target - dayTotalByDay[wd.key]);
      }

      const offMismatch = defaultOff && normalizeShiftText(candDays[defaultOff]) !== "OFF" ? 260 : 0;
      const offExcess = Math.max(0, countTemplateOffDays(cand) - allowedOffDays) * 140;
      const penalty = deficit * 1400 + offMismatch + offExcess;

      addCounts(row.emp, cand, -1);
      if (penalty < bestPenalty) { bestPenalty = penalty; bestTpl = cand; }
    }

    row.tpl = bestTpl;
    addCounts(row.emp, row.tpl, +1);
  }

  const coberturaPorDia = Object.fromEntries(days.map((d) => [d.key, 0]));
  const yellowDaysUsed = new Set();

  const asignaciones = rows.map(({ emp, inc, tpl }) => {
    const diasEvaluados = buildEvaluatedDays(tpl, inc, days);
    for (const wd of days) {
      const cell = diasEvaluados[wd.key];
      if (cell && cell.text !== "OFF" && cell.text !== "INC" && cell.text !== "VAC") coberturaPorDia[wd.key]++;
      if (cell?.flag === "under") yellowDaysUsed.add(wd.label);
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
    warnings.push(`Capacidad ${wd.label}: ${cap.available} disp. (${cap.active} activos - ${cap.off} OFF/inc) · cubiertos ${coberturaPorDia[wd.key]}.`);
    for (const [slot, cfg] of activeSlotsByDay[wd.key]) {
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

const DIAS = ["MIERCOLES", "JUEVES", "VIERNES", "SABADO", "DOMINGO", "LUNES", "MARTES"];

export function normalizeShiftText(raw = "") {
  const s = String(raw || "").trim().toUpperCase();
  if (!s || s === "OFF" || s === "DESCANSO" || s === "DESC") return "OFF";
  return s.replace(/\s+/g, "");
}

export function getTotalHours(shiftStr = "") {
  const norm = normalizeShiftText(shiftStr);
  if (norm === "OFF") return 0;
  const m = norm.match(/^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/);
  if (!m) return 0;
  const start = Number(m[1]) * 60 + Number(m[2]);
  let end = Number(m[3]) * 60 + Number(m[4]);
  if (end <= start) end += 1440;
  return Number(((end - start) / 60).toFixed(2));
}

export function evaluateShiftDuration(shiftStr = "", descripcion = "") {
  const norm = normalizeShiftText(shiftStr);
  if (norm === "OFF") return { text: "OFF", flag: "off" };
  const hours = getTotalHours(norm);
  const txt = `${norm} ${descripcion}`.toUpperCase().replace(/[_\s]+/g, "-");
  const esDiurnaOMixta =
    txt.includes("DIURNA") || txt.includes("DIURNA-MIXTA") || txt.includes("MIXTA-DIURNA");

  if (!esDiurnaOMixta || hours === 0) return { text: norm, flag: "ok" };
  if (hours < 9) return { text: norm, flag: "under" };
  if (hours > 9) return { text: norm, flag: "over" };
  return { text: norm, flag: "ok" };
}

export function buildDefaultTemplates46h() {
  return [
    {
      id: "ID-01",
      descripcion: "Diurna Base",
      dias: { MIERCOLES: "07:00-16:00", JUEVES: "07:00-16:00", VIERNES: "07:00-16:00", SABADO: "07:00-16:00", DOMINGO: "07:00-16:00", LUNES: "07:00-16:00", MARTES: "OFF" }
    },
    {
      id: "ID-02",
      descripcion: "Diurna-Mixta Tarde",
      dias: { MIERCOLES: "13:30-22:30", JUEVES: "13:30-22:30", VIERNES: "13:30-22:30", SABADO: "OFF", DOMINGO: "13:30-22:30", LUNES: "13:30-22:30", MARTES: "13:30-22:30" }
    }
  ];
}

export function parseTemplatesCSV(csvText = "") {
  const lines = csvText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return [];
  const sep = lines[0].includes(";") ? ";" : ",";
  const headers = lines[0].split(sep).map((h) => h.replace(/^"|"$/g, "").trim().toUpperCase());
  const idxId = headers.findIndex((h) => h === "ID" || h.includes("ID"));
  const idxDesc = headers.findIndex((h) => h.includes("DESC"));

  return lines.slice(1).map((line) => {
    const cols = line.split(sep).map((c) => c.replace(/^"|"$/g, "").trim());
    const dias = {};
    for (const d of DIAS) {
      const pos = headers.findIndex((h) => h.startsWith(d.slice(0, 3)));
      dias[d] = pos >= 0 && cols[pos] ? cols[pos] : "OFF";
    }
    return {
      id: cols[idxId >= 0 ? idxId : 0] || "ID-SIN",
      descripcion: idxDesc >= 0 ? cols[idxDesc] || "" : "",
      dias
    };
  }).filter((t) => t.id);
}

const DIAS = ["MIERCOLES", "JUEVES", "VIERNES", "SABADO", "DOMINGO", "LUNES", "MARTES"];

function normalizeDay(raw = "") {
  const s = String(raw).trim().toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (s.startsWith("MIE")) return "MIERCOLES";
  if (s.startsWith("JUE")) return "JUEVES";
  if (s.startsWith("VIE")) return "VIERNES";
  if (s.startsWith("SAB")) return "SABADO";
  if (s.startsWith("DOM")) return "DOMINGO";
  if (s.startsWith("LUN")) return "LUNES";
  if (s.startsWith("MAR")) return "MARTES";
  return "";
}

function toNum(v) {
  const n = Number(String(v || "0").replace(/[^0-9.-]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

export function parseCSVText(text = "") {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return { headers: [], rows: [] };
  const sep = lines[0].includes(";") ? ";" : ",";
  const headers = lines[0].split(sep).map((h) => h.replace(/^"|"$/g, "").trim());
  const rows = lines.slice(1).map((line) => {
    const cols = line.split(sep).map((c) => c.replace(/^"|"$/g, "").trim());
    return Object.fromEntries(headers.map((h, i) => [h, cols[i] ?? ""]));
  });
  return { headers, rows };
}

export function buildTargetWeekSales(rows = [], mapping = {}) {
  const map = new Map(DIAS.map((d) => [d, { dia: d, importe: 0, unidades: 0, pedidos: 0, ticketPromedio: 0 }]));
  for (const r of rows) {
    const key = normalizeDay(r[mapping.dia]);
    if (!key) continue;
    const item = map.get(key);
    item.importe += toNum(r[mapping.importe]);
    if (mapping.unidades) item.unidades += toNum(r[mapping.unidades]);
    if (mapping.pedidos) item.pedidos += toNum(r[mapping.pedidos]);
    if (mapping.ticketPromedio) item.ticketPromedio = toNum(r[mapping.ticketPromedio]);
  }
  return { dias: Array.from(map.values()) };
}

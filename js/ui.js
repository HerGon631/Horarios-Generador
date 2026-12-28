function isDiurnaOrMixtaDiurna(tpl) {
  const txt = `${tpl?.id || ""} ${tpl?.descripcion || ""}`.toUpperCase();
  const normalized = txt.replace(/[_\s]+/g, "-");
  return (
    normalized.includes("DIURNA") ||
    normalized.includes("DIURNA-MIXTA") ||
    normalized.includes("MIXTA-DIURNA")
  );
}

function getTemplateSemaphoreClass(tpl) {
  if (tpl.colorOverride === "yellow") return "tpl-yellow";
  if (tpl.colorOverride === "red") return "tpl-red";
  if (tpl.colorOverride === "green") return "";

  if (!isDiurnaOrMixtaDiurna(tpl)) return "";

  const activeHours = BASE_DIAS
    .map((d) => getTotalHours(tpl.dias?.[d] || "OFF"))
    .filter((h) => h > 0);
  if (!activeHours.length) return "";
  const avg = activeHours.reduce((a, b) => a + b, 0) / activeHours.length;
  if (avg < 9) return "tpl-yellow";
  if (avg > 9) return "tpl-red";
  return "";
}

function renderReglas(container) {
  const catalog = appState.templates46h.length ? appState.templates46h : buildDefaultTemplates46h();
  const slots = extractStartSlots(catalog);
  const filterText = String(appState.tplFilter || "").trim().toLowerCase();
  const filtered = filterText
    ? catalog.filter((t) => `${t.id} ${t.descripcion || ""}`.toLowerCase().includes(filterText))
    : catalog;
  const isOpen = appState.showTemplatesTable !== false;
  const unlockedIdx = appState.editingTplIdx;

  container.innerHTML = `
    <section class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
        <div>
          <h2 style="margin:0;">Plantilla de IDs</h2>
          <p class="muted" style="margin:4px 0 0;">
            IDs activos: <strong>${catalog.length}</strong> · Semáforo (&lt; 9h amarillo, &gt; 9h rojo) solo en <strong>Diurna</strong> y <strong>Diurna-Mixta / Mixta-Diurna</strong>.
          </p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <input id="tpl-search" placeholder="Buscar ID o descripción..." value="${appState.tplFilter || ""}" style="width:210px;" />
          <button id="btn-toggle-tpl" type="button">${isOpen ? "Ocultar plantilla" : "Ver plantilla"}</button>
        </div>
      </div>

      <div style="margin-top:10px;display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
        <input id="tpl-csv-file" type="file" accept=".csv,text/csv" />
        <span id="tpl-msg" class="muted"></span>
      </div>

      ${
        isOpen
          ? `<div class="tpl-scroll-box" style="margin-top:12px;">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>ID</th><th>Descripción</th>
                    ${BASE_DIAS.map((d) => `<th>${d.slice(0, 3)}</th>`).join("")}
                    <th>Color</th><th>Acción</th>
                  </tr>
                </thead>
                <tbody>
                  ${filtered
                    .map((tpl) => {
                      const realIdx = catalog.indexOf(tpl);
                      const isEditing = unlockedIdx === realIdx;
                      const dis = isEditing ? "" : "disabled";
                      return `
                        <tr class="${getTemplateSemaphoreClass(tpl)}">
                          <td><input data-tpl-idx="${realIdx}" data-tf="id" value="${tpl.id}" ${dis} style="width:140px;" /></td>
                          <td><input data-tpl-idx="${realIdx}" data-tf="descripcion" value="${tpl.descripcion || ""}" ${dis} style="width:155px;" /></td>
                          ${BASE_DIAS.map((d) => `<td><input data-tpl-idx="${realIdx}" data-td="${d}" value="${tpl.dias?.[d] || "OFF"}" ${dis} style="width:88px;" /></td>`).join("")}
                          <td>
                            <select data-tpl-idx="${realIdx}" data-tf="colorOverride" ${dis}>
                              <option value="" ${!tpl.colorOverride ? "selected" : ""}>Auto (Diurna/Mixta)</option>
                              <option value="yellow" ${tpl.colorOverride === "yellow" ? "selected" : ""}>Amarillo</option>
                              <option value="red" ${tpl.colorOverride === "red" ? "selected" : ""}>Rojo</option>
                              <option value="green" ${tpl.colorOverride === "green" ? "selected" : ""}>Sin color</option>
                            </select>
                          </td>
                          <td style="white-space:nowrap;">
                            ${
                              isEditing
                                ? `<button type="button" class="btn-primary" data-save-tpl="${realIdx}">Guardar</button>
                                   <button type="button" data-cancel-tpl>Cancelar</button>`
                                : `<button type="button" data-edit-tpl="${realIdx}">Editar</button>`
                            }
                            ${tpl.docId ? `<button type="button" data-del-tpl="${tpl.docId}">Borrar</button>` : ""}
                          </td>
                        </tr>`;
                    })
                    .join("")}
                </tbody>
              </table>
            </div>`
          : `<p class="muted" style="margin-top:10px;">Plantilla oculta. Pulsa <strong>Ver plantilla</strong> para inspeccionar o editar.</p>`
      }
    </section>

    <section class="card">
      <h2>Distribución de empleados por inicio de turno</h2>
      <p class="muted">Define cuántos colaboradores quieres por hora de inicio detectada en tu plantilla de IDs (ej. <code>06:00 → 1</code>, <code>07:00 → 2</code>).</p>
      <div class="slots-grid">
        ${slots
          .map(
            (slot) => `
          <div class="slot-box">
            <strong>${slot}</strong>
            <input type="number" min="0" step="1" data-slot="${slot}" value="${appState.distributionTargets?.[slot] ?? 0}" />
          </div>`
          )
          .join("")}
      </div>
      <div style="margin-top:12px;display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
        <button id="btn-save-dist" class="btn-primary" type="button">Aplicar distribución</button>
        <button id="btn-clear-dist" type="button">Limpiar cupos</button>
        <span id="dist-msg" class="muted"></span>
      </div>
    </section>`;

  container.querySelector("#tpl-search").addEventListener("input", (e) => {
    appState.tplFilter = e.target.value;
    renderReglas(container);
  });

  container.querySelector("#btn-toggle-tpl").addEventListener("click", () => {
    appState.showTemplatesTable = !isOpen;
    renderReglas(container);
  });

  container.querySelector("#tpl-csv-file").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    const msg = container.querySelector("#tpl-msg");
    if (!file) return;
    try {
      const list = parseTemplatesCSV(await file.text());
      if (!list.length) { msg.textContent = "No se detectaron IDs válidos."; return; }
      for (const tpl of list) await saveTemplate(appState.areaId, tpl);
      msg.textContent = `Se cargaron ${list.length} IDs.`;
    } catch (err) {
      msg.textContent = `Error al cargar CSV: ${err.message}`;
    }
  });

  container.querySelectorAll("button[data-edit-tpl]").forEach((btn) => {
    btn.addEventListener("click", () => {
      appState.editingTplIdx = Number(btn.dataset.editTpl);
      renderReglas(container);
    });
  });

  container.querySelector("button[data-cancel-tpl]")?.addEventListener("click", () => {
    appState.editingTplIdx = null;
    renderReglas(container);
  });

  container.querySelectorAll("button[data-save-tpl]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const idx = Number(btn.dataset.saveTpl);
      const base = catalog[idx];
      const dias = { ...(base.dias || {}) };
      container.querySelectorAll(`input[data-tpl-idx="${idx}"][data-td]`).forEach((inp) => {
        dias[inp.dataset.td] = inp.value.trim() || "OFF";
      });
      const updated = {
        id: container.querySelector(`input[data-tpl-idx="${idx}"][data-tf="id"]`).value.trim(),
        descripcion: container.querySelector(`input[data-tpl-idx="${idx}"][data-tf="descripcion"]`).value.trim(),
        colorOverride: container.querySelector(`select[data-tpl-idx="${idx}"][data-tf="colorOverride"]`).value,
        dias
      };
      await saveTemplate(appState.areaId, updated);
      appState.editingTplIdx = null;
      container.querySelector("#tpl-msg").textContent = `ID "${updated.id}" guardado.`;
      renderReglas(container);
    });
  });

  container.querySelectorAll("button[data-del-tpl]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (confirm("¿Eliminar este ID de plantilla?")) await deleteTemplate(btn.dataset.delTpl);
    });
  });

  container.querySelector("#btn-save-dist").addEventListener("click", () => {
    const next = {};
    container.querySelectorAll("input[data-slot]").forEach((inp) => {
      const val = Number(inp.value) || 0;
      if (val > 0) next[inp.dataset.slot] = val;
    });
    appState.distributionTargets = next;
    container.querySelector("#dist-msg").textContent = "Distribución guardada para la generación.";
  });

  container.querySelector("#btn-clear-dist").addEventListener("click", () => {
    appState.distributionTargets = {};
    renderReglas(container);
  });
}

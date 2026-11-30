/* Isolated administrative layer. All shared writes and approvals go through the authorized backend. */
const E = window.ConciliacionEngine, S = window.ConciliacionSchema;
const h = value => escapeHtml(String(value ?? ''));
const $a = selector => document.querySelector(selector);
const link = document.createElement('link');
link.rel = 'stylesheet'; link.href = './automatizacion.css?v=20261130-adicionales-11'; document.head.append(link);
const section = document.createElement('section');
section.className = 'card auto-section';
section.id = 'automatizacion';
section.innerHTML = `
  <div class="rowBetween"><div><h2>Automatización</h2><p class="sub2">Conciliación inteligente de cuentas de cobro.</p></div>
  <button class="ghost" id="autoRefresh" type="button">Cargar periodo y actualizar</button></div>
  <p class="hint" id="autoPeriod">Utiliza el mes y las fechas seleccionadas arriba. Consulta todos los docentes del periodo.</p>
  <p class="auto-status" id="autoStatus" role="status" aria-live="polite">Carga el periodo para consultar las conciliaciones.</p>
  <label class="auto-drop" id="autoDrop">Arrastra tus cuentas de cobro o selecciona archivos
    <input id="autoFiles" type="file" multiple accept=".pdf,.docx,.jpg,.jpeg,.png">
    <span class="hint">PDF, Word DOCX, JPG y PNG · Máximo 10 MB por archivo y 100 páginas PDF.</span>
  </label>
  <p class="hint">Los documentos se conservan en almacenamiento privado. El texto legible se extrae localmente y se excluyen líneas de contacto, dirección y datos bancarios antes de enviarlo a OpenAI. Los PDF escaneados e imágenes se envían para lectura visual. Revisa que contengan únicamente los datos necesarios.</p>
  <ul class="auto-queue" id="autoQueue"></ul>
  <div class="auto-toolbar">
    <button class="primary" id="autoProcess" type="button">Procesar y conciliar cuentas de cobro</button>
    <button class="ghost" id="autoRetry" type="button">Reintentar errores</button>
    <button class="ghost" id="autoStop" type="button" hidden>Detener al terminar el documento actual</button>
    <button class="ghost" id="autoBulk" type="button">Aprobar cuentas que coinciden</button>
  </div>
  <div class="auto-kpis" id="autoKpis"></div>
  <details><summary>Consultar las clases y tarifas que tenemos en RIP</summary>
    <p class="hint">Grupal: dos o más integrantes. Los talleres empresariales son grupales aunque RIP registre una sola fila y usan la tarifa grupal MS G de cada docente. Los integrantes registrados no acreditan por sí solos asistencia; las jornadas conservan su valor fijo.</p>
    <label for="autoRipTeacher">Docente registrado</label><select id="autoRipTeacher"></select>
    <div class="tableWrap"><table><thead><tr><th>Fecha RIP</th><th>Servicio</th><th>Hora</th><th>Integrantes RIP</th><th>Clasificación liquidada</th><th>Tarifa del docente</th><th>Cantidad O</th><th>Valor liquidado</th></tr></thead><tbody id="autoRipClasses"></tbody></table></div>
  </details>
  <div class="auto-toolbar">
    <input id="autoSearch" aria-label="Buscar docente" placeholder="Buscar docente…">
    <select id="autoFilter" aria-label="Filtrar cuentas">
      <option value="all">Todos</option><option value="alerts">Solo cuentas con alertas</option>
      <option value="match">Coinciden</option><option value="difference">No coinciden</option>
      <option value="missing">Pendientes de documento</option><option value="unknown">Sin identificar</option>
      <option value="approved">Aprobados</option><option value="pending">Pendientes de aprobación</option>
      <option value="money">Diferencias monetarias</option>
    </select>
    <select id="autoAlertFilter" aria-label="Tipo de alerta"><option value="">Todos los tipos de alerta</option></select>
    <select id="autoSort" aria-label="Ordenar"><option value="review">Prioridad de revisión</option><option value="name">Nombre</option><option value="status">Estado</option><option value="difference">Diferencia monetaria</option><option value="alerts">Cantidad de alertas</option><option value="date">Fecha de procesamiento</option></select>
  </div>
  <div class="tableWrap"><table><thead><tr><th>Docente</th><th>Qué revisar</th><th>Documento</th><th>Clases RIP</th><th>Clases cobradas</th><th>Total a pagar</th><th>Total cobrado</th><th>Diferencia</th><th>Estado</th><th>Acciones</th></tr></thead><tbody id="autoRows"></tbody></table></div>
`;
document.querySelector('main').append(section);
const dialog = document.createElement('dialog');
dialog.className = 'auto-detail'; dialog.setAttribute('aria-label', 'Detalle de conciliación');
dialog.innerHTML = '<div class="dlgCard"><div class="dlgHead"><div class="dlgTitle" id="autoDetailTitle"></div><button class="x" id="autoClose" aria-label="Cerrar">✕</button></div><p id="autoDetailStatus" role="status"></p><div id="autoDetail"></div></div>';
document.body.append(dialog);
let snapshot = null, records = [], queue = [], busy = false, stopping = false, selected = null, epoch = 0, blobUrl = null;
let refreshing = null;
let configUnsubscribes = [], referenceRefreshTimer = null;
const dbPromise = new Promise((resolve, reject) => {
  const req = indexedDB.open('musicala-conciliacion', 1);
  req.onupgradeneeded = () => req.result.createObjectStore('cola', { keyPath: 'id' });
  req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error);
});
async function persist(item, remove = false) {
  const db = await dbPromise;
  await new Promise((resolve, reject) => {
    const tx = db.transaction('cola', 'readwrite');
    if (remove) tx.objectStore('cola').delete(item.id); else tx.objectStore('cola').put(item);
    tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error);
  });
}
const restore = dbPromise.then(db => new Promise((resolve, reject) => {
  const req = db.transaction('cola').objectStore('cola').getAll();
  req.onsuccess = () => { queue = req.result.map(i => ({ ...i, state: i.state === 'Procesado correctamente' || i.state === 'Requiere revisión' ? i.state : 'Pendiente' })); drawQueue(); resolve(); };
  req.onerror = () => reject(req.error);
})).catch(error => status('No se pudo recuperar la cola local: ' + error.message));
function period() {
  const p = { from: $a('#desde').value, to: $a('#hasta').value };
  if (!E.date(p.from) || !E.date(p.to) || p.from > p.to) throw Error('Selecciona un periodo válido en los campos Desde y Hasta.');
  return p;
}
const periodKey = p => p.from + '/' + p.to;
const status = message => { $a('#autoStatus').textContent = message; };
const pending = r => r.result?.alerts.filter(a => !a.resolution && a.severity!=='info') || [];
function financialMatch(r) {
  const result=r.result,doc=r.corrected||r.original;
  return !!r.teacherId && !!result && (!r.stale||r.preview===true) &&
    Number.isFinite(result.documentTotal) && Number.isFinite(result.ripTotal) &&
    Math.abs(result.documentTotal-result.ripTotal)<0.005 &&
    Number.isInteger(result.documentCount) && result.documentCount===result.ripCount &&
    (!Number.isFinite(doc?.declaredCount)||doc.declaredCount===result.documentCount);
}
function state(r) { return r.approved&&!r.stale ? 'Aprobado' : financialMatch(r) ? 'Valor y clases coinciden' : r.stale ? 'Desactualizada · requiere revisión' : r.result?.status || 'Sin cuenta de cobro'; }
function badge(r) {
  const text = state(r), cls = financialMatch(r)||r.approved&&!r.stale ? 'match' : r.stale ? 'alert' : text === 'Coincide' ? 'match' : text === 'No coincide' ? 'error' : text.includes('alertas') || text.includes('excepciones') ? 'alert' : '';
  return '<span class="auto-state ' + cls + '">' + h(text) + '</span>';
}
async function call(data) {
  initFirebase();
  await ensureAuth();
  if (!firebaseApp) throw Error('No se pudo iniciar Firebase RIP.');
  try {
    const fn = firebaseApp.functions('us-central1').httpsCallable('conciliacionCuentas', { timeout: 360000 });
    return (await fn(data)).data;
  } catch (error) {
    if (['functions/not-found', 'functions/unavailable'].includes(error.code))
      throw Error('El servicio de conciliación no está disponible. Debe desplegarse la función conciliacionCuentas en rip-musicala; no se ha procesado una cuenta ficticia.');
    throw error;
  }
}
async function refresh() {
  if (refreshing) return refreshing;
  const p = period(), generation = epoch;
  refreshing = (async () => {
    status('Consultando registros y conciliaciones del periodo…');
    const result = await call({ action: 'list', period: p });
    if (generation !== epoch || periodKey(p) !== periodKey(period())) return;
    snapshot = result.snapshot; window.setAdditionalValues?.(snapshot.additionalValues || []); drawAdditional(); records = result.records.filter(r => !r.supersededBy);
    if (dialog.open && selected) {
      const fresh = records.find(r => r.id === selected.id);
      if (fresh && (fresh.stale || fresh.version !== selected.version)) {
        selected.stale = fresh.stale;
        $a('#autoDetailStatus').textContent = 'La referencia o las decisiones de esta cuenta cambiaron. Vuelve a conciliar o abre de nuevo el detalle antes de aprobar.';
        const approve = dialog.querySelector('[data-action="approve"]'); if (approve) approve.disabled = true;
      }
    }
    $a('#autoPeriod').textContent = 'Periodo: ' + p.from + ' al ' + p.to + ' · Fuente: liquidación oficial de RIP · Sin escrituras en Flujo de Caja.';
    draw();
    status(records.some(r => r.stale) ? 'RIP cambió: hay cuentas desactualizadas. Reconcílialas antes de aprobar.' : 'Periodo actualizado. Las aprobaciones son independientes del resultado de extracción.');
  })().catch(error => { status(error.message); throw error; }).finally(() => {
    refreshing = null;
    if (generation !== epoch && firebase.auth().currentUser) refresh().catch(() => {});
  });
  return refreshing;
}
function drawQueue() {
  $a('#autoQueue').innerHTML = queue.map((i, n) => i.ownerUid !== firebase.auth().currentUser?.uid ? '' : '<li><span><b>' + h(i.file.name) + '</b><br>' + h(i.period.from + ' al ' + i.period.to) + ' · ' + h(i.state) + (i.error ? '<br>' + h(i.error) : '') + '</span>' +
    '<button class="ghost" data-remove="' + n + '" ' + (busy ? 'disabled' : '') + '>Eliminar</button>' +
    (i.state === 'Error de procesamiento' ? '<button class="ghost" data-fallback="' + n + '" ' + (busy ? 'disabled' : '') + '>Reintentar con modelo de mayor capacidad</button>' : '') + '</li>').join('');
  for (const id of ['#autoProcess', '#autoRetry', '#autoBulk', '#autoRefresh', '#autoFiles']) $a(id).disabled = busy;
  $a('#autoStop').hidden = !busy;
}
async function addFiles(files, replaces = null) {
  await restore;
  const owner = await ensureAuth();
  const p = period();
  for (const file of files) {
    if (!/\.(pdf|docx|jpe?g|png)$/i.test(file.name) || file.size > 10 * 1024 * 1024 || !file.size) { status(file.name + ': usa un tipo permitido de máximo 10 MB.'); continue; }
    const fileHash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))].map(b => b.toString(16).padStart(2, '0')).join('');
    if (queue.some(i => i.ownerUid === owner.uid && i.fileHash === fileHash && periodKey(i.period) === periodKey(p))) { status('Documento duplicado en la cola: ' + file.name); continue; }
    const item = { id: crypto.randomUUID(), ownerUid: owner.uid, file, fileHash, period: p, state: 'Pendiente', replaces };
    await persist(item); queue.push(item);
  }
  drawQueue();
}
// Exclude unnecessary personal information from text sent to the model.
function minimize(text) {
  return text.split('\n').filter(line => !/\b(banco|banca|bancolombia|davivienda|nequi|daviplata|cuenta (?:de ahorros|corriente|bancaria)|direcci[oó]n|domicilio personal|tel[eé]fono|celular|correo|e-?mail)\b/i.test(line))
    .join('\n').replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[correo excluido]');
}
async function localText(file) {
  const buffer = await file.arrayBuffer();
  if (/\.docx$/i.test(file.name)) {
    if (!window.mammoth) throw Error('No cargó el lector Word.');
    return minimize((await window.mammoth.extractRawText({ arrayBuffer: buffer })).value);
  }
  if (!/\.pdf$/i.test(file.name)) return null;
  const pdfjs = await import('https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs';
  const pdf = await pdfjs.getDocument({ data: buffer, isEvalSupported: false }).promise;
  try {
    if (pdf.numPages > 100) throw Error('El PDF supera las 100 páginas.');
    const pages = [];
    let allReadable = true;
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i), content = await page.getTextContent();
      const text = content.items.map(item => item.str + (item.hasEOL ? '\n' : ' ')).join('');
      if (text.trim().length < 80) allReadable = false;
      pages.push('[Página ' + i + ']\n' + text);
    }
    // A mixed scanned/text PDF must retain its scanned pages.
    if (!allReadable) return null;
    const minimized = minimize(pages.join('\n\n'));
    if (minimized.trim().length < 80) throw Error('No fue posible excluir los datos personales sin perder el contenido. Carga una versión sin datos bancarios o de contacto.');
    return minimized;
  } finally { await pdf.destroy(); }
}
async function base64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]); reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}
async function processQueue(errorsOnly = false, only = null) {
  if (busy) return;
  await restore;
  busy = true; stopping = false; drawQueue();
  try {
    const owner = await ensureAuth();
    const items = (only ? [only] : queue.filter(i => errorsOnly ? i.state === 'Error de procesamiento' : i.state === 'Pendiente')).filter(i => i.ownerUid === owner.uid);
    for (const item of items) {
      if (stopping || firebase.auth().currentUser?.uid !== owner.uid) break;
      try {
        item.state = 'Procesando documento'; item.error = null; drawQueue(); await persist(item);
        const text = await localText(item.file);
        item.state = 'Identificando docente'; drawQueue();
        const payload = { action: 'process', period: item.period, filename: item.file.name, fileHash: item.fileHash,
          base64: await base64(item.file), text, useFallback: !!item.useFallback, replaces: item.replaces,
          forceExtraction: !!item.forceExtraction, expectedVersion: item.expectedVersion };
        item.state = 'Conciliando registros'; drawQueue();
        const result = await call(payload);
        item.recordId = result.record.id;
        item.state = pending(result.record).length ? 'Requiere revisión' : 'Procesado correctamente';
        if (result.duplicate) item.error = 'Documento ya registrado; se reutilizó la conciliación existente.';
        await persist(item); drawQueue();
      } catch (error) {
        item.state = 'Error de procesamiento'; item.error = error.message; await persist(item); drawQueue();
      }
    }
    await refresh();
  } catch (error) { status(error.message); }
  finally { busy = false; drawQueue(); }
}
function allRows() {
  if (!snapshot) return [];
  const rows = records.map(r => ({ ...r, displayName: snapshot.teachers.find(t => t.id === r.teacherId)?.name || (r.corrected || r.original).teacherName || 'Sin identificar' }));
  for (const t of snapshot.teachers) if ((t.classes.length || t.total) && !records.some(r => r.teacherId === t.id))
    rows.push({ id: null, teacherId: t.id, displayName: t.name, reference: t, result: null });
  return rows;
}
function draw() {
  const rows = allRows(), accounts = rows.filter(r => r.id), missing = rows.filter(r => !r.id);
  const received = new Set(accounts.filter(r => r.teacherId).map(r => r.teacherId));
  const ripTotal = (snapshot?.teachers || []).reduce((s,t) => s + t.total, 0);
  const documentTotal = accounts.reduce((s,r) => s + (r.result.documentTotal || 0), 0);
  const differences = (snapshot?.teachers || []).map(t => accounts.filter(r => r.teacherId === t.id).reduce((s,r) => s + (r.result.documentTotal || 0), 0) - t.total);
  differences.push(...accounts.filter(r => !r.teacherId).map(r => r.result.documentTotal || 0));
  const kpis = [
    ['Docentes con liquidación', snapshot?.teachers.filter(t => t.classes.length || t.total).length || 0], ['Cuentas recibidas', accounts.length],
    ['Pendientes de recibir', (snapshot?.teachers || []).filter(t => (t.classes.length || t.total) && !received.has(t.id)).length],
    ['Valor y clases coinciden', accounts.filter(financialMatch).length],
    ['Con alertas', accounts.filter(r => pending(r).length || r.stale).length],
    ['No coinciden', accounts.filter(r => r.result.status === 'No coincide').length],
    ['Aprobadas', accounts.filter(r => r.approved && !r.stale).length],
    ['Total RIP', money(ripTotal)],
    ['Total cobrado', money(documentTotal)],
    ['Diferencia neta', money(documentTotal - ripTotal)],
    ['Diferencias absolutas', money(differences.reduce((s,v) => s + Math.abs(v), 0))],
    ['Alertas pendientes', accounts.reduce((s,r) => s + pending(r).length + (r.stale ? 1 : 0), 0)]
  ];
  $a('#autoKpis').innerHTML = kpis.map(([label, value]) => '<div>' + h(label) + '<strong>' + h(value) + '</strong></div>').join('');
  const types = [...new Set(accounts.flatMap(r => pending(r).map(a => a.code)))].sort();
  const previous = $a('#autoAlertFilter').value;
  $a('#autoAlertFilter').innerHTML = '<option value="">Todos los tipos de alerta</option>' + types.map(c => '<option value="' + h(c) + '">' + h(c) + '</option>').join('');
  $a('#autoAlertFilter').value = types.includes(previous) ? previous : '';
  const previousTeacher = $a('#autoRipTeacher').value;
  const available = (snapshot?.teachers || []).filter(t=>t.classes.length);
  $a('#autoRipTeacher').innerHTML = '<option value="">Selecciona un docente…</option>'+available.map(t=>'<option value="'+h(t.id)+'">'+h(t.name)+'</option>').join('');
  $a('#autoRipTeacher').value = previousTeacher;
  drawRipClasses();
  drawRows();
}
function drawRipClasses() {
  const teacher = snapshot?.teachers.find(t=>t.id===$a('#autoRipTeacher').value);
  $a('#autoRipClasses').innerHTML = teacher ? teacher.classes.slice().sort((a,b)=>a.date.localeCompare(b.date)||String(a.start).localeCompare(String(b.start))).map(c=>
    '<tr><td>'+h(c.date)+'</td><td>'+h(c.service)+'</td><td>'+h(c.start||'Sin hora')+'</td><td>'+h(c.participantCount??'Sin dato')+'</td><td>'+h(c.category)+'</td><td>'+h(c.special?'Jornada fija':c.rate==null?'Sin tarifa':money(c.rate))+'</td><td>'+h(c.quantity)+'</td><td>'+h(money(c.amount))+'</td></tr>').join('') : '<tr><td colspan="8">Selecciona un docente para consultar sus registros reales.</td></tr>';
}
function drawRows() {
  const filter = $a('#autoFilter').value, query = E.norm($a('#autoSearch').value), code = $a('#autoAlertFilter').value;
  const rows = allRows().filter(r => (!query || E.norm(r.displayName).includes(query)) && (!code || pending(r).some(a => a.code === code)) &&
    (filter === 'all' || filter === 'missing' && !r.id || filter === 'unknown' && r.id && !r.teacherId ||
      filter === 'alerts' && (pending(r).length || r.stale) || filter === 'match' && financialMatch(r) ||
      filter === 'difference' && r.result?.status === 'No coincide' || filter === 'approved' && r.approved && !r.stale ||
      filter === 'pending' && r.id && (!r.approved || r.stale) || filter === 'money' && r.result?.difference != null && r.result.difference !== 0));
  const sort = $a('#autoSort').value;
  rows.sort((a,b) => {
    if (sort === 'name') return a.displayName.localeCompare(b.displayName, 'es');
    if (sort === 'status') return state(a).localeCompare(state(b), 'es');
    if (sort === 'difference') return Math.abs(b.result?.difference || 0) - Math.abs(a.result?.difference || 0);
    if (sort === 'date') return (b.processedAt || '').localeCompare(a.processedAt || '');
    return (b.stale ? 1000 : 0) + pending(b).length - (a.stale ? 1000 : 0) - pending(a).length;
  });
  $a('#autoRows').innerHTML = rows.map(r => '<tr><td>' + h(r.displayName) + '</td><td>' + rowReview(r) + '</td><td>' + h(r.filename || 'Pendiente') + '</td><td>' +
    h(r.teacherId ? r.reference?.classes.length ?? r.result?.ripCount ?? 0 : '—') + '</td><td>' + h(r.result?.documentCount ?? '—') + '</td><td>' +
    ((r.reference?.total ?? r.result?.ripTotal) == null ? '—' : h(money(r.reference?.total ?? r.result?.ripTotal))) + '</td><td>' + (r.result?.documentTotal == null ? '—' : h(money(r.result.documentTotal))) + '</td><td>' +
    (r.result?.difference == null ? '—' : h(money(r.result.difference))) + '</td><td>' + badge(r) + '</td><td>' +
    (r.id ? '<button class="ghost" data-detail="' + h(r.id) + '">Revisar</button>' : 'Sin documento') + '</td></tr>').join('') ||
    '<tr><td colspan="10">No hay cuentas para este filtro.</td></tr>';
}
function rowReview(r) {
  if (!r.result) return 'Falta cargar la cuenta de cobro';
  const summary = E.reviewSummary(r.corrected || r.original || {}, r.reference, r.result);
  return '<b>' + h(summary.money) + '</b>' + (summary.issues.length ? '<br>' + h(summary.issues[0].title) + '<br>' + h(summary.issues[0].detail.split('\n')[0]) + '<br>' + h(summary.issues.length) + ' clase(s) o dato(s) por revisar' : '<br>' + h(pending(r).length) + ' alerta(s)');
}
function showDetail(id) {
  const r = records.find(r => r.id === id); if (!r) return;
  selected = r; renderDetail();
  if (!dialog.open) dialog.showModal();
}
function renderDetail() {
  const r = selected, doc = r.corrected || r.original;
  $a('#autoDetailTitle').textContent = doc.teacherName || r.filename;
  const teachers = snapshot?.teachers || [];
  const review = E.reviewSummary(doc, r.reference, r.result);
  $a('#autoDetail').innerHTML = `
    <div class="auto-toolbar">${badge(r)}<span>${h(r.period.from)} al ${h(r.period.to)} · Versión ${r.version}</span>
      <button data-action="original" class="ghost">Ver documento original</button><button data-action="history" class="ghost">Historial de decisiones</button></div>
    <section class="auto-review" aria-label="Qué debes revisar primero">
      <h3>Qué debes revisar primero</h3><p><b>${h(review.money)}</b></p>
      ${review.cause ? '<p>'+h(review.cause)+'</p>' : ''}
      ${review.issues.length ? '<ul>'+review.issues.map(issue=>'<li><b>'+h(issue.title)+'</b><p class="auto-evidence">'+h(issue.detail)+'</p></li>').join('')+'</ul>' : '<p>No se detectaron diferencias entre las clases asociadas. Revisa las alertas de datos y documentos antes de aprobar.</p>'}
    </section>
    <p>Total declarado: <b>${doc.total == null ? 'Sin determinar' : h(money(doc.total))}</b> · Total a pagar: <b>${r.result.ripTotal == null ? 'Sin determinar' : h(money(r.result.ripTotal))}</b> · Diferencia: <b>${r.result.difference == null ? 'Sin determinar' : h(money(r.result.difference))}</b></p>
    <p>Base RIP: <b>${h(money(r.reference?.ripBaseTotal ?? r.result.ripTotal ?? 0))}</b> · Valores adicionales: <b>${h(money(r.reference?.additionalTotal || 0))}</b></p>
    ${(r.reference?.additionalItems || []).map(x=>'<p class="auto-evidence">'+h(money(x.amount))+' · '+h(x.reason)+'</p>').join('')}
    <h3>Comparación de clases</h3>
    <label><input type="checkbox" id="autoOnlyIssues" checked>Mostrar únicamente inconsistencias</label>
    <div class="tableWrap"><table><thead><tr><th>Qué revisar</th><th>Fecha documento</th><th>Fecha RIP</th><th>Servicio documento / RIP</th><th>Horario documento</th><th>Horario RIP</th><th>Integrantes RIP</th><th>Clasificación y tarifa del docente</th><th>Valor documento</th><th>Valor RIP</th><th>Diferencia</th><th>Estado / Asociación manual</th></tr></thead><tbody id="autoComparison"></tbody></table></div>
    <p class="hint">Las coincidencias se asocian automáticamente. Cambiar una asociación es opcional y solo se necesita para corregirla o resolver una ambigüedad.</p>
    <button data-action="links" class="ghost" hidden id="autoSaveLinks">Guardar cambios de asociación</button>
    <p class="hint">Modelo: ${h(r.model)} · Tokens: ${h(r.usage?.total_tokens ?? 'No disponibles')} · Costo USD: ${h(r.costUsd ?? 'Sin tarifa configurada')} · Motor: ${h(r.engineVersion)}</p>
    <details><summary>Información general extraída</summary><pre>${h(JSON.stringify(Object.fromEntries(Object.entries(doc).filter(([key]) => key !== 'classes')), null, 2))}</pre></details>
    <div id="autoOriginal"></div><div id="autoHistory"></div>
    <label for="autoTeacher">Docente confirmado</label>
    ${!r.teacherId && r.identity?.candidates?.length ? '<p class="auto-alert">Confirma cuál de estos nombres corresponde al documento:</p><ul>'+r.identity.candidates.map(id=>{const t=teachers.find(t=>t.id===id);return t?'<li>'+h(t.name)+' · '+t.classes.length+' registros · '+h(money(t.total))+'</li>':'';}).join('')+'</ul>' : ''}
    <select id="autoTeacher"><option value="">Selecciona…</option>${teachers.map(t => '<option value="' + h(t.id) + '" ' + (r.teacherId === t.id ? 'selected' : '') + '>' + h(t.name) + '</option>').join('')}</select>
    <label><input type="checkbox" id="autoRemember">Recordar esta asociación de nombre para próximas cuentas</label>
    <label for="autoReason">Motivo u observación administrativa</label><textarea id="autoReason" maxlength="2000" placeholder="Describe la evidencia de la corrección, asociación o excepción."></textarea>
    <div class="auto-toolbar"><button data-action="assign" class="ghost">Confirmar docente</button><button data-action="note" class="ghost">Guardar observación</button></div>
    <h3>Alertas y evidencia</h3>
    ${r.stale ? '<p class="auto-alert">Se muestra la comparación actual con RIP. Pulsa Volver a conciliar para guardar esta versión sin consumir OpenAI. La aprobación anterior requiere nueva revisión.</p>' : ''}
    <div id="autoAlerts">${r.result.alerts.map((a, index) => '<div class="auto-alert ' + (a.severity==='info'?'informative':a.resolution ? 'resolved' : '') + '">' +
      '<label>'+(a.severity==='info'?'Información · ':'<input type="checkbox" data-alert-index="' + index + '" ' + (a.resolution ? 'disabled' : 'checked') + '>')+'<b>' + h(E.explainAlert(a).title) + '</b><span class="auto-evidence">' + h(E.explainAlert(a).detail) + '</span>' + '</label>' +
      (a.document?.page ? '<p>Página ' + h(a.document.page) + '</p>' : '') +
      '<details><summary>Ver datos técnicos de la comparación</summary><pre>' + h(JSON.stringify({ documento:a.document, rip:a.rip },null,2)) + '</pre></details>' +
      (a.severity==='info'?'':a.resolution ? '<p>Excepción: ' + h(a.resolution.reason) + ' · ' + h(a.resolution.email) + '</p>' : '<button class="ghost" data-exception="' + index + '">Justificar diferencia</button>') + '</div>').join('') || '<p>No hay alertas.</p>'}</div>
    <button class="ghost" data-action="message">Generar mensaje de corrección</button>
    <div id="autoMessageBox" hidden><textarea id="autoMessage" readonly aria-label="Mensaje de corrección"></textarea><button data-action="copy" class="ghost">Copiar mensaje</button><button data-action="request" class="ghost">Registrar solicitud de corrección</button></div>
    <details><summary>Corregir extracción conservando el original</summary><p class="hint">Edita los datos JSON. Usa null para datos ausentes. El motivo es obligatorio.</p><textarea class="auto-json" id="autoCorrected" spellcheck="false" aria-label="Datos extraídos">${h(JSON.stringify(doc,null,2))}</textarea><button data-action="correct" class="ghost">Guardar corrección y conciliar</button></details>
    <label>Reemplazar por documento corregido<input type="file" id="autoReplacement" accept=".pdf,.docx,.jpg,.jpeg,.png"></label>
    <details><summary>Reprocesar extracción con OpenAI</summary><p class="hint">Genera consumo de API y una nueva versión de extracción. Selecciona el mismo archivo original. Las correcciones y excepciones anteriores quedan en el historial.</p>
      <label><input type="checkbox" id="autoHigherModel">Utilizar modelo de mayor capacidad</label>
      <input id="autoReextract" type="file" accept=".pdf,.docx,.jpg,.jpeg,.png"></details>
    <div class="auto-toolbar"><button data-action="reconcile" class="primary">Volver a conciliar sin consumir OpenAI</button><button data-action="approve" class="primary" ${pending(r).length || r.stale || r.approved || !r.teacherId ? 'disabled' : ''}>Aprobar cuenta</button></div>
  `;
  drawComparison();
}
function drawComparison() {
  const r = selected, doc = r.corrected || r.original, refs = r.reference?.classes || [], only = $a('#autoOnlyIssues').checked;
  $a('#autoComparison').innerHTML = r.result.matches.filter(m => !only || m.status !== 'match' || pending(r).some(a=>a.line===m.line && m.line!==null)).map(m => {
    const d = m.line === null ? null : doc.classes[m.line], suggested = m.ripIndex === null && (m.suggestedRipIndex != null || m.suggestedRipIndices?.length);
    const grouped = (m.suggestedRipIndices||[]).map(j=>refs[j]).filter(Boolean);
    const rip = grouped.length ? {date:[...new Set(grouped.map(c=>c.date))].join(', '),service:grouped.map(c=>c.service).join(' + '),
      start:grouped.map(c=>c.start||'?').join(' + '),end:null,category:'Bloques por confirmar',rate:null,amount:grouped.reduce((s,c)=>s+c.amount,0)}
      : refs[m.ripIndex ?? m.suggestedRipIndex] || null;
    return '<tr><td><b>' + h({match:'Coincide',difference:'Revisar diferencias',review:'Confirmar asociación',missing:'Clase de RIP sin asociación en la cuenta'}[m.status]) + '</b><p class="auto-evidence">' + h(r.result.alerts.filter(a=>!a.resolution && a.severity!=="info" && (m.line!=null ? a.line===m.line : a.line==null && a.ripIndex===m.ripIndex)).map(a=>a.description).join('\n')) + '</p></td><td>' + h(d?.date||'—') + '</td><td>' + h(rip?.date||'—')+(suggested?'<br><b>Propuesta sin confirmar</b>':'')+'</td><td>' + h(d?.service||'Sin indicar')+'<br>RIP: '+h(rip?.service||'Sin asociación') + '</td><td>' + h(d ? (d.start || '?') + '–' + (d.end || '?') : '—') +
      '</td><td>' + h(rip ? (rip.start || '?') + '–' + (rip.end || '?') : '—') + '</td><td>'+h(rip?.participantCount??'—')+'</td><td>'+h(rip?.category||'—')+'<br>'+h(rip?.special?'Jornada fija':rip?.rate==null?'Sin tarifa':money(rip.rate))+'</td><td>' + (d?.amount == null ? '—' : h(money(d.amount))) +
      '</td><td>' + (rip?.amount == null ? '—' : h(money(rip.amount))) + '</td><td>' + (d?.amount != null && rip?.amount != null ? h(money(d.amount - rip.amount)) : '—') +
      '</td><td>' + h({ match:'Coincide',difference:'Con diferencias',review:'Por confirmar',missing:'RIP sin cobrar' }[m.status]) +
      (m.line === null ? '' : (m.ripIndex!==null?'<p><b>'+h(m.manual?'Asociación manual guardada':'Asociada automáticamente')+'</b></p>':'')+
        '<details><summary>'+(m.ripIndex!==null?'Cambiar asociación (opcional)':'Resolver asociación pendiente')+'</summary><select aria-label="Asociar clase ' + (m.line + 1) + '" data-line="' + m.line + '"><option value="">' + (m.ripIndex!==null?'Mantener asociación automática':'Sin asociación confirmada') + '</option>' +
        refs.map((ref, index) => '<option value="' + index + '" ' + (r.links?.[m.line] === index ? 'selected' : '') + '>' + h(ref.date + ' · ' + ref.service + ' · ' + (ref.start || '?')) + '</option>').join('') + '</select>') +
      (m.line===null?'':'</details>')+'</td></tr>';
  }).join('');
}
async function update(action, extra = {}) {
  const result = await call({ action, id: selected.id, expectedVersion: selected.version, reason: $a('#autoReason')?.value || null, ...extra });
  const index = records.findIndex(r => r.id === result.record.id);
  if (index >= 0) records[index] = result.record; else records.push(result.record);
  selected = result.record; draw(); renderDetail(); $a('#autoDetailStatus').textContent = 'Decisión registrada. La cuenta debe aprobarse por separado.';
}
dialog.addEventListener('click', async event => {
  const button = event.target.closest('button');
  if (!button || button.id === 'autoClose') return;
  button.disabled = true;
  try {
    const action = button.dataset.action;
    if (button.dataset.exception !== undefined) await update('update', { exception: selected.result.alerts[+button.dataset.exception].id });
    else if (action === 'assign') await update('update', { teacherId: $a('#autoTeacher').value, rememberAlias: $a('#autoRemember').checked });
    else if (action === 'correct') { const corrected = S.validate(JSON.parse($a('#autoCorrected').value)); await update('update', { corrected }); }
    else if (action === 'links') {
      const links = { ...selected.links };
      dialog.querySelectorAll('[data-line]').forEach(s => { if (s.value === '') delete links[s.dataset.line]; else links[s.dataset.line] = +s.value; });
      await update('update', { links });
    } else if (action === 'note' || action === 'request') await update('update', { reason: action === 'request' ? 'Solicitud de corrección preparada: ' + $a('#autoMessage').value : $a('#autoReason').value });
    else if (action === 'reconcile') await update('reconcile');
    else if (action === 'approve') { await call({ action:'approve', items:[{id:selected.id,version:selected.version}] }); const id=selected.id; await refresh(); showDetail(id); }
    else if (action === 'message') {
      const alerts = [...dialog.querySelectorAll('[data-alert-index]:checked')].map(c => selected.result.alerts[+c.dataset.alertIndex]).filter(a => !a.resolution);
      if (!alerts.length) throw Error('Selecciona las alertas reales para incluir en el mensaje.');
      $a('#autoMessage').value = E.correctionMessage(selected.corrected || selected.original, alerts); $a('#autoMessageBox').hidden = false;
    } else if (action === 'copy') { await navigator.clipboard.writeText($a('#autoMessage').value); $a('#autoDetailStatus').textContent = 'Mensaje copiado. No se envió automáticamente.'; }
    else if (action === 'history') {
      const result = await call({ action:'history', id:selected.id });
      $a('#autoHistory').innerHTML = '<h3>Historial de decisiones</h3><pre>' + h(JSON.stringify(result.history,null,2)) + '</pre>';
    } else if (action === 'original') {
      const result = await call({ action:'original', id:selected.id });
      if (blobUrl) URL.revokeObjectURL(blobUrl);
      const bytes = Uint8Array.from(atob(result.base64), c => c.charCodeAt(0));
      const ext = result.filename.split('.').pop().toLowerCase();
      blobUrl = URL.createObjectURL(new Blob([bytes], { type:ext === 'pdf' ? 'application/pdf' : ext === 'png' ? 'image/png' : /jpe?g/.test(ext) ? 'image/jpeg' : 'application/octet-stream' }));
      $a('#autoOriginal').innerHTML = '<p><a href="' + h(blobUrl) + '" download="' + h(result.filename) + '">Descargar documento original</a></p>' +
        (ext === 'pdf' ? '<iframe title="Documento original" src="' + h(blobUrl) + '"></iframe>' : /png|jpe?g/.test(ext) ? '<img alt="Documento original" style="max-width:100%" src="' + h(blobUrl) + '">' : '<p>Descarga el archivo Word para revisar su formato original.</p>');
    }
  } catch (error) { $a('#autoDetailStatus').textContent = error.message; }
  finally { button.disabled = false; }
});
dialog.addEventListener('change', async event => {
  if (event.target.matches('[data-line]')) $a('#autoSaveLinks').hidden=false;
  if (event.target.id === 'autoOnlyIssues') drawComparison();
  if (event.target.id === 'autoReplacement' && event.target.files.length) {
    try { await addFiles(event.target.files, selected.id); $a('#autoDetailStatus').textContent = 'Versión corregida agregada a la cola. Procesa el documento para reemplazar la cuenta conservando su historial.'; }
    catch (error) { $a('#autoDetailStatus').textContent = error.message; }
  }
  if (event.target.id === 'autoReextract' && event.target.files.length) {
    try {
      const file = event.target.files[0];
      const fileHash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))].map(b => b.toString(16).padStart(2, '0')).join('');
      if (fileHash !== selected.fileHash) throw Error('El archivo cambió. Utiliza Reemplazar por documento corregido.');
      const item = { id:crypto.randomUUID(), ownerUid:firebase.auth().currentUser.uid, file, fileHash, period:selected.period, state:'Pendiente', forceExtraction:true,
        expectedVersion:selected.version, useFallback:$a('#autoHigherModel').checked };
      queue.push(item); await persist(item); await processQueue(false, item);
      showDetail(selected.id);
    } catch (error) { $a('#autoDetailStatus').textContent = error.message; }
  }
});
$a('#autoClose').onclick = () => dialog.close();
dialog.addEventListener('close', () => { if (blobUrl) { URL.revokeObjectURL(blobUrl); blobUrl = null; } });
$a('#autoFiles').onchange = event => addFiles(event.target.files).then(() => { event.target.value = ''; }).catch(error => status(error.message));
$a('#autoDrop').addEventListener('dragover', e => { e.preventDefault(); e.currentTarget.classList.add('drag'); });
$a('#autoDrop').addEventListener('dragleave', e => e.currentTarget.classList.remove('drag'));
$a('#autoDrop').addEventListener('drop', e => { e.preventDefault(); e.currentTarget.classList.remove('drag'); if (!busy) addFiles(e.dataTransfer.files).catch(error => status(error.message)); });
$a('#autoQueue').onclick = async event => {
  if (busy) return;
  try {
    if (event.target.dataset.remove !== undefined) { const i = +event.target.dataset.remove; await persist(queue[i], true); queue.splice(i, 1); drawQueue(); }
    if (event.target.dataset.fallback !== undefined) { const item = queue[+event.target.dataset.fallback]; item.useFallback = true; await processQueue(true, item); }
  } catch (error) { status(error.message); }
};
$a('#autoRows').onclick = event => { const button = event.target.closest('[data-detail]'); if (button) showDetail(button.dataset.detail); };
$a('#autoRipTeacher').onchange = drawRipClasses;
$a('#autoRefresh').onclick = () => refresh().catch(() => {});
$a('#autoProcess').onclick = () => processQueue();
$a('#autoRetry').onclick = () => processQueue(true);
$a('#autoStop').onclick = () => { stopping = true; status('Se detendrá al terminar el documento actual. La cola queda guardada en este navegador.'); };
$a('#autoBulk').onclick = async () => {
  if (busy) return;
  busy = true; drawQueue();
  try {
    await refresh();
    const ready = records.filter(r => r.teacherId && !r.stale && !r.approved && r.result.status === 'Coincide' && !pending(r).length);
    if (!ready.length) { status('No hay cuentas que coincidan completamente y estén pendientes de aprobación.'); return; }
    let count = 0;
    for (let i = 0; i < ready.length; i += 25) { const result = await call({ action:'approve', items:ready.slice(i,i+25).map(r => ({id:r.id,version:r.version})) }); count += result.approved; }
    await refresh(); status(count + ' cuentas aprobadas. No se generaron egresos ni pagos.');
  } catch (error) { status(error.message); }
  finally { busy = false; drawQueue(); }
};
for (const id of ['#autoSearch','#autoFilter','#autoAlertFilter','#autoSort']) $a(id).addEventListener(id === '#autoSearch' ? 'input' : 'change', drawRows);
function changedPeriod() {
  epoch++; snapshot = null; records = []; drawAdditional(); draw(); if (dialog.open) dialog.close();
  status('Periodo cambiado. Carga el periodo para consultar sus cuentas.');
  if (firebase.auth().currentUser) refresh().catch(() => {});
}
for (const id of ['#mes','#desde','#hasta','#btnModoRango']) $a(id).addEventListener(id === '#btnModoRango' ? 'click' : 'change', changedPeriod);
window.addEventListener('rip:liquidacion', () => {
  if (snapshot && !busy) refresh().catch(() => {});
});
firebase.auth().onAuthStateChanged(user => {
  for (const stop of configUnsubscribes) stop();
  configUnsubscribes = [];
  if (referenceRefreshTimer) clearTimeout(referenceRefreshTimer);
  epoch++;
  if (!user) { snapshot = null; window.setAdditionalValues?.([]); drawAdditional(); records = []; selected = null; if (dialog.open) dialog.close(); draw(); status('Inicia sesión para consultar información financiera.'); }
  else {
    for (const name of ['tarifas_docentes', 'jornadas_docentes']) {
      let initial = true;
      const ref = initFirebase().collection('configuracion').doc(name);
      const stop = ref.onSnapshot?.(() => {
        if (initial) { initial = false; return; }
        if (snapshot && !busy) {
          clearTimeout(referenceRefreshTimer);
          referenceRefreshTimer = setTimeout(() => refresh().catch(() => {}), 400);
        }
      }, () => {});
      if (stop) configUnsubscribes.push(stop);
    }
  }
  drawQueue();
});
const additionalSection = document.createElement('section');
additionalSection.className = 'card additional-section';
additionalSection.innerHTML = `<h2>Valores adicionales</h2>
  <p>Agrega un valor al total a pagar del docente en el periodo seleccionado. No aumenta la cantidad de clases.</p>
  <p id="additionalPeriod"></p><button id="additionalLoad" class="ghost" type="button">Cargar docentes del periodo</button>
  <form id="additionalForm">
    <label>Docente<select id="additionalTeacher" required><option value="">Carga el periodo para seleccionar…</option></select></label>
    <label>Valor adicional ($)<input id="additionalAmount" type="number" min="0.01" max="1000000000" step="0.01" required></label>
    <label>Justificación<textarea id="additionalReason" required maxlength="2000" placeholder="Ej.: excepción de primera vez del 19/11 autorizada por administración"></textarea></label>
    <button class="primary" type="submit">Agregar valor adicional</button>
  </form><p id="additionalStatus" role="status"></p><div id="additionalList"></div>`;
section.before(additionalSection);
let additionalRequestId = null;
function drawAdditional() {
  if (!document.querySelector('#additionalTeacher')) return;
  $a('#additionalPeriod').textContent = snapshot ? 'Periodo: '+snapshot.period.from+' al '+snapshot.period.to : 'Utiliza las fechas Desde y Hasta seleccionadas arriba.';
  const previous = $a('#additionalTeacher').value;
  $a('#additionalTeacher').innerHTML = '<option value="">Selecciona docente…</option>' + (snapshot?.teachers || []).map(t=>'<option value="'+h(t.id)+'">'+h(t.name)+'</option>').join('');
  $a('#additionalTeacher').value = previous;
  const items = (snapshot?.additionalValues || []).filter(x=>!x.removedAt && x.period.from === snapshot.period.from && x.period.to === snapshot.period.to);
  $a('#additionalList').innerHTML = items.length ? '<ul>'+items.map(x=>'<li><b>'+h(x.teacherName)+' · '+h(money(x.amount))+'</b><p>'+h(x.reason)+'</p><small>'+h(x.period.from)+' al '+h(x.period.to)+'</small> <button class="ghost" type="button" data-remove-additional="'+h(x.id)+'">Retirar valor adicional</button></li>').join('')+'</ul>' : '<p>No hay valores adicionales para este periodo.</p>';
}
$a('#additionalLoad').onclick = async ()=>{try{await refresh();}catch(error){$a('#additionalStatus').textContent=error.message;}};
$a('#additionalForm').addEventListener('input',()=>{additionalRequestId=null;});
$a('#additionalForm').addEventListener('submit',async event=>{
  event.preventDefault(); const button=event.submitter; button.disabled=true;
  try {
    additionalRequestId ||= crypto.randomUUID();
    await call({action:'additionalAdd',requestId:additionalRequestId,teacherId:$a('#additionalTeacher').value,amount:Number($a('#additionalAmount').value),reason:$a('#additionalReason').value,period:period()});
    additionalRequestId=null; $a('#additionalAmount').value=''; $a('#additionalReason').value='';
    await refresh(); $a('#additionalStatus').textContent='Valor adicional guardado y sumado al total a pagar. La cantidad de clases no cambió.';
  } catch(error) { $a('#additionalStatus').textContent=error.message; }
  finally {button.disabled=false;}
});
$a('#additionalList').addEventListener('click',async event=>{
  const button=event.target.closest('[data-remove-additional]'); if(!button)return;
  button.disabled=true;
  try {
    const item=snapshot.additionalValues.find(x=>x.id===button.dataset.removeAdditional);
    await call({action:'additionalRemove',requestId:item.id,teacherId:item.teacherId,period:item.period});
    await refresh(); $a('#additionalStatus').textContent='Valor adicional retirado del total. Su registro permanece en el historial.';
  } catch(error) {button.disabled=false;$a('#additionalStatus').textContent=error.message;}
});
draw(); drawQueue();

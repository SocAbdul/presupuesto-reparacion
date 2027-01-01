(function () {
  'use strict';
  const C = Core;
  const $ = s => document.querySelector(s);
  const app = $('#app');
  let db = C.emptyDB(), revision = 0, view = 'list', draft = null, dirty = false, busy = false;
  let query = '', filter = 'all', idb = null, storageMode = 'idb', installPrompt = null, toastTimer;
  let originalSignature = '';
  const clone = v => JSON.parse(JSON.stringify(v));
  const esc = v => String(v ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const options = (map, selected) => Object.entries(map).map(([k, v]) => `<option value="${esc(k)}"${String(k) === String(selected) ? ' selected' : ''}>${esc(v)}</option>`).join('');

  function toast(msg, error = false) {
    const el = $('#toast');
    el.textContent = msg;
    el.className = 'show' + (error ? ' error' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.className = ''; }, error ? 7000 : 3500);
  }
  function openStorage() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) return reject(new Error('IndexedDB no disponible'));
      const r = indexedDB.open('presupuesto-reparacion', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('state');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
      r.onblocked = () => reject(new Error('El almacenamiento está bloqueado por otra pestaña.'));
    });
  }
  function readStorage() {
    if (storageMode === 'local') {
      const raw = localStorage.getItem('presupuesto-reparacion');
      return Promise.resolve(raw ? JSON.parse(raw) : null);
    }
    return new Promise((resolve, reject) => {
      const tx = idb.transaction('state', 'readonly');
      const r = tx.objectStore('state').get('db');
      r.onsuccess = () => resolve(r.result || null);
      r.onerror = () => reject(r.error);
    });
  }
  async function commit(mutator) {
    if (busy) throw new Error('Espera a que termine el guardado.');
    busy = true;
    try {
      const next = clone(db);
      mutator(next);
      const clean = C.parseDB(next);
      const record = { revision: revision + 1, data: clean };
      if (storageMode === 'local') {
        const current = await readStorage();
        if ((current ? current.revision : 0) !== revision) throw new Error('Otra pestaña ha cambiado los datos. Recarga esta página antes de guardar.');
        localStorage.setItem('presupuesto-reparacion', JSON.stringify(record));
      } else {
        await new Promise((resolve, reject) => {
          const tx = idb.transaction('state', 'readwrite');
          const store = tx.objectStore('state');
          let problem = null;
          const r = store.get('db');
          r.onsuccess = () => {
            const current = r.result;
            if ((current ? current.revision : 0) !== revision) {
              problem = new Error('Otra pestaña ha cambiado los datos. Recarga esta página antes de guardar.');
              tx.abort(); return;
            }
            store.put(record, 'db');
          };
          tx.oncomplete = resolve;
          tx.onabort = tx.onerror = () => reject(problem || tx.error || new Error('No se han podido guardar los datos.'));
        });
      }
      db = clean; revision = record.revision;
    } finally { busy = false; }
  }
  function markDirty() {
    dirty = true;
    const el = $('#save-state');
    if (el) el.textContent = 'Cambios sin guardar';
  }
  function canLeave() {
    if (busy) return false;
    return !dirty || confirm('Hay cambios sin guardar. ¿Quieres salir y descartarlos?');
  }
  function go(v) {
    if (!canLeave()) return;
    dirty = false; draft = null; view = v; render(); window.scrollTo(0, 0);
  }
  function field(label, key, value, opts = {}) {
    const { type = 'text', scope = 'order', full = false, required = false, placeholder = '', attrs = '', hint = '' } = opts;
    const id = scope + '-' + key;
    const common = `id="${id}" data-scope="${scope}" data-key="${key}" ${required ? 'required' : ''} ${attrs}`;
    let control;
    if (type === 'textarea') control = `<textarea ${common} rows="3" maxlength="5000" placeholder="${esc(placeholder)}">${esc(value)}</textarea>`;
    else if (opts.map) control = `<select ${common}>${options(opts.map, value)}</select>`;
    else control = `<input type="${type}" ${common} value="${esc(value)}" maxlength="300" placeholder="${esc(placeholder)}" ${type === 'number' ? 'inputmode="decimal" min="0" step="any"' : ''}>`;
    return `<div class="field${full ? ' full' : ''}"><label for="${id}">${label}${required ? ' *' : ''}</label>${control}${hint ? `<small>${hint}</small>` : ''}</div>`;
  }
  function button(label, action, cls = '', attrs = '') {
    return `<button type="button" class="btn ${cls}" data-action="${action}" ${attrs}>${label}</button>`;
  }
  function badge(o) { return `<span class="badge status-${esc(o.status)}">${esc(C.STATUSES[o.status])}</span>`; }
  function render() {
    $('#brand-name').textContent = db.shop.name || 'Taller';
    document.querySelectorAll('nav button').forEach(b => {
      const active = b.dataset.view === view || (b.dataset.view === 'list' && ['edit', 'doc'].includes(view));
      if (active) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    if (view === 'list') renderList();
    else if (view === 'edit') renderEdit();
    else if (view === 'doc') renderDoc();
    else if (view === 'shop') renderShop();
    else if (view === 'data') renderData();
  }

  function filtered() {
    const q = query.trim().toLocaleLowerCase('es');
    return db.orders.filter(o => {
      const okStatus = filter === 'all' || (filter === 'active' ? !['entregado', 'cancelado'].includes(o.status) : o.status === filter);
      const text = [C.orderCode(o), o.customer, o.phone, o.brand, o.model, o.identifier, o.fault].join(' ').toLocaleLowerCase('es');
      return okStatus && (!q || text.includes(q));
    }).sort((a, b) => Number(a.sample) - Number(b.sample) || (b.number || 0) - (a.number || 0));
  }
  function renderList() {
    const real = db.orders.filter(o => !o.sample);
    const active = real.filter(o => ['aceptado', 'reparacion', 'listo'].includes(o.status));
    const ready = real.filter(o => o.status === 'listo');
    const pending = real.filter(o => !['cancelado', 'presupuesto'].includes(o.status)).reduce((s, o) => s + C.calculate(o).pending, 0);
    const hasSample = db.orders.some(o => o.sample);
    app.innerHTML = `
      <div class="page-head"><div><p class="eyebrow">Control del taller</p><h1>Presupuestos y órdenes</h1><p class="muted">Desde el primer presupuesto hasta la entrega del dispositivo.</p></div>
      ${button('+ Nueva orden', 'new', 'primary')}</div>
      ${!db.shop.name ? `<div class="notice"><span>Añade los datos de tu tienda para que aparezcan en los documentos del cliente.</span>${button('Configurar tienda', 'shop', 'small')}</div>` : ''}
      <div class="stats">
        <div><span>Presupuestos pendientes</span><strong>${real.filter(o => o.status === 'presupuesto').length}</strong></div>
        <div><span>Reparaciones en curso</span><strong>${active.length}</strong></div>
        <div><span>Listos para recoger</span><strong>${ready.length}</strong></div>
        <div><span>Pendiente de cobro</span><strong>${C.money(pending)}</strong></div>
      </div>
      <section class="card">
        <div class="filters">
          <div class="field grow"><label for="search">Buscar</label><input id="search" type="search" value="${esc(query)}" placeholder="Cliente, teléfono, dispositivo, IMEI o número"></div>
          <div class="field"><label for="filter">Estado</label><select id="filter">${options({ all: 'Todos', active: 'Sin cerrar', ...C.STATUSES }, filter)}</select></div>
        </div>
        <div id="order-results"></div>
      </section>
      ${hasSample ? `<div class="notice sample">${'<span>El ejemplo contiene datos ficticios y no cuenta en los resúmenes ni en el CSV.</span>'}${button('Eliminar ejemplo', 'delete-sample', 'small')}</div>` : ''}`;
    renderResults();
  }
  function renderResults() {
    const list = filtered();
    const el = $('#order-results');
    if (!db.orders.length) {
      el.innerHTML = `<div class="empty"><h2>Todavía no hay órdenes</h2><p>Crea tu primer presupuesto. Se guarda aquí y puedes continuar más tarde.</p><div class="actions center">${button('Crear primer presupuesto', 'new', 'primary')}${button('Cargar ejemplo ficticio', 'sample')}</div></div>`;
      return;
    }
    if (!list.length) { el.innerHTML = '<div class="empty"><h2>No hay resultados</h2><p>Prueba con otra búsqueda o cambia el filtro.</p></div>'; return; }
    el.innerHTML = `<div class="orders">${list.map(o => {
      const overdue = o.dueDate && o.dueDate < C.today() && !['entregado', 'cancelado'].includes(o.status);
      return `<button type="button" class="order-row" data-action="open" data-id="${esc(o.id)}">
        <span><strong>${esc(C.orderCode(o))}</strong><small>${esc(C.formatDate(C.localDate(o.createdAt)))}</small></span>
        <span><strong>${esc(o.customer)}</strong><small>${esc(o.brand)} ${esc(o.model)}</small></span>
        <span>${badge(o)}${o.sample ? '<small>Ejemplo ficticio</small>' : ''}${overdue ? '<small class="late">Fecha prevista superada</small>' : ''}</span>
        <span class="amount"><strong>${C.money(C.calculate(o).total)}</strong><small>Pendiente: ${C.money(C.calculate(o).pending)}</small></span>
      </button>`;
    }).join('')}</div>`;
  }

  function signatureContent(o) {
    return JSON.stringify({ customer: o.customer, phone: o.phone, brand: o.brand, model: o.model,
      identifier: o.identifier, fault: o.fault, items: o.items.map(i => [i.type, i.description, String(C.number(i.quantity)), String(C.number(i.price))]),
      vat: String(C.number(o.vat)), discountType: o.discountType, discount: String(C.number(o.discount)),
      warrantyDays: String(C.number(o.warrantyDays)), terms: o.terms });
  }

  function beginEdit(o) {
    draft = clone(o);
    // Convert numeric data to strings for editing.
    for (const k of ['vat', 'discount', 'warrantyDays', 'validityDays']) draft[k] = String(draft[k]);
    originalSignature = signatureContent(draft);
    dirty = false; view = 'edit'; render(); window.scrollTo(0, 0);
  }

  function renderEdit() {
    const o = draft;
    const saved = db.orders.some(x => x.id === o.id);
    app.innerHTML = `
      <div class="actions back">${button('← Volver a las órdenes', 'back', 'ghost')}</div>
      <div class="page-head"><div><p class="eyebrow">${esc(C.orderCode(o))}</p><h1>${saved ? 'Editar orden' : 'Nueva orden'}</h1><p id="save-state" class="muted">${saved ? 'Guardada en este navegador' : 'Aún no se ha guardado'}</p></div>
      <div class="actions">${button('Guardar', 'save', 'primary')}${button('Guardar y ver documento', 'save-doc')}</div></div>
      ${o.sample ? '<div class="notice sample"><span>Esta es una orden de EJEMPLO con datos ficticios. Puedes eliminarla cuando quieras.</span></div>' : ''}
      <div id="errors" class="errors" role="alert" hidden></div>
      <div class="editor">
      <div class="stack">
        <section class="card"><h2>1. Cliente y dispositivo</h2><div class="grid">
          ${field('Nombre del cliente', 'customer', o.customer, { required: true, attrs: 'autocomplete="off" list="customers"' })}
          <datalist id="customers">${[...new Set(db.orders.filter(x => !x.sample).map(x => x.customer))].map(n => `<option value="${esc(n)}"></option>`).join('')}</datalist>
          ${field('Teléfono', 'phone', o.phone, { type: 'tel', attrs: 'maxlength="30"', placeholder: 'Con prefijo si no es de España' })}
          ${field('Correo electrónico', 'email', o.email, { type: 'email' })}
          ${field('Estado de la orden', 'status', o.status, { map: C.STATUSES })}
          ${field('Marca', 'brand', o.brand, { required: true })}
          ${field('Modelo', 'model', o.model, { required: true })}
          ${field('Tipo de identificador', 'idType', o.idType, { map: { imei: 'IMEI', serial: 'Número de serie' } })}
          ${field('<span id="identifier-label">' + (o.idType === 'imei' ? 'IMEI' : 'Número de serie') + '</span>', 'identifier', o.identifier, { attrs: 'maxlength="100"' })}
          <div id="identifier-feedback" class="full feedback" aria-live="polite"></div>
          ${field('Avería comunicada', 'fault', o.fault, { type: 'textarea', full: true, required: true })}
          ${field('Fecha prevista de entrega', 'dueDate', o.dueDate, { type: 'date' })}
          ${field('Accesorios entregados', 'accessories', o.accessories, { placeholder: 'Funda, cargador, caja…' })}
        </div></section>
        <section class="card"><h2>2. Estado al recibir el dispositivo</h2><div class="grid three">
          ${Object.entries(C.CONDITIONS).map(([k, label]) => field(label, k, o.conditions[k], { scope: 'condition', map: C.CONDITION_VALUES })).join('')}
          ${field('Observaciones para el cliente', 'notes', o.notes, { type: 'textarea', full: true })}
          ${field('Notas internas (no aparecen en el documento del cliente)', 'internal', o.internal, { type: 'textarea', full: true, hint: 'No guardes aquí el PIN ni el patrón de desbloqueo del cliente.' })}
        </div></section>
        <section class="card"><h2>3. Piezas y mano de obra</h2><p class="muted">Introduce todos los precios sin IVA.</p>
          <div id="items"></div>
          <div class="actions">${button('+ Pieza', 'add-item', 'small', 'data-type="part"')}${button('+ Mano de obra por horas', 'add-item', 'small', 'data-type="hourly"')}${button('+ Mano de obra a precio fijo', 'add-item', 'small', 'data-type="fixed"')}</div>
          <div class="grid spaced">
            ${field('IVA (%)', 'vat', o.vat, { type: 'number', attrs: 'max="100"' })}
            ${field('Tipo de descuento', 'discountType', o.discountType, { map: { percent: 'Porcentaje (%)', fixed: 'Importe fijo sin IVA (€)' } })}
            ${field('Descuento', 'discount', o.discount, { type: 'number' })}
            ${field('Garantía de la tienda (días)', 'warrantyDays', o.warrantyDays, { type: 'number', hint: '0 no muestra una garantía adicional. No afecta a los derechos legales del cliente.' })}
            ${field('Validez del presupuesto (días)', 'validityDays', o.validityDays, { type: 'number' })}
            ${field('Condiciones', 'terms', o.terms, { type: 'textarea', full: true })}
          </div>
        </section>
        <section class="card"><h2>4. Cobros</h2><p class="muted">Registra los anticipos y pagos recibidos, con IVA incluido.</p>
          <div id="payments"></div>${button('+ Registrar pago', 'add-payment', 'small')}
        </section>
        <section class="card"><h2>5. Aceptación del cliente</h2><p class="muted">Opcional. El cliente puede firmar aquí o en el documento impreso. Si cambias los importes o los datos de la reparación, la firma se borrará al guardar.</p>
          <div id="signature-box"></div>
        </section>
        <section class="card"><h2>Historial</h2><ol class="history">${o.history.map(h => `<li><strong>${esc(C.STATUSES[h.status])}</strong> <span>${esc(new Date(h.at).toLocaleString('es-ES'))}</span></li>`).join('')}</ol></section>
      </div>
      <aside class="card summary" id="summary" aria-label="Resumen de importes"></aside>
      </div>
      <div class="actions bottom">
        ${button('Guardar', 'save', 'primary')}
        ${button('Guardar y ver documento', 'save-doc')}
        ${saved && !o.sample ? button('Duplicar como nuevo presupuesto', 'duplicate') : ''}
        ${saved ? button('Eliminar orden', 'delete', 'danger push') : ''}
      </div>`;
    renderItems(); renderPayments(); renderSignature(); updateSummary(); identifierFeedback();
    if (dirty) $('#save-state').textContent = 'Cambios sin guardar';
  }

  function renderItems() {
    $('#items').innerHTML = draft.items.map((it, i) => {
      const input = (label, key, type = 'number') => `<div class="field ${key === 'description' ? 'item-desc' : ''}"><label for="item-${i}-${key}">${label}</label><input id="item-${i}-${key}" type="${type}" data-scope="item" data-index="${i}" data-key="${key}" value="${esc(it[key])}" ${type === 'number' ? 'min="0" step="any" inputmode="decimal"' : 'maxlength="300"'}></div>`;
      return `<div class="item"><div class="item-head"><div class="field"><label for="item-${i}-type">Concepto ${i + 1}</label><select id="item-${i}-type" data-scope="item" data-index="${i}" data-key="type">${options({ part: 'Pieza', hourly: 'Mano de obra por horas', fixed: 'Mano de obra a precio fijo' }, it.type)}</select></div>
      ${button('Quitar', 'remove-item', 'small danger', `data-index="${i}" aria-label="Quitar concepto ${i + 1}"`)}</div>
      <div class="item-grid">
      ${input('Descripción', 'description', 'text')}
      ${it.type === 'fixed' ? '' : input(it.type === 'hourly' ? 'Horas' : 'Cantidad', 'quantity')}
      ${input(it.type === 'hourly' ? '€ / hora sin IVA' : 'Precio unitario sin IVA (€)', 'price')}
      ${it.type === 'part' ? input('Coste unitario para ti (€)', 'cost') : ''}
      </div><div class="item-total" id="item-total-${i}"></div></div>`;
    }).join('');
  }
  function renderPayments() {
    $('#payments').innerHTML = draft.payments.length ? draft.payments.map((p, i) => `
      <div class="payment">
      <div class="field"><label for="pay-${i}-date">Fecha</label><input type="date" id="pay-${i}-date" data-scope="payment" data-index="${i}" data-key="date" value="${esc(p.date)}"></div>
      <div class="field"><label for="pay-${i}-amount">Importe (€)</label><input type="number" min="0.01" step="0.01" inputmode="decimal" id="pay-${i}-amount" data-scope="payment" data-index="${i}" data-key="amount" value="${esc(p.amount)}"></div>
      <div class="field"><label for="pay-${i}-method">Método</label><select id="pay-${i}-method" data-scope="payment" data-index="${i}" data-key="method">${options(C.METHODS, p.method)}</select></div>
      ${button('Quitar', 'remove-payment', 'small danger', `data-index="${i}" aria-label="Quitar pago ${i + 1}"`)}
      </div>`).join('') : '<p class="muted">No hay cobros registrados.</p>';
  }
  function updateSummary() {
    if (!draft || !$('#summary')) return;
    const o = draft;
    const validDiscount = C.number(o.discount) >= 0 && (o.discountType !== 'percent' || C.number(o.discount) <= 100);
    let body;
    if (C.checkNumbers(o) && validDiscount && C.calculate(o).discount <= C.calculate(o).gross) {
      const t = C.calculate(o);
      body = `<dl>
        <div><dt>Subtotal</dt><dd>${C.money(t.gross)}</dd></div>
        <div><dt>Descuento</dt><dd>${C.money(-t.discount)}</dd></div>
        <div><dt>Base imponible</dt><dd>${C.money(t.base)}</dd></div>
        <div><dt>IVA (${esc(o.vat)} %)</dt><dd>${C.money(t.tax)}</dd></div>
        <div class="total"><dt>Total</dt><dd>${C.money(t.total)}</dd></div>
        <div><dt>Cobrado</dt><dd>${C.money(t.paid)}</dd></div>
        <div><dt>Pendiente</dt><dd>${C.money(t.pending)}</dd></div>
      </dl>
      <div class="internal"><strong>Solo para la tienda</strong>
      <dl><div><dt>Coste de piezas</dt><dd>${C.money(t.cost)}</dd></div>
      <div><dt>Margen tras piezas</dt><dd class="${t.margin < 0 ? 'late' : ''}">${C.money(t.margin)}</dd></div>
      <div><dt>Porcentaje</dt><dd>${t.marginPercent.toLocaleString('es-ES', { maximumFractionDigits: 1 })} %</dd></div></dl>
      <small>Se calcula sobre la base sin IVA. No descuenta el coste del tiempo de trabajo ni otros gastos.</small></div>`;
    } else body = '<p class="muted">Revisa las cantidades, los importes, el IVA y el descuento para calcular el total.</p>';
    // Negative discount formatting: correct -0.
    body = body.replace(/-0,00/g, '0,00');
    $('#summary').innerHTML = `<h2>Resumen</h2>${body}${button('Guardar orden', 'save', 'primary full-btn')}<p class="muted tiny">Los costes y el margen nunca se incluyen en el documento del cliente.</p>`;
    o.items.forEach((it, i) => {
      const el = $('#item-total-' + i);
      if (el) {
        const ok = C.number(it.quantity) > 0 && Number.isFinite(C.number(it.price));
        el.textContent = ok ? 'Importe sin IVA: ' + C.money(C.line(it).sale) : 'Importe sin IVA: -';
      }
    });
  }
  function identifierFeedback() {
    const el = $('#identifier-feedback');
    if (!el || !draft) return;
    const v = draft.identifier.trim();
    el.className = 'full feedback';
    if (!v) { el.textContent = 'El identificador es opcional si no puedes acceder a él.'; return; }
    if (draft.idType === 'imei') {
      if (C.validIMEI(v)) { el.textContent = 'El formato y el dígito de control del IMEI son correctos. Esto no comprueba si el dispositivo está bloqueado.'; el.classList.add('ok'); }
      else { el.textContent = 'IMEI no válido. Introduce 15 dígitos con un dígito de control correcto.'; el.classList.add('late'); }
    } else el.textContent = '';
    const duplicates = db.orders.filter(o => o.id !== draft.id && !o.sample && o.identifier.replace(/[\s-]/g, '') === v.replace(/[\s-]/g, '') && !['entregado', 'cancelado'].includes(o.status));
    if (duplicates.length) el.textContent += ' Este dispositivo ya figura en: ' + duplicates.map(C.orderCode).join(', ') + '.';
  }

  function renderSignature() {
    const box = $('#signature-box');
    box.innerHTML = draft.signature
      ? `<img class="signature-image" src="${esc(draft.signature)}" alt="Firma del cliente"><div class="actions">${button('Borrar firma', 'clear-signature', 'small')}</div>`
      : `<canvas id="signature" width="800" height="240" aria-label="Recuadro para la firma del cliente"></canvas><div class="actions">${button('Borrar firma', 'clear-signature', 'small')}</div>`;
    const canvas = $('#signature');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#111';
    let drawing = false, drew = false;
    const point = e => {
      const r = canvas.getBoundingClientRect();
      return [(e.clientX - r.left) * canvas.width / r.width, (e.clientY - r.top) * canvas.height / r.height];
    };
    canvas.addEventListener('pointerdown', e => {
      e.preventDefault(); drawing = true; canvas.setPointerCapture(e.pointerId);
      const [x, y] = point(e); ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + .1, y); ctx.stroke(); drew = true;
    });
    canvas.addEventListener('pointermove', e => {
      if (!drawing) return;
      e.preventDefault();
      const [x, y] = point(e); ctx.lineTo(x, y); ctx.stroke();
    });
    const end = () => {
      if (!drawing) return;
      drawing = false;
      if (drew) {
        draft.signature = canvas.toDataURL('image/png');
        originalSignature = signatureContent(draft);
        markDirty();
      }
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
  }

  async function saveDraft(showDoc = false) {
    if (busy) return false;
    collectForm();
    const o = clone(draft);
    const errors = C.validateOrder(o, false);
    const err = $('#errors');
    if (errors.length) {
      err.hidden = false;
      err.innerHTML = '<strong>Revisa la orden:</strong><ul>' + errors.map(e => `<li>${esc(e)}</li>`).join('') + '</ul>';
      err.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return false;
    }
    const now = new Date().toISOString();
    let signatureRemoved = false;
    if (o.signature && signatureContent(o) !== originalSignature) { o.signature = ''; signatureRemoved = true; }
    try {
      await commit(next => {
        const idx = next.orders.findIndex(x => x.id === o.id);
        if (idx >= 0) {
          if (next.orders[idx].status !== o.status) o.history.push({ status: o.status, at: now });
          o.number = next.orders[idx].number;
          o.updatedAt = now;
          next.orders[idx] = o;
        } else {
          o.number = next.nextNumber++;
          o.updatedAt = now;
          if (o.status !== 'presupuesto') o.history.push({ status: o.status, at: now });
          next.orders.push(o);
        }
      });
    } catch (e) { toast(e.message || 'No se ha podido guardar.', true); return false; }
    dirty = false;
    beginEdit(db.orders.find(x => x.id === o.id));
    if (showDoc) { view = 'doc'; render(); window.scrollTo(0, 0); }
    toast(signatureRemoved ? 'Orden guardada. Se ha borrado la firma porque cambió el contenido del presupuesto.' : 'Orden guardada.');
    return true;
  }

  function collectForm() {
    if (view === 'edit' && draft) {
      app.querySelectorAll('[data-scope]').forEach(el => applyInput(el));
      for (const it of draft.items) if (it.type === 'fixed') it.quantity = '1';
    }
  }
  function applyInput(el) {
    const s = el.dataset.scope, k = el.dataset.key, v = el.value;
    if (s === 'order') draft[k] = v;
    else if (s === 'condition') draft.conditions[k] = v;
    else if (s === 'item') draft.items[Number(el.dataset.index)][k] = v;
    else if (s === 'payment') draft.payments[Number(el.dataset.index)][k] = v;
    else if (s === 'shop') draft[k] = v;
  }

  function qrSVG(text) {
    const qr = qrcode(0, 'M');
    qr.addData(text); qr.make();
    const n = qr.getModuleCount(), margin = 4, size = n + margin * 2;
    let path = '';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++)
      if (qr.isDark(r, c)) path += `M${c + margin} ${r + margin}h1v1h-1z`;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" role="img" aria-label="Código QR ${esc(text)}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
  }
  function documentHTML(o) {
    const s = db.shop, t = C.calculate(o);
    const created = C.localDate(o.createdAt);
    const delivered = [...o.history].reverse().find(h => h.status === 'entregado');
    const warranty = Number(o.warrantyDays);
    return `<article class="document">
      ${o.sample ? '<div class="doc-sample">EJEMPLO FICTICIO - SIN VALIDEZ</div>' : ''}
      ${o.status === 'cancelado' ? '<div class="doc-sample">ORDEN CANCELADA</div>' : ''}
      <div class="doc-head">
        <div>${s.logo ? `<img class="doc-logo" src="${esc(s.logo)}" alt="Logotipo de la tienda">` : ''}
          <h2>${esc(s.name || 'Taller de reparación')}</h2>
          ${s.nif ? `<p>NIF/CIF: ${esc(s.nif)}</p>` : ''}
          ${s.address ? `<p>${esc(s.address)}</p>` : ''}
          ${s.phone || s.email ? `<p>${esc([s.phone, s.email].filter(Boolean).join(' · '))}</p>` : ''}
        </div>
        <div class="doc-ref"><p class="doc-title">${o.status === 'presupuesto' ? 'Presupuesto' : 'Orden de reparación'}</p>
          <strong>${esc(C.orderCode(o))}</strong><div class="qr">${qrSVG(C.orderCode(o))}</div></div>
      </div>
      <div class="doc-grid">
        <div><h3>Cliente</h3><p><strong>${esc(o.customer)}</strong></p>${o.phone ? `<p>${esc(o.phone)}</p>` : ''}${o.email ? `<p>${esc(o.email)}</p>` : ''}</div>
        <div><h3>Datos de la orden</h3><p>Fecha: ${esc(C.formatDate(created))}</p><p>Estado: ${esc(C.STATUSES[o.status])}</p>
        ${o.status === 'presupuesto' ? `<p>Válido hasta: ${esc(C.formatDate(C.addDays(created, o.validityDays)))}</p>` : ''}
        ${o.dueDate ? `<p>Entrega prevista: ${esc(C.formatDate(o.dueDate))}</p>` : ''}</div>
      </div>
      <h3>Dispositivo</h3>
      <p><strong>${esc(o.brand)} ${esc(o.model)}</strong>${o.identifier ? ` · ${o.idType === 'imei' ? 'IMEI' : 'N.º de serie'}: ${esc(o.identifier)}` : ''}</p>
      <p class="pre"><strong>Avería:</strong> ${esc(o.fault)}</p>
      <p><strong>Accesorios:</strong> ${esc(o.accessories || 'Ninguno registrado')}</p>
      <div class="doc-conditions">${Object.entries(C.CONDITIONS).map(([k, label]) => `<span><strong>${esc(label)}:</strong> ${esc(C.CONDITION_VALUES[o.conditions[k]])}</span>`).join('')}</div>
      ${o.notes ? `<p class="pre"><strong>Observaciones:</strong> ${esc(o.notes)}</p>` : ''}
      <table class="doc-table"><thead><tr><th>Concepto</th><th class="num">Cantidad</th><th class="num">Precio sin IVA</th><th class="num">Importe</th></tr></thead>
      <tbody>${o.items.map(i => `<tr><td>${esc(i.description)}</td><td class="num">${esc(String(i.quantity).replace('.', ','))}${i.type === 'hourly' ? ' h' : ''}</td><td class="num">${C.money(C.cents(i.price))}</td><td class="num">${C.money(C.line(i).sale)}</td></tr>`).join('')}</tbody></table>
      <dl class="doc-totals">
        <div><dt>Subtotal</dt><dd>${C.money(t.gross)}</dd></div>
        ${t.discount ? `<div><dt>Descuento</dt><dd>-${C.money(t.discount)}</dd></div>` : ''}
        <div><dt>Base imponible</dt><dd>${C.money(t.base)}</dd></div>
        <div><dt>IVA (${esc(o.vat)} %)</dt><dd>${C.money(t.tax)}</dd></div>
        <div class="total"><dt>Total</dt><dd>${C.money(t.total)}</dd></div>
        <div><dt>Cobrado</dt><dd>${C.money(t.paid)}</dd></div>
        <div><dt>Pendiente</dt><dd>${C.money(t.pending)}</dd></div>
      </dl>
      ${warranty > 0 ? `<p><strong>Garantía adicional de la tienda:</strong> ${warranty} días desde la entrega${o.status === 'entregado' && delivered ? ', hasta el ' + esc(C.formatDate(C.addDays(C.localDate(delivered.at), warranty))) : ''}. Se aplica sin perjuicio de los derechos legales del consumidor.</p>` : ''}
      ${o.terms ? `<h3>Condiciones</h3><p class="pre">${esc(o.terms)}</p>` : ''}
      <div class="doc-signatures"><div>${o.signature ? `<img src="${esc(o.signature)}" alt="Firma del cliente">` : '<div class="sign-space"></div>'}Firma de aceptación del cliente</div><div><div class="sign-space"></div>Firma de entrega del dispositivo</div></div>
      <p class="doc-footer">Este documento no es una factura.</p>
    </article>`;
  }
  function message(o) {
    const t = C.calculate(o), shop = db.shop.name ? ' de ' + db.shop.name : '';
    let opening = `Hola, ${o.customer}. Te escribimos${shop} sobre tu ${o.brand} ${o.model} (${C.orderCode(o)}).`;
    if (o.status === 'listo') opening += '\nTu dispositivo está listo para recoger.';
    else if (o.status === 'presupuesto') opening += '\nEste es el presupuesto de la reparación.';
    const lines = o.items.map(i => `- ${i.description}: ${C.money(C.line(i).sale)}`).join('\n');
    return (o.sample ? 'EJEMPLO FICTICIO\n' : '') + opening + `\n\n${lines}\n` +
      (t.discount ? `\nDescuento: ${C.money(t.discount)}` : '') +
      `\nBase imponible: ${C.money(t.base)}\nIVA (${o.vat} %): ${C.money(t.tax)}\nTotal: ${C.money(t.total)}\nPendiente de pago: ${C.money(t.pending)}` +
      (db.shop.address && o.status === 'listo' ? `\n\nDirección: ${db.shop.address}` : '');
  }
  function currentDoc() { return db.orders.find(o => o.id === draft.id); }
  function renderDoc() {
    const o = currentDoc();
    const phone = C.whatsappPhone(o.phone);
    const text = message(o);
    app.innerHTML = `<div class="page-head doc-controls"><div><p class="eyebrow">${esc(C.orderCode(o))}</p><h1>Documento para el cliente</h1></div>
      <div class="actions">${button('← Editar orden', 'edit-doc')}${button('Imprimir / guardar PDF', 'print', 'primary')}</div></div>
      <div class="doc-preview">${documentHTML(o)}</div>
      <section class="card doc-preview"><h2>Compartir resumen</h2>
      <div class="field"><label for="share-text">Mensaje</label><textarea id="share-text" rows="12">${esc(text)}</textarea></div>
      <div class="actions spaced">${o.sample ? '<p class="muted">WhatsApp está desactivado para la orden de ejemplo.</p>' : `<a id="whatsapp" class="btn primary" target="_blank" rel="noopener noreferrer" href="${esc('https://wa.me/' + phone + '?text=' + encodeURIComponent(text))}">Abrir WhatsApp</a>`}
      ${button('Copiar mensaje', 'copy')}${button('Descargar documento HTML', 'download-doc')}</div>
      <p class="muted tiny spaced">WhatsApp solo recibe el mensaje si abres esa aplicación y decides enviarlo. El código QR contiene únicamente el número de orden.</p>
      </section>`;
  }

  function renderShop() {
    if (!draft) draft = clone(db.shop);
    const s = draft;
    app.innerHTML = `<div class="page-head"><div><p class="eyebrow">Configuración</p><h1>Mi tienda</h1><p class="muted" id="save-state">Los valores predeterminados se aplican a las órdenes nuevas.</p></div>${button('Guardar datos', 'save-shop', 'primary')}</div>
      <div id="errors" class="errors" role="alert" hidden></div>
      <section class="card"><h2>Datos de la tienda</h2><div class="grid">
      ${field('Nombre de la tienda', 'name', s.name, { scope: 'shop' })}
      ${field('NIF/CIF', 'nif', s.nif, { scope: 'shop' })}
      ${field('Dirección', 'address', s.address, { scope: 'shop', full: true })}
      ${field('Teléfono', 'phone', s.phone, { scope: 'shop', type: 'tel' })}
      ${field('Correo electrónico', 'email', s.email, { scope: 'shop', type: 'email' })}
      <div class="field full"><label for="logo-file">Logotipo</label><input type="file" id="logo-file" accept="image/png,image/jpeg,image/webp"><small>PNG, JPG o WebP. Se guarda solo en este navegador.</small>
      ${s.logo ? `<img class="logo-preview" src="${esc(s.logo)}" alt="Logotipo actual">${button('Quitar logotipo', 'remove-logo', 'small')}` : ''}</div>
      </div></section>
      <section class="card"><h2>Valores predeterminados</h2><div class="grid">
      ${field('Mano de obra (€ / hora sin IVA)', 'labourRate', s.labourRate, { scope: 'shop', type: 'number' })}
      ${field('IVA (%)', 'vat', s.vat, { scope: 'shop', type: 'number' })}
      ${field('Garantía adicional (días)', 'warrantyDays', s.warrantyDays, { scope: 'shop', type: 'number' })}
      ${field('Validez del presupuesto (días)', 'validityDays', s.validityDays, { scope: 'shop', type: 'number' })}
      ${field('Condiciones', 'terms', s.terms, { scope: 'shop', type: 'textarea', full: true })}
      </div></section>
      <div class="actions bottom">${button('Guardar datos', 'save-shop', 'primary')}</div>`;
  }

  function renderData() {
    app.innerHTML = `<div class="page-head"><div><p class="eyebrow">Privacidad y copias</p><h1>Copias y datos</h1><p class="muted">No hay sincronización entre dispositivos. Descarga una copia con frecuencia.</p></div></div>
      <section class="card"><h2>Copia de seguridad completa</h2><p>El archivo JSON incluye la configuración de la tienda, todas las órdenes, los cobros y las firmas. Guárdalo en un lugar seguro porque contiene datos personales.</p>
      <div class="actions spaced">${button('Descargar copia JSON', 'export-json', 'primary')}${button('Restaurar copia JSON', 'import')}</div>
      <p class="muted tiny spaced">Restaurar una copia sustituye los datos actuales. Antes de hacerlo se descarga una copia de seguridad de lo que tienes ahora.</p></section>
      <section class="card"><h2>Exportar para contabilidad</h2><p>Archivo CSV compatible con Excel, separado por punto y coma. No incluye las órdenes de ejemplo.</p><div class="actions spaced">${button('Descargar CSV', 'export-csv')}</div></section>
      <section class="card"><h2>Uso sin conexión</h2><p>Después de abrir la aplicación una vez con conexión, puedes volver a usarla sin internet. Puedes instalarla desde el menú de tu navegador con la opción de instalar aplicación o añadir a la pantalla de inicio.</p>
      <div class="actions spaced">${installPrompt ? button('Instalar aplicación', 'install', 'primary') : ''}${button('Proteger almacenamiento', 'persist')}</div></section>
      <section class="card"><h2>Eliminar datos</h2><p>Borrar los datos del navegador también elimina las órdenes guardadas aquí. Las órdenes de ejemplo nunca modifican la numeración de las órdenes reales.</p>
      <div class="actions spaced">${db.orders.some(o => o.sample) ? button('Eliminar ejemplo', 'delete-sample') : button('Cargar ejemplo ficticio', 'sample')}${button('Borrar todos los datos', 'reset', 'danger')}</div></section>`;
  }

  function download(name, content, type) {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  function exportJSON() {
    download('presupuesto-reparacion-' + C.today() + '.json', JSON.stringify(db, null, 2), 'application/json');
  }
  async function loadSample() {
    const existing = db.orders.find(o => o.sample);
    if (existing) { beginEdit(existing); return; }
    const o = C.newOrder(db);
    Object.assign(o, { sample: true, customer: 'Cliente de ejemplo', brand: 'Marca de ejemplo', model: 'Modelo de ejemplo',
      fault: 'Avería de ejemplo: pantalla dañada', accessories: 'Funda', idType: 'serial', identifier: 'EJEMPLO',
      items: [
        { type: 'part', description: 'Pieza de ejemplo (importe ficticio)', quantity: '1', price: '50', cost: '30' },
        { type: 'fixed', description: 'Mano de obra de ejemplo (importe ficticio)', quantity: '1', price: '20', cost: '0' }
      ] });
    await commit(next => next.orders.push(o));
    beginEdit(o); toast('Ejemplo ficticio cargado.');
  }
  async function removeOrder(id) {
    await commit(next => { next.orders = next.orders.filter(o => o.id !== id); });
    dirty = false; draft = null; view = 'list'; render(); toast('Orden eliminada.');
  }

  async function action(el) {
    const a = el.dataset.action;
    if (busy) return;
    if (a === 'nav') return go(el.dataset.view);
    if (a === 'back') return go('list');
    if (a === 'shop') return go('shop');
    if (a === 'new') { if (canLeave()) beginEdit(C.newOrder(db)); return; }
    if (a === 'open') {
      const o = db.orders.find(x => x.id === el.dataset.id);
      if (o) beginEdit(o); return;
    }
    if (a === 'sample') return loadSample();
    if (a === 'delete-sample') {
      const o = db.orders.find(x => x.sample);
      if (o && confirm('¿Eliminar la orden de ejemplo?')) await removeOrder(o.id);
      return;
    }
    if (a === 'save') return saveDraft(false);
    if (a === 'save-doc') return saveDraft(true);
    if (a === 'add-item') {
      collectForm();
      if (draft.items.length >= 100) return toast('Máximo de 100 conceptos.', true);
      draft.items.push(C.newItem(el.dataset.type, db.shop));
      markDirty(); renderItems(); updateSummary(); return;
    }
    if (a === 'remove-item') {
      collectForm(); draft.items.splice(Number(el.dataset.index), 1);
      markDirty(); renderItems(); updateSummary(); return;
    }
    if (a === 'add-payment') {
      collectForm();
      const t = C.checkNumbers(draft) ? C.calculate(draft) : null;
      draft.payments.push({ date: C.today(), amount: t && t.pending > 0 ? (t.pending / 100).toFixed(2) : '', method: 'efectivo' });
      markDirty(); renderPayments(); updateSummary(); return;
    }
    if (a === 'remove-payment') {
      collectForm(); draft.payments.splice(Number(el.dataset.index), 1);
      markDirty(); renderPayments(); updateSummary(); return;
    }
    if (a === 'clear-signature') { draft.signature = ''; markDirty(); renderSignature(); return; }
    if (a === 'delete') {
      if (confirm('¿Eliminar definitivamente esta orden? No se podrá recuperar salvo desde una copia de seguridad.')) await removeOrder(draft.id);
      return;
    }
    if (a === 'duplicate') {
      if (!canLeave()) return;
      const src = db.orders.find(o => o.id === draft.id);
      const o = clone(src), fresh = C.newOrder(db);
      Object.assign(o, { id: fresh.id, number: null, sample: false, createdAt: fresh.createdAt, updatedAt: fresh.updatedAt,
        status: 'presupuesto', payments: [], history: fresh.history, signature: '', dueDate: '' });
      beginEdit(o); markDirty(); return;
    }
    if (a === 'edit-doc') return beginEdit(currentDoc());
    if (a === 'print') {
      $('#print-area').innerHTML = documentHTML(currentDoc());
      await Promise.all([...$('#print-area').querySelectorAll('img')].map(img => img.decode ? img.decode().catch(() => {}) : Promise.resolve()));
      window.print(); return;
    }
    if (a === 'copy') {
      const text = $('#share-text').value;
      try { await navigator.clipboard.writeText(text); toast('Mensaje copiado.'); }
      catch (_) {
        $('#share-text').focus(); $('#share-text').select();
        toast(document.execCommand('copy') ? 'Mensaje copiado.' : 'Selecciona y copia el mensaje manualmente.');
      }
      return;
    }
    if (a === 'download-doc') {
      const o = currentDoc();
      const css = await documentCSS();
      const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(C.orderCode(o))}</title><style>${css}</style></head><body>${documentHTML(o)}</body></html>`;
      download(C.orderCode(o) + '.html', html, 'text/html;charset=utf-8'); return;
    }
    if (a === 'save-shop') {
      const errors = C.validateShop(draft);
      if (errors.length) {
        $('#errors').hidden = false;
        $('#errors').innerHTML = '<ul>' + errors.map(e => `<li>${esc(e)}</li>`).join('') + '</ul>'; return;
      }
      const s = clone(draft);
      await commit(next => { next.shop = s; });
      dirty = false; draft = clone(db.shop); render(); toast('Datos de la tienda guardados.'); return;
    }
    if (a === 'remove-logo') { draft.logo = ''; markDirty(); renderShop(); return; }
    if (a === 'export-json') return exportJSON();
    if (a === 'export-csv') return download('ordenes-reparacion-' + C.today() + '.csv', C.toCSV(db.orders), 'text/csv;charset=utf-8');
    if (a === 'import') { $('#import-file').value = ''; $('#import-file').click(); return; }
    if (a === 'install' && installPrompt) {
      await installPrompt.prompt(); await installPrompt.userChoice; installPrompt = null; renderData(); return;
    }
    if (a === 'persist') {
      if (navigator.storage && navigator.storage.persist) {
        const ok = await navigator.storage.persist();
        toast(ok ? 'El navegador protegerá estos datos frente al borrado automático.' : 'El navegador no ha concedido protección adicional. Descarga copias de seguridad.', !ok);
      } else toast('Este navegador no permite solicitar protección. Descarga copias de seguridad.', true);
      return;
    }
    if (a === 'reset') {
      if (!confirm('¿Borrar todas las órdenes y la configuración de este navegador?')) return;
      if (!confirm('Esta acción no se puede deshacer. ¿Seguro que quieres borrar todos los datos?')) return;
      exportJSON();
      await commit(next => { Object.assign(next, C.emptyDB()); });
      dirty = false; draft = null; render(); toast('Datos borrados. Se ha descargado una copia anterior.');
    }
  }

  function documentCSS() {
    return Promise.resolve(`
      *{box-sizing:border-box}body{margin:0;background:#fff;color:#17211f;font:14px/1.45 Arial,sans-serif}
      .document{max-width:800px;margin:auto;padding:32px;background:white;color:#17211f;overflow-wrap:anywhere}
      .document h2{margin:0 0 8px;font-size:24px}.document h3{font-size:13px;text-transform:uppercase;letter-spacing:.04em;margin:18px 0 6px}
      .document p{margin:3px 0}.doc-head{display:flex;justify-content:space-between;gap:20px;border-bottom:2px solid #123c3a;padding-bottom:18px}
      .doc-logo{display:block;max-width:150px;max-height:75px;object-fit:contain;margin-bottom:10px}.doc-ref{text-align:right;min-width:110px}
      .doc-title{font-size:20px;font-weight:bold}.qr{width:88px;height:88px;margin:6px 0 0 auto}.qr svg{width:100%;height:100%;display:block}
      .doc-grid{display:grid;grid-template-columns:1fr 1fr;gap:20px}.doc-conditions{display:grid;grid-template-columns:1fr 1fr;gap:4px 16px;margin:12px 0;padding:10px;background:#f4f6f5}
      .pre{white-space:pre-wrap}.doc-table{width:100%;border-collapse:collapse;margin-top:20px}.doc-table th,.doc-table td{padding:8px 5px;text-align:left;border-bottom:1px solid #ddd;vertical-align:top}
      .doc-table th{background:#f1f3f2;font-size:12px}.doc-table .num{text-align:right}.doc-totals{width:300px;max-width:100%;margin:14px 0 14px auto}
      .doc-totals div{display:flex;justify-content:space-between;gap:12px;padding:3px 0}.doc-totals dd{margin:0;text-align:right}
      .document .total{border-top:1px solid #333;border-bottom:1px solid #333;font-weight:bold;font-size:17px;margin:5px 0;padding:6px 0!important}
      .doc-signatures{display:grid;grid-template-columns:1fr 1fr;gap:35px;margin-top:30px;break-inside:avoid;text-align:center;font-size:12px}
      .doc-signatures img{display:block;width:100%;height:75px;object-fit:contain;border-bottom:1px solid #555;margin-bottom:6px}
      .sign-space{height:75px;border-bottom:1px solid #555;margin-bottom:6px}.doc-footer{text-align:center;color:#555!important;margin-top:22px!important;font-size:11px}
      .doc-sample{text-align:center;border:2px solid #a22;color:#a22;padding:6px;font-weight:bold;margin-bottom:15px}
      @media(max-width:500px){.document{padding:18px}.doc-head{flex-wrap:wrap}.doc-grid,.doc-conditions{grid-template-columns:1fr}.doc-table{font-size:12px}}
      @media print{.document{padding:0;max-width:none;font-size:11px}.doc-table tr,.doc-totals,.doc-head{break-inside:avoid}.document h3{break-after:avoid}}
    `);
  }

  document.addEventListener('input', e => {
    const el = e.target;
    if (el.id === 'search') { query = el.value; renderResults(); return; }
    if (el.id === 'filter') { filter = el.value; renderResults(); return; }
    if (el.id === 'share-text') {
      const link = $('#whatsapp');
      if (link) link.href = 'https://wa.me/' + C.whatsappPhone(currentDoc().phone) + '?text=' + encodeURIComponent(el.value);
      return;
    }
    if (el.dataset.scope && draft) {
      applyInput(el); markDirty();
      if (view === 'edit') {
        if (el.dataset.scope === 'item' && el.dataset.key === 'type' && el.value === 'fixed') draft.items[Number(el.dataset.index)].quantity = '1';
        updateSummary();
        const err = $('#errors');
        if (err && !err.hidden) {
          const remaining = C.validateOrder(draft, false);
          if (!remaining.length) err.hidden = true;
          else err.innerHTML = '<strong>Revisa la orden:</strong><ul>' + remaining.map(e => `<li>${esc(e)}</li>`).join('') + '</ul>';
        }
        if (['identifier', 'idType'].includes(el.dataset.key)) {
          $('#identifier-label').textContent = draft.idType === 'imei' ? 'IMEI' : 'Número de serie';
          identifierFeedback();
        }
      }
    }
  });
  document.addEventListener('change', async e => {
    const el = e.target;
    try {
      if (el.dataset.scope === 'item' && el.dataset.key === 'type') {
        collectForm(); renderItems(); updateSummary();
      }
      if (el.id === 'order-customer' && view === 'edit') {
        const matches = db.orders.filter(o => !o.sample && o.id !== draft.id && o.customer === el.value);
        if (matches.length && !draft.phone && !draft.email) {
          const prev = matches[matches.length - 1];
          draft.phone = prev.phone; draft.email = prev.email;
          $('#order-phone').value = prev.phone; $('#order-email').value = prev.email; markDirty();
        }
      }
      if (el.id === 'logo-file' && el.files[0]) {
        const file = el.files[0];
        if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error('Usa un logotipo PNG, JPG o WebP.');
        if (file.size > 5 * 1024 * 1024) throw new Error('El logotipo no puede superar 5 MB.');
        const url = URL.createObjectURL(file);
        try {
          const img = new Image();
          await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = () => reject(new Error('No se ha podido leer la imagen.')); img.src = url; });
          const ratio = Math.min(1, 500 / img.naturalWidth, 250 / img.naturalHeight);
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(img.naturalWidth * ratio));
          canvas.height = Math.max(1, Math.round(img.naturalHeight * ratio));
          canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
          if (view !== 'shop' || !draft) return;
          draft.logo = canvas.toDataURL('image/png'); markDirty(); renderShop();
        } finally { URL.revokeObjectURL(url); }
      }
      if (el.id === 'import-file' && el.files[0]) {
        const file = el.files[0];
        if (file.size > 50 * 1024 * 1024) throw new Error('El archivo es demasiado grande (máximo 50 MB).');
        let imported;
        try { imported = C.parseDB(JSON.parse(await file.text())); }
        catch (err) { throw new Error(err instanceof SyntaxError ? 'El archivo no contiene JSON válido.' : err.message); }
        if (!confirm(`Se restaurarán ${imported.orders.length} órdenes y los datos de la tienda. Esto sustituirá los datos actuales. ¿Continuar?`)) return;
        exportJSON();
        await commit(next => { Object.assign(next, imported); });
        dirty = false; draft = null; render(); toast('Copia restaurada.');
      }
    } catch (err) { toast(err.message || 'No se ha podido completar la acción.', true); }
  });
  document.addEventListener('click', async e => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    try { await action(el); }
    catch (err) { toast(err.message || 'No se ha podido completar la acción.', true); }
  });
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      if (view === 'edit' || view === 'shop') {
        e.preventDefault();
        action({ dataset: { action: view === 'edit' ? 'save' : 'save-shop' } }).catch(err => toast(err.message, true));
      }
    }
  });
  window.addEventListener('beforeunload', e => {
    if (dirty) { e.preventDefault(); e.returnValue = ''; }
  });
  window.addEventListener('beforeprint', () => {
    if (view === 'doc' && currentDoc()) $('#print-area').innerHTML = documentHTML(currentDoc());
    else $('#print-area').innerHTML = '';
  });
  function connection() {
    $('#connection').textContent = navigator.onLine ? 'Datos locales' : 'Sin conexión';
  }
  window.addEventListener('online', connection);
  window.addEventListener('offline', connection);
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault(); installPrompt = e;
    if (view === 'data') renderData();
  });
  async function refreshOtherTab() {
    if (busy || dirty) return;
    try {
      const record = await readStorage();
      if (record && record.revision !== revision) {
        db = C.parseDB(record.data); revision = record.revision;
        if (view === 'list' || view === 'data') render();
        else if (view === 'doc') {
          if (db.orders.some(o => o.id === draft.id)) render(); else { view = 'list'; draft = null; render(); }
        } else if (view === 'edit') {
          const o = db.orders.find(o => o.id === draft.id);
          if (o) beginEdit(o); else { view = 'list'; draft = null; render(); }
        } else if (view === 'shop') { draft = null; render(); }
      }
    } catch (_) {}
  }
  window.addEventListener('focus', refreshOtherTab);

  async function init() {
    connection();
    try {
      try { idb = await openStorage(); }
      catch (_) {
        storageMode = 'local';
        localStorage.getItem('presupuesto-reparacion');
      }
      const record = await readStorage();
      if (record) { db = C.parseDB(record.data); revision = record.revision; }
      // Inject document styles through a stylesheet bundled with the app.
      render();
    } catch (err) {
      app.innerHTML = `<section class="card"><h1>No se pueden abrir los datos</h1><p>${esc(err.message || 'El navegador bloquea el almacenamiento.')}</p><p>Permite el almacenamiento del sitio o prueba con otro navegador. No se ha sobrescrito ningún dato.</p>${button('Descargar datos sin procesar', 'noop', '', 'id="raw-export"')}</section>`;
      $('#raw-export').addEventListener('click', async () => {
        try {
          const raw = await readStorage();
          download('datos-sin-procesar.json', JSON.stringify(raw, null, 2), 'application/json');
        } catch (_) { toast('No se pueden leer los datos.', true); }
      });
      return;
    }
    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
      navigator.serviceWorker.register('./sw.js').catch(() => toast('No se ha podido activar el modo sin conexión.', true));
    }
  }
  init();
})();

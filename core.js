(function (root) {
  'use strict';
  const STATUSES = {
    presupuesto: 'Presupuesto',
    aceptado: 'Aceptado',
    reparacion: 'En reparación',
    listo: 'Listo',
    entregado: 'Entregado',
    cancelado: 'Cancelado'
  };
  const CONDITIONS = {
    pantalla: 'Pantalla', trasera: 'Parte trasera', botones: 'Botones',
    camaras: 'Cámaras', biometrico: 'Face ID / huella', agua: 'Daños por líquido'
  };
  const CONDITION_VALUES = { sin_revisar: 'Sin revisar', bien: 'Bien', dano: 'Con daños', no_funciona: 'No funciona' };
  const METHODS = { efectivo: 'Efectivo', tarjeta: 'Tarjeta', bizum: 'Bizum', transferencia: 'Transferencia', otro: 'Otro' };

  function today() {
    const d = new Date();
    return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
  }
  function addDays(date, days) {
    const [y, m, d] = date.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + Number(days)));
    return dt.toISOString().slice(0, 10);
  }
  function number(v) {
    if (typeof v === 'number') return v;
    if (typeof v !== 'string') return NaN;
    const s = v.trim().replace(',', '.');
    if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(s)) return NaN;
    return Number(s);
  }
  function cents(v) { return Math.round((number(v) + Number.EPSILON) * 100); }
  function money(c) {
    return new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', useGrouping: 'always' }).format((c || 0) / 100);
  }
  function validIMEI(value) {
    const s = String(value ?? '').replace(/[\s-]/g, '');
    if (!/^\d{15}$/.test(s)) return false;
    let sum = 0;
    for (let i = 0; i < 15; i++) {
      let d = Number(s[14 - i]);
      if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
      sum += d;
    }
    return sum % 10 === 0;
  }
  function validDate(s) {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    const d = new Date(s + 'T00:00:00Z');
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }
  function defaultShop() {
    return {
      name: '', nif: '', address: '', phone: '', email: '', logo: '',
      labourRate: '0', vat: '21', warrantyDays: '0', validityDays: '15',
      terms: 'Documento sin valor de factura. La reparación comienza cuando el cliente acepta el presupuesto.'
    };
  }
  function emptyDB() { return { app: 'presupuesto-reparacion', version: 1, nextNumber: 1, shop: defaultShop(), orders: [] }; }
  function uid() {
    if (root.crypto && root.crypto.randomUUID) {
      try { return root.crypto.randomUUID(); } catch (_) {}
    }
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
  }
  function code(n) { return 'REP-' + String(n).padStart(5, '0'); }
  function newItem(type, shop) {
    return {
      type, description: type === 'part' ? '' : 'Mano de obra',
      quantity: '1', price: type === 'hourly' ? String(shop.labourRate || 0) : '0',
      cost: '0'
    };
  }
  function newOrder(db) {
    const now = new Date().toISOString();
    const conditions = {};
    for (const k of Object.keys(CONDITIONS)) conditions[k] = 'sin_revisar';
    return {
      id: uid(), number: null, sample: false, createdAt: now, updatedAt: now,
      status: 'presupuesto', customer: '', phone: '', email: '', brand: '', model: '',
      idType: 'imei', identifier: '', fault: '', notes: '', internal: '', accessories: '',
      conditions, dueDate: '', vat: String(db.shop.vat), discountType: 'percent', discount: '0',
      warrantyDays: String(db.shop.warrantyDays), validityDays: String(db.shop.validityDays),
      terms: db.shop.terms, items: [newItem('part', db.shop)], payments: [],
      history: [{ status: 'presupuesto', at: now }], signature: ''
    };
  }

  function inRange(v, min, max) {
    const n = number(v);
    return Number.isFinite(n) && n >= min && n <= max;
  }
  function line(item) {
    const q = number(item.quantity);
    const p = cents(item.price);
    const c = item.type === 'part' ? cents(item.cost) : 0;
    return { sale: Math.round(q * p), cost: Math.round(q * c) };
  }
  function calculate(o) {
    let gross = 0, cost = 0;
    for (const item of o.items) {
      const l = line(item);
      gross += l.sale; cost += l.cost;
    }
    const discount = o.discountType === 'percent'
      ? Math.round(gross * number(o.discount) / 100)
      : cents(o.discount);
    const base = gross - discount;
    const tax = Math.round(base * number(o.vat) / 100);
    const total = base + tax;
    const paid = (o.payments || []).reduce((s, p) => s + cents(p.amount), 0);
    const margin = base - cost;
    return { gross, cost, discount, base, tax, total, paid, pending: total - paid, margin,
      marginPercent: base > 0 ? margin / base * 100 : 0 };
  }
  function checkNumbers(o) {
    for (const item of o.items || []) {
      if (!inRange(item.quantity, 0.01, 10000) || !inRange(item.price, 0, 1000000) || !inRange(item.cost, 0, 1000000)) return false;
    }
    if (!inRange(o.vat, 0, 100) || !inRange(o.discount, 0, 100000000)) return false;
    return (o.payments || []).every(p => inRange(p.amount, 0.01, 100000000));
  }
  function str(v, max = 5000) { return typeof v === 'string' && v.length <= max; }
  function imageOK(v) {
    return v === '' || (typeof v === 'string' && v.length <= 1500000 &&
      /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(v));
  }
  function isoOK(v) { return typeof v === 'string' && v.length < 40 && !Number.isNaN(Date.parse(v)); }
  function own(obj, k) { return typeof k === 'string' && Object.prototype.hasOwnProperty.call(obj, k); }

  function validateOrder(o, saved = true) {
    const e = [];
    if (!o || typeof o !== 'object' || Array.isArray(o)) return ['La orden no tiene un formato válido.'];
    const fields = ['customer', 'phone', 'email', 'brand', 'model', 'identifier', 'fault', 'notes', 'internal', 'accessories', 'terms', 'dueDate'];
    for (const f of fields) if (!str(o[f])) return ['Campo de texto no válido: ' + f + '.'];
    if (!o.customer.trim()) e.push('Indica el nombre del cliente.');
    if (!o.brand.trim() || !o.model.trim()) e.push('Indica la marca y el modelo del dispositivo.');
    if (!o.fault.trim()) e.push('Describe la avería.');
    if (o.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(o.email)) e.push('El correo electrónico no es válido.');
    if (o.phone && !/^[+\d\s().-]{6,30}$/.test(o.phone)) e.push('El teléfono no es válido.');
    if (o.idType === 'imei') {
      if (o.identifier.trim() && !validIMEI(o.identifier)) e.push('El IMEI no es válido: debe tener 15 dígitos y superar la comprobación de Luhn.');
    } else if (o.idType === 'serial') {
      if (o.identifier.length > 100) e.push('El número de serie es demasiado largo.');
    } else e.push('Tipo de identificador no válido.');
    if (!own(STATUSES, o.status)) e.push('Estado no válido.');
    if (o.dueDate && !validDate(o.dueDate)) e.push('La fecha prevista no es válida.');
    if (!['percent', 'fixed'].includes(o.discountType)) e.push('Tipo de descuento no válido.');
    if (!Number.isInteger(number(o.warrantyDays)) || !inRange(o.warrantyDays, 0, 3650)) e.push('La garantía debe ser un número de días entre 0 y 3650.');
    if (!Number.isInteger(number(o.validityDays)) || !inRange(o.validityDays, 0, 3650)) e.push('La validez debe ser un número de días entre 0 y 3650.');
    if (!inRange(o.vat, 0, 100)) e.push('El IVA debe estar entre 0 y 100 %.');
    if (!Array.isArray(o.items) || !o.items.length || o.items.length > 100) {
      e.push('Añade entre 1 y 100 conceptos.'); return e;
    }
    for (const [i, item] of o.items.entries()) {
      if (!item || typeof item !== 'object') { e.push('Concepto no válido.'); return e; }
      if (!['part', 'hourly', 'fixed'].includes(item.type)) e.push('Tipo de concepto no válido.');
      if (!str(item.description, 300) || !item.description.trim()) e.push('Falta la descripción del concepto ' + (i + 1) + '.');
      if (!inRange(item.quantity, 0.01, 10000)) e.push('La cantidad del concepto ' + (i + 1) + ' debe ser mayor que cero.');
      if (!inRange(item.price, 0, 1000000) || !inRange(item.cost, 0, 1000000)) e.push('Revisa los importes del concepto ' + (i + 1) + '.');
    }
    if (!Array.isArray(o.payments) || o.payments.length > 200) { e.push('Lista de pagos no válida.'); return e; }
    for (const p of o.payments) {
      if (!p || !inRange(p.amount, 0.01, 100000000) || !validDate(p.date) || !own(METHODS, p.method))
        e.push('Revisa los pagos: cada uno necesita fecha, importe mayor que cero y método.');
    }
    if (!o.conditions || typeof o.conditions !== 'object') e.push('Estado del dispositivo no válido.');
    else for (const k of Object.keys(CONDITIONS))
      if (!own(CONDITION_VALUES, o.conditions[k])) e.push('Estado del dispositivo no válido.');
    if (!inRange(o.discount, 0, o.discountType === 'percent' ? 100 : 100000000)) e.push('El descuento no es válido.');
    if (!imageOK(o.signature)) e.push('La firma no es válida.');
    if (!e.length && checkNumbers(o)) {
      const t = calculate(o);
      if (t.discount > t.gross) e.push('El descuento no puede superar el subtotal.');
      if (t.paid > t.total) e.push('Los pagos superan el total de la orden.');
    } else if (!e.length) e.push('Hay importes no válidos.');
    if (saved) {
      if (!str(o.id, 100) || !o.id) e.push('Identificador de orden no válido.');
      if (!o.sample && (!Number.isSafeInteger(o.number) || o.number < 1)) e.push('Número de orden no válido.');
      if (typeof o.sample !== 'boolean') e.push('Marca de ejemplo no válida.');
      if (!isoOK(o.createdAt) || !isoOK(o.updatedAt)) e.push('Fechas de la orden no válidas.');
      if (!Array.isArray(o.history) || !o.history.length || o.history.length > 1000 ||
          !o.history.every(h => h && own(STATUSES, h.status) && isoOK(h.at))) e.push('Historial no válido.');
    }
    return [...new Set(e)];
  }

  function validateShop(s) {
    const e = [];
    if (!s || typeof s !== 'object') return ['Datos de la tienda no válidos.'];
    for (const k of ['name', 'nif', 'address', 'phone', 'email', 'terms'])
      if (!str(s[k])) return ['Datos de la tienda no válidos.'];
    if (!imageOK(s.logo)) e.push('El logotipo no es válido.');
    if (s.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.email)) e.push('El correo de la tienda no es válido.');
    if (!inRange(s.labourRate, 0, 1000000)) e.push('La tarifa de mano de obra no es válida.');
    if (!inRange(s.vat, 0, 100)) e.push('El IVA debe estar entre 0 y 100 %.');
    for (const k of ['warrantyDays', 'validityDays'])
      if (!Number.isInteger(number(s[k])) || !inRange(s[k], 0, 3650)) e.push('Los días deben ser números enteros entre 0 y 3650.');
    return [...new Set(e)];
  }

  // Keep only known fields and normalise numeric values to strings.
  function cleanOrder(o) {
    const base = newOrder(emptyDB());
    const out = {};
    for (const k of Object.keys(base)) out[k] = o[k];
    for (const k of ['vat', 'discount', 'warrantyDays', 'validityDays']) out[k] = String(o[k]);
    out.items = o.items.map(i => ({
      type: i.type, description: i.description, quantity: String(i.quantity),
      price: String(i.price), cost: String(i.cost)
    }));
    out.payments = o.payments.map(p => ({ date: p.date, amount: String(p.amount), method: p.method }));
    out.history = o.history.map(h => ({ status: h.status, at: h.at }));
    out.conditions = Object.fromEntries(Object.keys(CONDITIONS).map(k => [k, o.conditions[k]]));
    return out;
  }
  function parseDB(data) {
    if (!data || data.app !== 'presupuesto-reparacion' || data.version !== 1 || !Array.isArray(data.orders))
      throw new Error('Este archivo no es una copia de seguridad compatible.');
    if (data.orders.length > 10000) throw new Error('La copia contiene demasiadas órdenes.');
    const se = validateShop(data.shop);
    if (se.length) throw new Error(se.join(' '));
    const ids = new Set(), nums = new Set();
    let max = 0;
    for (const o of data.orders) {
      const errors = validateOrder(o, true);
      if (errors.length) throw new Error('Copia no válida. ' + errors.join(' '));
      if (ids.has(o.id)) throw new Error('La copia contiene órdenes duplicadas.');
      ids.add(o.id);
      if (!o.sample) {
        if (nums.has(o.number)) throw new Error('La copia contiene números de orden duplicados.');
        nums.add(o.number); max = Math.max(max, o.number);
      }
    }
    if (!Number.isSafeInteger(data.nextNumber) || data.nextNumber < 1) throw new Error('Numeración no válida.');
    const shop = {};
    for (const k of Object.keys(defaultShop())) {
      shop[k] = ['labourRate', 'vat', 'warrantyDays', 'validityDays'].includes(k) ? String(data.shop[k]) : data.shop[k];
    }
    return { app: 'presupuesto-reparacion', version: 1, nextNumber: Math.max(data.nextNumber, max + 1), shop, orders: data.orders.map(cleanOrder) };
  }
  function orderCode(o) {
    if (o.sample) return 'EJEMPLO';
    return o.number ? code(o.number) : 'Nueva orden';
  }
  function csvCell(v) {
    let s = String(v ?? '');
    if (/^[\s]*[=+\-@]/.test(s) || /^[\t\r\n]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }
  function decimal(c) { return (c / 100).toFixed(2).replace('.', ','); }
  function toCSV(orders) {
    const rows = [['Orden', 'Fecha de creación', 'Cliente', 'Teléfono', 'Marca', 'Modelo', 'IMEI / serie', 'Estado',
      'Subtotal sin IVA', 'Descuento', 'Base imponible', 'IVA %', 'IVA', 'Total', 'Cobrado', 'Pendiente', 'Coste de piezas', 'Margen tras piezas']];
    for (const o of orders) {
      if (o.sample) continue;
      const t = calculate(o);
      rows.push([orderCode(o), localDate(o.createdAt), o.customer, o.phone, o.brand, o.model, o.identifier,
        STATUSES[o.status], decimal(t.gross), decimal(t.discount), decimal(t.base), String(o.vat).replace('.', ','),
        decimal(t.tax), decimal(t.total), decimal(t.paid), decimal(t.pending), decimal(t.cost), decimal(t.margin)]);
    }
    return '\uFEFF' + rows.map(r => r.map(csvCell).join(';')).join('\r\n');
  }
  function localDate(iso) {
    const d = new Date(iso);
    return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
  }
  function formatDate(s) {
    if (!s) return '';
    const [y, m, d] = s.slice(0, 10).split('-');
    return d + '/' + m + '/' + y;
  }
  function whatsappPhone(phone, prefix = '34') {
    let s = String(phone || '').trim();
    if (!s) return '';
    const international = s.startsWith('+') || s.startsWith('00');
    s = s.replace(/\D/g, '');
    if (String(phone).trim().startsWith('00')) s = s.slice(2);
    if (!international && /^[6789]\d{8}$/.test(s)) s = prefix + s;
    return s;
  }

  const api = { STATUSES, CONDITIONS, CONDITION_VALUES, METHODS, today, addDays, number, cents, money,
    validIMEI, validDate, defaultShop, emptyDB, uid, code, newItem, newOrder, line, calculate, checkNumbers,
    validateOrder, validateShop, cleanOrder, parseDB, orderCode, toCSV, localDate, formatDate, whatsappPhone, imageOK };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Core = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

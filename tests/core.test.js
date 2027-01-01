const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../core.js');

function order() {
  const o = C.newOrder(C.emptyDB());
  Object.assign(o, { number: 1, customer: 'Cliente de prueba', brand: 'Marca', model: 'Modelo', fault: 'Avería',
    items: [
      { type: 'part', description: 'Pieza', quantity: '2', price: '50', cost: '20' },
      { type: 'hourly', description: 'Trabajo', quantity: '1.5', price: '20', cost: '0' }
    ] });
  return o;
}
test('comprueba el IMEI con Luhn', () => {
  assert.equal(C.validIMEI('490154203237518'), true);
  assert.equal(C.validIMEI('49-015420-323751-8'), true);
  assert.equal(C.validIMEI('490154203237519'), false);
  assert.equal(C.validIMEI('123'), false);
  assert.equal(C.validIMEI('abcdefghijklmno'), false);
});
test('calcula descuento, IVA, margen y pagos en céntimos', () => {
  const o = order();
  o.discount = '10';
  o.payments = [{ date: '2027-01-01', amount: '20', method: 'efectivo' }];
  const t = C.calculate(o);
  assert.equal(t.gross, 13000);
  assert.equal(t.discount, 1300);
  assert.equal(t.base, 11700);
  assert.equal(t.tax, 2457);
  assert.equal(t.total, 14157);
  assert.equal(t.pending, 12157);
  assert.equal(t.margin, 7700);
  o.discountType = 'fixed'; o.discount = '30';
  assert.equal(C.calculate(o).base, 10000);
  assert.deepEqual(C.validateOrder(o), []);
});
test('rechaza importes, descuentos y pagos no válidos', () => {
  let o = order(); o.discount = '101';
  assert.ok(C.validateOrder(o).length);
  o = order(); o.discountType = 'fixed'; o.discount = '131';
  assert.ok(C.validateOrder(o).length);
  o = order(); o.items[0].price = '-1';
  assert.ok(C.validateOrder(o).length);
  o = order(); o.payments = [{ date: '2027-01-01', amount: '9999', method: 'tarjeta' }];
  assert.ok(C.validateOrder(o).length);
  o = order(); o.items[0].quantity = '0';
  assert.ok(C.validateOrder(o).length);
});
test('valida copias de seguridad y conserva la numeración', () => {
  const db = C.emptyDB(); db.orders.push(order()); db.nextNumber = 1;
  const parsed = C.parseDB(JSON.parse(JSON.stringify(db)));
  assert.equal(parsed.nextNumber, 2);
  const bad = structuredClone(db); bad.orders.push(structuredClone(bad.orders[0]));
  assert.throws(() => C.parseDB(bad));
  const xss = structuredClone(db); xss.shop.logo = 'javascript:alert(1)';
  assert.throws(() => C.parseDB(xss));
  assert.throws(() => C.parseDB({ app: 'otra' }));
});
test('exporta CSV sin ejemplos y neutraliza fórmulas', () => {
  const o = order(); o.customer = '=1+1';
  const s = order(); s.sample = true; s.customer = 'Muestra';
  const csv = C.toCSV([o, s]);
  assert.ok(csv.includes("'=1+1"));
  assert.ok(!csv.includes('Muestra'));
  assert.ok(csv.includes('"130,00"'));
});
test('prepara teléfonos de WhatsApp y fechas', () => {
  assert.equal(C.whatsappPhone('600 000 000'), '34600000000');
  assert.equal(C.whatsappPhone('+33 6 00 00 00 00'), '33600000000');
  assert.equal(C.whatsappPhone('0033600000000'), '33600000000');
  assert.equal(C.addDays('2027-12-31', 1), '2028-01-01');
});
test('redondea importes decimales', () => {
  const o = order();
  o.items = [{ type: 'fixed', description: 'Trabajo', quantity: '1', price: '0.10', cost: '0' },
             { type: 'fixed', description: 'Otro', quantity: '1', price: '0.20', cost: '0' }];
  assert.equal(C.calculate(o).gross, 30);
  assert.equal(C.calculate(o).tax, 6);
});

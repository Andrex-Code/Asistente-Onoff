'use strict';

const { fullTc } = require('./bitrix-tc');
const { forEachCarteraSheet } = require('./cartera-xlsx');

const invoiceColumns = ['PLATAFORMA', 'NO_FACTURA', 'FECHA_EMISION_DE_FACTURA', 'VALOR_A_COBRAR', 'ESTADO_DE_PAGO', 'HOMOLOGACION_ESTADO_DE_PAGO', 'VALOR_CUOTA_EQUIPO', 'VALOR_SERVICIO'];
const installmentColumns = ['PLATAFORMA', 'SOLICITUD', 'CUOTA', 'FECHA_A_PAGAR', 'SALDO', 'ESTADO_CUOTA', 'DIAS_EN_MORA'];
const collectible = new Set(['PENDIENTE', 'PENDIENTE-RETIRO', 'PENDIENTE-PRIMERA CUOTA']);
const excluded = new Set(['PAGA', 'PAGO-RETIRO', 'PAGO-PRIMERA CUOTA', 'ANULADA', 'CARTERA CASTIGADA', 'RECUPERADA-CASTIGADA', 'PENDIENTE-EXCEPCION-NO COBRAR']);

function text(value) {
  return String(value ?? '').trim().normalize('NFD').replace(/\p{M}/gu, '').toUpperCase();
}

function positive(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

function date(value) {
  const iso = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}(?:T|$)/.test(value);
  const serial = typeof value === 'number' && value >= 1 && value <= 2958465;
  const parsed = iso ? new Date(value.slice(0, 10) + 'T00:00:00Z')
    : serial ? new Date(Date.UTC(1899, 11, 30) + Math.floor(value) * 86400000) : null;
  return parsed && !Number.isNaN(parsed.valueOf()) ? parsed.toISOString().slice(0, 10) : null;
}

function key(value) {
  const id = text(value);
  return /^(?=.*\d)[A-Z0-9][A-Z0-9\s./-]{0,39}$/.test(id) && !/^0+$/.test(id) ? id : '';
}

function addRecord(index, tc, id, record) {
  if (!index.has(tc)) index.set(tc, { records: new Map(), unresolved: 0 });
  const bucket = index.get(tc);
  if (!id) {
    if (record !== null) bucket.unresolved++;
    return;
  }
  if (!bucket.records.has(id)) {
    bucket.records.set(id, record);
    return;
  }
  const previous = bucket.records.get(id);
  if (previous === false || JSON.stringify(previous) === JSON.stringify(record)) return;
  if (previous !== null || record !== null) {
    bucket.records.set(id, false);
  }
}

function addInvoice(index, tc, value) {
  const number = key(value('NO_FACTURA'));
  const status = text(value('ESTADO_DE_PAGO'));
  const classification = text(value('HOMOLOGACION_ESTADO_DE_PAGO'));
  if (excluded.has(status) || excluded.has(classification)) {
    addRecord(index, tc, number, null);
    return;
  }
  const amount = positive(value('VALOR_A_COBRAR'));
  const issuedOn = date(value('FECHA_EMISION_DE_FACTURA'));
  if (!collectible.has(status) || !collectible.has(classification) || !amount || !number || !issuedOn) {
    if (amount && (number || issuedOn) && (status.startsWith('PENDIENTE') || classification.startsWith('PENDIENTE'))) {
      addRecord(index, tc, number, false);
    }
    return;
  }
  const concepts = [];
  if (positive(value('VALOR_SERVICIO'))) concepts.push('Software');
  if (positive(value('VALOR_CUOTA_EQUIPO'))) concepts.push('Equipo POS');
  addRecord(index, tc, number, { number, issuedOn, amount, status: classification, concepts });
}

function addInstallment(index, tc, value) {
  const credit = key(value('SOLICITUD'));
  const installment = key(value('CUOTA'));
  const id = credit && installment ? credit + ':' + installment : '';
  const balance = positive(value('SALDO'));
  if (!balance) {
    if (typeof value('SALDO') === 'number') addRecord(index, tc, id, null);
    return;
  }
  const dueOn = date(value('FECHA_A_PAGAR'));
  const status = text(value('ESTADO_CUOTA'));
  const daysLate = positive(value('DIAS_EN_MORA'));
  const closed = /^(?:PAGA|PAGAD[AO]|CANCELAD[AO]|ANULAD[AO])\b/.test(status);
  addRecord(index, tc, id, dueOn && !closed ? { credit, installment, dueOn, balance, daysLate } : false);
}

function collect(index, tc, dateField) {
  const bucket = index.get(tc);
  if (!bucket) return { records: [], unresolved: 0, known: false };
  const values = [...bucket.records.values()];
  const records = values.filter(Boolean).sort((a, b) => a[dateField].localeCompare(b[dateField]));
  return { records, unresolved: bucket.unresolved + values.filter(value => value === false).length, known: true };
}

async function readWorkbook(input) {
  const configs = new Map([
    ['FACTURACION', { columns: invoiceColumns, add: addInvoice, index: new Map() }],
    ['YADINERO POS', { columns: installmentColumns, add: addInstallment, index: new Map() }]
  ]);
  const seen = new Set();
  await forEachCarteraSheet(input, configs, (name, number, row) => {
    const config = configs.get(name);
    if (number === 1) {
      config.headers = new Map(row.map((value, column) => [text(value).replace(/[\s_]+/g, '_'), column]).filter(Boolean));
      // The POS sheet in the original workbook spells this header “PLATFORMA”.
      if (name === 'YADINERO POS' && !config.headers.has('PLATAFORMA') && config.headers.has('PLATFORMA')) {
        config.headers.set('PLATAFORMA', config.headers.get('PLATFORMA'));
      }
      const missing = config.columns.filter(label => !config.headers.has(label));
      if (missing.length) throw Error('Columnas ausentes en ' + name + ': ' + missing.join(', '));
      seen.add(name);
      return;
    }
    if (!config.headers) throw Error('La hoja de cartera no tiene encabezados.');
    const value = label => row[config.headers.get(label)];
    const tc = fullTc(value('PLATAFORMA'));
    if (tc) config.add(config.index, tc, value);
  });
  if (seen.size !== configs.size) throw Error('Faltan las hojas del Excel de cartera.');
  return tc => ({
    invoices: collect(configs.get('FACTURACION').index, tc, 'issuedOn'),
    installments: collect(configs.get('YADINERO POS').index, tc, 'dueOn')
  });
}

module.exports = { readWorkbook };

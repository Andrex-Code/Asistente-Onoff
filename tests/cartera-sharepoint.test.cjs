const assert = require('node:assert/strict');
const test = require('node:test');
const { Readable } = require('node:stream');
const { strToU8, zipSync } = require('fflate');
const { readWorkbook } = require('../lib/cartera-workbook');
const { createCarteraLookup } = require('../lib/cartera-sharepoint');

test('Cartera cuenta documentos únicos y respeta la TC completa', async () => {
  const rows = () => ({ data: [], addRow(row) { this.data.push(row); } });
  const billing = rows();
  billing.addRow(['PLATAFORMA', 'NO_FACTURA', 'FECHA EMISION DE FACTURA', 'VALOR_A_COBRAR', 'ESTADO_DE_PAGO',
    'HOMOLOGACION ESTADO DE PAGO', 'VALOR_CUOTA_EQUIPO', 'VALOR_SERVICIO']);
  const issued = (Date.UTC(2026, 10, 10) - Date.UTC(1899, 11, 30)) / 86400000;
  billing.addRow(['TC5900', 'FE-1', issued, 35, 'PENDIENTE', 'PENDIENTE', 20, 15]);
  billing.addRow(['5900', 'FE-1', issued, 35, 'PENDIENTE', 'PENDIENTE', 20, 15]);
  billing.addRow(['5900', 'FE-2', issued, 35, 'PENDIENTE', 'PENDIENTE-RETIRO', 20, 15]);
  billing.addRow(['5900', 'FE-2', issued, 0, 'PAGA', 'PAGO-RETIRO', 20, 15]);
  billing.addRow(['5900', 'FE-3', issued, 35, 'PENDIENTE', 'PENDIENTE-EXCEPCION-NO COBRAR', 20, 15]);
  billing.addRow(['5900-C', 'FE-4', issued, 35, 'PENDIENTE', 'PENDIENTE-PRIMERA CUOTA', 35, 0]);
  const credit = rows();
  credit.addRow(['PLATFORMA', 'SOLICITUD', 'CUOTA', 'FECHA A PAGAR', 'SALDO', 'ESTADO CUOTA', 'DIAS EN MORA']);
  credit.addRow([5900, 'SOL-1', 1, issued, 50000, 'VENCIDA', 4]);
  credit.addRow(['TC5900', 'SOL-1', 1, issued, 50000, 'VENCIDA', 4]);
  credit.addRow([5900, 'SOL-1', 2, issued, 0, 'PAGADA', 0]);
  credit.addRow(['TC5900-C', 'SOL-2', 1, issued, 50000, 'PENDIENTE', 0]);

  const worksheet = data => '<worksheet><sheetData>' + data.map((row, i) =>
    '<row r="' + (i + 1) + '">' + row.map((value, j) => {
      const ref = String.fromCharCode(65 + j) + (i + 1);
      return typeof value === 'number' ? '<c r="' + ref + '"><v>' + value + '</v></c>'
        : '<c r="' + ref + '" t="inlineStr"><is><t>' + value + '</t></is></c>';
    }).join('') + '</row>'
  ).join('') + '</sheetData></worksheet>';
  const xlsx = zipSync({
    'xl/workbook.xml': strToU8('<workbook xmlns:r="urn:rels"><sheets><sheet name="FACTURACION" r:id="r1"/><sheet name="YADINERO POS" r:id="r2"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="r1" Type="urn:/worksheet" Target="worksheets/one.xml"/><Relationship Id="r2" Type="urn:/worksheet" Target="worksheets/two.xml"/></Relationships>'),
    'xl/worksheets/one.xml': strToU8(worksheet(billing.data)),
    'xl/worksheets/two.xml': strToU8(worksheet(credit.data))
  });
  const index = await readWorkbook(Readable.from([Buffer.from(xlsx)]));
  assert.deepEqual(index('5900').invoices, { records: [
    { number: 'FE-1', issuedOn: '2026-11-10', amount: 35, status: 'PENDIENTE', concepts: ['Software', 'Equipo POS'] }
  ], unresolved: 1, known: true });
  assert.deepEqual(index('5900').installments.records.map(row => [row.credit, row.installment, row.balance]), [['SOL-1', '1', 50000]]);
  assert.deepEqual(index('5900-C').invoices.records.map(row => row.number), ['FE-4']);
  assert.deepEqual(index('5900-C').installments.records.map(row => row.credit), ['SOL-2']);
});

test('consulta la versión original en cada búsqueda y nunca entrega un índice de otra versión', async () => {
  const original = 'https://graph.microsoft.com/v1.0/drives/d/items/i';
  const download = 'https://example.sharepoint.com/download';
  const counters = { check: 0, download: 0 };
  let tag = 'A';
  let offline = false;
  let changesDuringRead = false;
  const lookup = createCarteraLookup({
    getConfig: () => ({ url: original, tenant: 'test-tenant', client: 'test-app', secret: 'test-only' }),
    request: async (url, options) => {
      const address = String(url);
      if (address.startsWith('https://login.microsoftonline.com/')) return Response.json({ access_token: 'test-token' });
      if (address === original + '/content') return new Response(null, { status: 302, headers: { location: download } });
      if (address === download) {
        assert.equal(options.headers, undefined);
        counters.download++;
        return new Response(tag);
      }
      assert.equal(address, original + '?$select=id,cTag,eTag,lastModifiedDateTime,file');
      counters.check++;
      return offline ? new Response(null, { status: 503 }) : Response.json({
        cTag: tag, lastModifiedDateTime: '2026-12-04T11:00:00Z', file: {}
      });
    },
    parse: async stream => {
      const parsed = await new Response(stream).text();
      if (changesDuringRead) tag = 'C';
      return tc => ({ report: parsed + ':' + tc });
    }
  });
  assert.equal((await lookup('5900')).report, 'A:5900');
  assert.equal((await lookup('5900-C')).report, 'A:5900-C');
  assert.deepEqual(counters, { check: 3, download: 1 });
  offline = true;
  assert.deepEqual(await lookup('5900'), { status: 'unavailable' });
  offline = false;
  tag = 'B';
  changesDuringRead = true;
  assert.deepEqual(await lookup('5900'), { status: 'updating' });
  changesDuringRead = false;
  assert.equal((await lookup('5900')).report, 'C:5900');
});

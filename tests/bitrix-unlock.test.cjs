const test = require('node:test');
const assert = require('node:assert/strict');
const { fromDeal, draft, validateProof } = require('../src/bitrix-unlock');
const deal = {tc:'tc 12345-c', id:'42', url:'https://onoff.bitrix24.es/crm/deal/details/42/', client:'Negocio de prueba', company:{status:'available',name:'Titular de prueba',identification:'900.000.001-0'}};
test('uses the exact selected TC (including branch), holder and deal URL', () => {
  const r=fromDeal(deal), d=draft(r,r.name,r.document,'');
  assert.equal(d.title,'TC12345-C - DESBLOQUEO DE MÓDULOS');
  assert.match(d.description,/Cliente: Titular de prueba/);
  assert.doesNotMatch(d.description,/Observación/);
  assert.equal(d.negotiationUrl,deal.url);
});
test('rejects foreign, mismatched and invalid deal navigation', () => {
  assert.throws(()=>fromDeal({...deal,url:'https://evil.example/crm/deal/details/42/'}));
  assert.throws(()=>fromDeal({...deal,id:'420'}));
  assert.throws(()=>fromDeal({...deal,tc:'???'}));
});
test('never invents missing identity and includes optional notes only when given', () => {
  const r=fromDeal({...deal,company:{status:'unavailable'}});
  assert.equal(r.document,'');
  assert.throws(()=>draft(r,r.name,'No disponible',''));
  assert.throws(()=>draft(r,'No disponible','900000001',''));
  assert.match(draft(r,r.name,'900000001','Módulo Clientes').description,/Observación: Módulo Clientes/);
});
test('requires a bounded PDF or image and rejects mismatched content', async () => {
  const f=(x,type)=>new File([x],'fixture',{type});
  await assert.rejects(validateProof(),/Adjunta/);
  await assert.rejects(validateProof(f('AAAA','application/pdf')),/contenido/);
  await assert.rejects(validateProof(f('%PDF-1.7','text/plain')),/Usa un PDF/);
  await assert.rejects(validateProof(f(new Uint8Array(8*1024*1024+1),'application/pdf')),/Usa un PDF/);
  await validateProof(f('%PDF-1.7','application/pdf'));
  await validateProof(f(Uint8Array.from([137,80,78,71,13,10,26,10]),'image/png'));
});

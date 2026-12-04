const { lookupAfacturar } = require('../../lib/afacturar-store');
const { exactTcRecords, normalizeTc, fullTc, unlockTcMatches } = require('../../lib/bitrix-tc');
const { normalizeCompany, loadPlans } = require('../../lib/bitrix-deal-details');
const DEFAULT_TC_FIELD = 'UF_CRM_1642606760058';
const MAX_RESULTS = 10;

module.exports = async function handler(req, res) {
  if (req.method === 'POST' && req.body?.action === 'unlock-task') return require('../../lib/bitrix-unlock-handler')(req,res);
  if (req.method === 'POST' && req.body?.action === 'activate') return require('../../lib/bitrix-activation-handler')(req,res);
  setCors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Método no permitido.' });

  if (req.body?.action === 'cartera') return require('../../lib/cartera-sharepoint').handleCartera(req, res);
  if (!await require('../../lib/bitrix-read-auth')(req,res)) return;
  try {
    const webhookUrl = normalizeWebhookUrl(process.env.BITRIX_WEBHOOK_URL);
    if (!webhookUrl) {
      return res.status(503).json({
        ok: false,
        error: 'La búsqueda de Bitrix todavía no está configurada en el servidor.'
      });
    }

    const tcField = String(process.env.BITRIX_TC_FIELD || DEFAULT_TC_FIELD).trim();
    if (!/^UF_CRM_[A-Z0-9_]+$/i.test(tcField)) {
      throw new Error('BITRIX_TC_FIELD no tiene un formato válido.');
    }

    if(req.body?.action==='lookup-phone'){
      const phone=typeof req.body.phone==='string'?req.body.phone:'';
      if(!/^\d{10,15}$/.test(phone))return res.status(400).json({ok:false,error:'Teléfono inválido.'});
      res.setHeader('Cache-Control','no-store');
      const result=await require('../../lib/bitrix-phone-deals').findPhoneDeals(phone,tcField,(method,params)=>callBitrix(webhookUrl,method,params));
      return res.status(200).json({ok:true,...result});
    }

    const unlock = req.body?.action === 'lookup-unlock-tc';
    const tc = (unlock ? fullTc : parseTc)(req.body?.tc);
    if (!tc) {
      return res.status(400).json({
        ok: false,
        error: 'Ingrese una TC válida, por ejemplo TC5900 o 5900.'
      });
    }

    const rawItems = unlock?await findUnlockDeals(webhookUrl,tcField,tc):await findDeals(webhookUrl, tcField, tc);
    if(unlock&&rawItems.length>MAX_RESULTS) return res.status(200).json({ok:true,tc,refine:true,count:0,deals:[]});
    if (!rawItems.length) {
      return res.status(200).json({ ok: true, tc, count: 0, deals: [] });
    }

    const records = rawItems
      .map(unwrapRecord)
      .filter((item) => item && typeof item === 'object')
      .slice(0, MAX_RESULTS);

    const validRecords = records.filter((item) => String(pick(item, 'ID', 'id') || '').trim());
    if (!validRecords.length) {
      throw new Error('Bitrix encontró la TC, pero no devolvió el identificador de la negociación.');
    }

    const context = await loadContext(webhookUrl, validRecords);
    const portalOrigin = new URL(webhookUrl).origin;
    const normalizedDeals = validRecords.map((item) => normalizeDeal(item, tc, tcField, context, portalOrigin));
    const deals = await Promise.all(normalizedDeals.map(async (deal) => ({
      ...deal,
      afacturar: await lookupAfacturar({ platform: deal.tc }).catch(() => null)
    })));

    return res.status(200).json({
      ok: true,
      tc,
      count: deals.length,
      deals
    });
  } catch (error) {
    const message = cleanBitrixError(error);
    const status = /credencial|autoriz|access denied|invalid/i.test(message) ? 502 : 500;
    return res.status(status).json({ ok: false, error: message });
  }
};

async function findUnlockDeals(webhookUrl, tcField, tc) {
  const pull=async(method,filter)=>{
    const query={[`filter[${filter}${tcField}]`]:tc, 'select[]':['*',tcField], start:0};
    const response=await callBitrix(webhookUrl,method,method==='crm.item.list'?{entityTypeId:2,useOriginalUfNames:'Y',...query}:query);
    return (Array.isArray(response)?response:response?.items||[]).map(unwrapRecord);
  };
  const candidates=async filter=>{
    try{return await pull('crm.deal.list',filter);}catch{return await pull('crm.item.list',filter);}
  };
  const match=rows=>{
    const seen=new Set();
    return rows.filter(row=>{
      const id=String(pick(row,'ID','id')||'');
      const stored=readCustomField(row,tcField);
      if(!/^\d+$/.test(id)||seen.has(id)||!(Array.isArray(stored)?stored:[stored]).some(v=>unlockTcMatches(v,tc)))return false;
      seen.add(id);
      return true;
    });
  };
  if(!/^2\d{4}$/.test(tc)){
    const hits=match(await candidates('='));
    if(hits.length)return hits;
  }
  const rows=await candidates('%');
  // A full Bitrix page may conceal another matching record: avoid a partial result.
  return rows.length>=50 ? Array(MAX_RESULTS+1).fill(null) : match(rows);
}

async function findDeals(webhookUrl, tcField, tc) {
  const exact = await findExactDeals(webhookUrl, tcField, tc);
  if (exact.length) return exact;
  let similar;
  try {
    similar = await callBitrix(webhookUrl, 'crm.deal.list', {
      [`filter[%${tcField}]`]: tc, 'select[]': ['*', tcField], 'order[DATE_MODIFY]': 'DESC', start: 0
    });
  } catch {
    try {
      const result = await callBitrix(webhookUrl, 'crm.item.list', {
        entityTypeId: 2, useOriginalUfNames: 'Y', [`filter[%${tcField}]`]: tc, 'select[]': ['*', tcField], start: 0
      });
      similar = result?.items;
    } catch { if (!exact.length) throw new Error('No fue posible consultar las coincidencias similares. Intente nuevamente.'); }
  }
  const seen = new Set();
  return [...exact, ...(Array.isArray(similar) ? similar : [])].map(unwrapRecord).filter(item => {
    const actual = parseTc(readCustomField(item, tcField));
    const id = String(pick(item, 'ID', 'id') || '');
    if (!id || seen.has(id) || !actual || !actual.includes(tc)) return false;
    seen.add(id); return true;
  }).sort((a, b) => {
    const score = item => { const actual = parseTc(readCustomField(item, tcField)); return actual === tc ? 0 : actual.startsWith(tc) ? 1 : 2; };
    return score(a) - score(b);
  });
}

async function findExactDeals(webhookUrl, tcField, tc) {
  let legacyError = null;

  try {
    const deals = await callBitrix(webhookUrl, 'crm.deal.list', {
      [`filter[=${tcField}]`]: tc,
      'select[]': [
        'ID',
        'TITLE',
        'STAGE_ID',
        'CATEGORY_ID',
        'COMPANY_ID',
        'CONTACT_ID',
        'ASSIGNED_BY_ID',
        'DATE_CREATE',
        'DATE_MODIFY',
        tcField
      ],
      'order[DATE_MODIFY]': 'DESC',
      start: 0
    });

    const exact = exactTcRecords(deals, tcField, tc);
    if (exact.length) return exact;
  } catch (error) {
    legacyError = error;
  }

  try {
    const result = await callBitrix(webhookUrl, 'crm.item.list', {
      entityTypeId: 2,
      useOriginalUfNames: 'Y',
      [`filter[=${tcField}]`]: tc,
      'select[]': [
        'id',
        'title',
        'stageId',
        'categoryId',
        'companyId',
        'contactId',
        'assignedById',
        'dateCreate',
        'dateModify',
        tcField
      ],
      start: 0
    });

    return exactTcRecords(result?.items, tcField, tc);
  } catch (error) {
    throw legacyError || error;
  }
}

async function loadContext(webhookUrl, items) {
  const assignedIds = unique(items.map((item) => pick(item, 'ASSIGNED_BY_ID', 'assignedById')).filter(Boolean));
  const companyIds = unique(items.map((item) => pick(item, 'COMPANY_ID', 'companyId')).filter(id => /^[1-9]\d*$/.test(String(id || ''))));
  const contactIds = unique(items.map((item) => pick(item, 'CONTACT_ID', 'contactId')).filter(Boolean));
  const categories = uniqueNumbers(items.map((item) => pick(item, 'CATEGORY_ID', 'categoryId')));

  const [users, companies, contacts, stages, plans] = await Promise.all([
    fetchUsers(webhookUrl, assignedIds),
    fetchCompanies(webhookUrl, companyIds),
    fetchContacts(webhookUrl, contactIds),
    fetchStages(webhookUrl, categories),
    loadPlans(callBitrix, webhookUrl, items)
  ]);

  return { users, companies, contacts, stages, plans };
}

async function fetchUsers(webhookUrl, ids) {
  const map = new Map();
  await Promise.all(ids.map(async (id) => {
    try {
      const result = await callBitrix(webhookUrl, 'user.get', { ID: id });
      const user = Array.isArray(result) ? result[0] : null;
      if (!user) return;
      const name = [user.NAME, user.LAST_NAME].filter(Boolean).join(' ').trim();
      map.set(String(id), name || `Usuario ${id}`);
    } catch {
      // El ID seguirá visible si el webhook no tiene permiso para leer usuarios.
    }
  }));
  return map;
}

async function fetchCompanies(webhookUrl, ids) {
  const map = new Map();
  const identificationField = String(process.env.BITRIX_IDENTIFICATION_FIELD || 'UF_CRM_1599251398').trim();
  if (!/^UF_CRM_[A-Z0-9_]+$/i.test(identificationField)) throw new Error('BITRIX_IDENTIFICATION_FIELD no tiene un formato válido.');
  await Promise.all(ids.map(async (id) => {
    try {
      const company = await callBitrix(webhookUrl, 'crm.company.get', { id });
      map.set(String(id), normalizeCompany(company, String(id), new URL(webhookUrl).origin, identificationField));
    } catch {
      map.set(String(id), { status: 'unavailable', id: String(id) });
    }
  }));
  return map;
}

async function fetchContacts(webhookUrl, ids) {
  const map = new Map();
  await Promise.all(ids.map(async (id) => {
    try {
      const contact = await callBitrix(webhookUrl, 'crm.contact.get', { id });
      if (!contact) return;
      const name = [contact.NAME || contact.name, contact.LAST_NAME || contact.lastName].filter(Boolean).join(' ').trim();
      map.set(String(id), name || `Contacto ${id}`);
    } catch {
      // El ID seguirá visible si no puede resolverse el nombre.
    }
  }));
  return map;
}

async function fetchStages(webhookUrl, categories) {
  const map = new Map();
  await Promise.all(categories.map(async (categoryId) => {
    const entityId = categoryId > 0 ? `DEAL_STAGE_${categoryId}` : 'DEAL_STAGE';
    try {
      const result = await callBitrix(webhookUrl, 'crm.status.list', {
        'filter[ENTITY_ID]': entityId,
        'select[]': ['STATUS_ID', 'NAME', 'SORT']
      });
      if (!Array.isArray(result)) return;
      result.forEach((stage) => {
        const stageId = String(stage.STATUS_ID || stage.statusId || '');
        if (stageId) map.set(`${categoryId}:${stageId}`, String(stage.NAME || stage.name || stageId));
      });
    } catch {
      // Se mostrará el código de etapa cuando Bitrix no permita resolver el nombre.
    }
  }));
  return map;
}

function normalizeDeal(item, requestedTc, tcField, context, portalOrigin) {
  const id = String(pick(item, 'ID', 'id') || '').trim();
  const title = String(pick(item, 'TITLE', 'title') || `Negociación ${id}`).trim();
  const stageId = String(pick(item, 'STAGE_ID', 'stageId') || '').trim();
  const categoryId = Number(pick(item, 'CATEGORY_ID', 'categoryId') || 0);
  const assignedById = String(pick(item, 'ASSIGNED_BY_ID', 'assignedById') || '').trim();
  const companyValue = String(pick(item, 'COMPANY_ID', 'companyId') || '').trim();
  const companyId = /^[1-9]\d*$/.test(companyValue) ? companyValue : '';
  const contactId = String(pick(item, 'CONTACT_ID', 'contactId') || '').trim();
  // The record has already passed exactTcRecords; return a canonical TC.
  const storedTc = parseTc(readCustomField(item, tcField)) || requestedTc;

  const client = companyId
    ? context.companies.get(companyId)?.name || `Empresa ${companyId}`
    : contactId
      ? context.contacts.get(contactId) || `Contacto ${contactId}`
      : 'No especificado';

  return {
    id,
    tc: storedTc,
    originalTc: String(readCustomField(item, tcField) || '').trim(),
    matchType: storedTc === requestedTc ? 'exact' : 'similar',
    title,
    stageId,
    stage: context.stages.get(`${categoryId}:${stageId}`) || stageId || 'No especificado',
    client,
    company: companyId ? context.companies.get(companyId) || { status: 'unavailable' } : { status: 'none' },
    plan: context.plans.get(id) || { status: 'unavailable', items: [] },
    responsible: assignedById ? context.users.get(assignedById) || `Usuario ${assignedById}` : 'No especificado',
    createdAt: toIsoOrNull(pick(item, 'DATE_CREATE', 'dateCreate')),
    updatedAt: toIsoOrNull(pick(item, 'DATE_MODIFY', 'dateModify')),
    url: `${portalOrigin}/crm/deal/details/${encodeURIComponent(id)}/`
  };
}

function unwrapRecord(value) {
  if (!value || typeof value !== 'object') return null;
  if (value.item && typeof value.item === 'object') return value.item;
  if (value.fields && typeof value.fields === 'object') return value.fields;
  if (value.deal && typeof value.deal === 'object') return value.deal;
  return value;
}

async function callBitrix(webhookUrl, method, params = {}) {
  const body = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (Array.isArray(value)) value.forEach((entry) => body.append(key, String(entry)));
    else if (value !== undefined && value !== null && value !== '') body.append(key, String(value));
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(`${webhookUrl}${method}.json`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body,
      signal: controller.signal
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || data?.error) {
      const detail = data?.error_description || data?.error || `Bitrix respondió ${response.status}.`;
      throw new Error(detail);
    }
    return data?.result;
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error('Bitrix tardó demasiado en responder. Intente nuevamente.');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function parseTc(value) {
  return normalizeTc(value);
}

function normalizeWebhookUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:') return '';
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}/`;
  } catch {
    return '';
  }
}

function pick(object, ...keys) {
  for (const key of keys) {
    if (object?.[key] !== undefined && object?.[key] !== null) return object[key];
  }

  const entries = Object.entries(object || {});
  for (const key of keys) {
    const match = entries.find(([name]) => name.toLowerCase() === String(key).toLowerCase());
    if (match) return match[1];
  }
  return null;
}

function readCustomField(object, apiName) {
  const camelName = String(apiName)
    .toLowerCase()
    .replace(/_([a-z0-9])/g, (_, character) => character.toUpperCase());
  return pick(object, apiName, apiName.toLowerCase(), camelName);
}

function unique(values) {
  return [...new Set(values.map(String).filter(Boolean))];
}

function uniqueNumbers(values) {
  const numbers = values.map((value) => Number(value || 0)).filter((value) => Number.isFinite(value) && value >= 0);
  return [...new Set(numbers.length ? numbers : [0])];
}

function toIsoOrNull(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function cleanBitrixError(error) {
  const message = String(error?.message || error || 'Error consultando Bitrix.');
  if (/invalid credentials|expired|unauthor/i.test(message)) return 'La credencial de Bitrix no es válida o fue regenerada. Actualice BITRIX_WEBHOOK_URL en Vercel.';
  if (/access denied|insufficient_scope/i.test(message)) return 'El webhook no tiene permisos suficientes para consultar CRM.';
  return message;
}

function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}

'use strict';

const { Readable } = require('node:stream');
const { fullTc } = require('./bitrix-tc');
const { readWorkbook } = require('./cartera-workbook');

const unavailable = () => ({ status: 'unavailable' });
const outdated = () => ({ status: 'updating' });
const guid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function config() {
  const { ONOFF_CARTERA_TENANT_ID: tenant, ONOFF_CARTERA_CLIENT_ID: client,
    ONOFF_CARTERA_CLIENT_SECRET: secret, ONOFF_CARTERA_DRIVE_ID: drive, ONOFF_CARTERA_ITEM_ID: item } = process.env;
  if (!guid.test(tenant) || !guid.test(client) || !secret || !drive || !item) return null;
  return { tenant, client, secret, url: 'https://graph.microsoft.com/v1.0/drives/' + encodeURIComponent(drive) + '/items/' + encodeURIComponent(item) };
}

function createCarteraLookup({ getConfig = config, request = fetch, parse = readWorkbook, now = () => new Date() } = {}) {
  let cached;
  const inFlight = new Map();

  async function metadata(source, headers) {
    const response = await request(source.url + '?$select=id,cTag,eTag,lastModifiedDateTime,file', {
      headers: { ...headers, 'Cache-Control': 'no-cache' }, cache: 'no-store', signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) throw Error('SharePoint no confirmó la versión.');
    const item = await response.json();
    const tag = item.cTag || item.eTag;
    if (typeof tag !== 'string' || !tag || !item.file || !Number.isFinite(Date.parse(item.lastModifiedDateTime))) {
      throw Error('El Excel no tiene una versión verificable.');
    }
    return { tag, modifiedAt: item.lastModifiedDateTime };
  }

  async function getIndex(source, headers, tag) {
    const cacheKey = source.url + '\n' + tag;
    if (cached?.key === cacheKey) return cached.lookup;
    if (inFlight.has(cacheKey)) return inFlight.get(cacheKey);
    const job = (async () => {
      const redirect = await request(source.url + '/content', {
        headers, redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(10000)
      });
      if (redirect.status !== 302) throw Error('SharePoint no entregó el Excel.');
      const download = new URL(redirect.headers.get('location'));
      if (download.protocol !== 'https:' || !download.hostname.endsWith('.sharepoint.com') || download.username || download.password) {
        throw Error('La descarga no corresponde a SharePoint.');
      }
      const file = await request(download, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(75000) });
      if (!file.ok || !file.body) throw Error('No se pudo leer el Excel.');
      return parse(Readable.fromWeb(file.body));
    })();
    inFlight.set(cacheKey, job);
    try { return await job; }
    finally { inFlight.delete(cacheKey); }
  }

  return async function lookup(tc) {
    const source = getConfig();
    if (!source) return unavailable();
    try {
      const response = await request('https://login.microsoftonline.com/' + source.tenant + '/oauth2/v2.0/token', {
        method: 'POST', body: new URLSearchParams({
          client_id: source.client, client_secret: source.secret, grant_type: 'client_credentials',
          scope: 'https://graph.microsoft.com/.default'
        }), signal: AbortSignal.timeout(10000)
      });
      if (!response.ok) return unavailable();
      const { access_token: token } = await response.json();
      if (!token) return unavailable();
      const headers = { Authorization: 'Bearer ' + token };
      const current = await metadata(source, headers);
      const cacheKey = source.url + '\n' + current.tag;
      if (cached?.key === cacheKey) {
        return { status: 'available', ...cached.lookup(tc), modifiedAt: current.modifiedAt, checkedAt: now().toISOString() };
      }
      const index = await getIndex(source, headers, current.tag);
      const verified = await metadata(source, headers);
      if (verified.tag !== current.tag) return outdated();
      cached = { key: cacheKey, lookup: index };
      return { status: 'available', ...index(tc), modifiedAt: verified.modifiedAt, checkedAt: now().toISOString() };
    } catch {
      return unavailable();
    }
  };
}

const lookupCartera = createCarteraLookup();

async function handleCartera(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  const tc = fullTc(req.body?.tc);
  if (!tc) return res.status(400).json({ ok: false, error: 'Ingrese una TC exacta para consultar Cartera.' });
  const respond = cartera => res.status(200).json({ ok: true, cartera });
  if (!config()) return respond(unavailable());
  const credential = /^Bearer (onoff1\.([a-f0-9]{64})\.[\w-]{43})$/.exec(req.headers.authorization || '');
  const allowed = String(process.env.ONOFF_CARTERA_AUTHORIZED_REFERENCES || '').split(/[\s,]+/);
  if (!credential || !allowed.includes(credential[2])) return respond({ status: 'unauthorized' });
  try {
    const { createActivationService } = require('./bitrix-read-activation');
    if (!await createActivationService().authorized(credential[1])) return respond({ status: 'unauthorized' });
  } catch {
    return respond(unavailable());
  }
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  // Begin the response while a newly saved workbook is being read.
  res.write(' ');
  return res.end(JSON.stringify({ ok: true, cartera: await lookupCartera(tc) }));
}

module.exports = { createCarteraLookup, handleCartera };

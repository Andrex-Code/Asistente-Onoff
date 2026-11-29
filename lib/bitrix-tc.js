'use strict';

function normalizeTc(value) {
  const match = String(value ?? '').trim().toUpperCase().match(/^(?:TC\s*[-:]?\s*)?(\d+(?:-[A-Z0-9]+)*)$/);
  return match ? match[1].replace(/^(\d+)-(?:1-1|C)$/, '$1') : '';
}

// Never label a partial result (or a record without a TC) as the requested TC.
function exactTcRecords(items, tcField, requestedTc) {
  const expected = normalizeTc(requestedTc);
  if (!expected || !Array.isArray(items)) return [];
  const camel = tcField.toLowerCase().replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());
  return items.map(value => value?.item || value?.fields || value?.deal || value)
    .filter(item => {
      if (!item || typeof item !== 'object') return false;
      const key = Object.keys(item).find(key => key.toLowerCase() === tcField.toLowerCase() || key.toLowerCase() === camel.toLowerCase());
      const values = Array.isArray(item[key]) ? item[key] : [item[key]];
      return values.some(value => normalizeTc(value) === expected);
    });
}

function fullTc(value) {
  return String(value ?? '').trim().toUpperCase().match(/^(?:TC[\s:-]*)?(\d{3,10}(?:-[A-Z0-9]{1,5}){0,4})$/)?.[1] || '';
}

function unlockTcMatches(stored, requested) {
  const a=fullTc(stored), b=fullTc(requested);
  if(!a || !b)return false;
  return a===b || (/^\d{5}$/.test(b) && b[0]==='2' &&
    a.startsWith(b+'-') && /^\d{1,5}-\d{1,5}$/.test(a.slice(b.length+1)));
}

module.exports = { normalizeTc, exactTcRecords, fullTc, unlockTcMatches };

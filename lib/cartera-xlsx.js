'use strict';

const path = require('node:path').posix;
const { StringDecoder } = require('node:string_decoder');
const { SaxesParser } = require('saxes');
const yauzl = require('yauzl');
const MAX_WORKBOOK = 120 * 1024 * 1024;

function zipFrom(buffer) {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true, autoClose: false }, (error, zip) => error ? reject(error) : resolve(zip));
  });
}

function entriesOf(zip) {
  return new Promise((resolve, reject) => {
    const entries = new Map();
    zip.once('error', reject);
    zip.once('end', () => resolve(entries));
    zip.on('entry', entry => {
      entries.set(entry.fileName, entry);
      zip.readEntry();
    });
    zip.readEntry();
  });
}

function streamOf(zip, entry) {
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (error, stream) => error ? reject(error) : resolve(stream));
  });
}

async function readXml(zip, entry, handlers) {
  if (!entry || entry.uncompressedSize > 350 * 1024 * 1024) throw Error('Parte del Excel ausente o demasiado grande.');
  const stream = await streamOf(zip, entry);
  const utf8 = new StringDecoder('utf8');
  const parser = new SaxesParser();
  parser.on('doctype', () => { throw Error('XML del Excel no válido.'); });
  for (const [name, handler] of Object.entries(handlers)) parser.on(name, handler);
  for await (const chunk of stream) parser.write(utf8.write(chunk));
  parser.write(utf8.end()).close();
}

function readRows(strings, visit) {
  let row, rowNumber, column, kind, value, reading;
  return {
    opentag({ name, attributes }) {
      if (name === 'row') {
        row = [];
        rowNumber = Number(attributes.r);
      } else if (name === 'c' && row) {
        const letters = /^[A-Z]+/.exec(attributes.r || '')?.[0] || '';
        column = [...letters].reduce((n, char) => n * 26 + char.charCodeAt(0) - 64, 0);
        kind = attributes.t;
        value = '';
      } else if (column && (name === 'v' || (name === 't' && kind === 'inlineStr'))) {
        reading = name;
      }
    },
    text(chunk) { if (reading) value += chunk; },
    closetag({ name }) {
      if (name === reading) reading = '';
      if (name === 'c' && column) {
        if (value !== '') {
          row[column] = kind === 's' ? strings[Number(value)]
            : !kind || kind === 'n' ? Number(value) : value;
        }
        column = 0;
      } else if (name === 'row' && row) {
        visit(rowNumber, row);
        row = null;
      }
    }
  };
}

async function forEachCarteraSheet(input, supported, onRow) {
  const chunks = [];
  let size = 0;
  for await (const chunk of input) {
    size += chunk.length;
    if (size > MAX_WORKBOOK) throw Error('El Excel de cartera supera el tamaño admitido.');
    chunks.push(chunk);
  }
  const zip = await zipFrom(Buffer.concat(chunks, size));
  chunks.length = 0;
  try {
    const entries = await entriesOf(zip);
    const links = new Map();
    await readXml(zip, entries.get('xl/_rels/workbook.xml.rels'), { opentag({ name, attributes }) {
      if (name !== 'Relationship' || !attributes.Type?.endsWith('/worksheet') || attributes.TargetMode === 'External') return;
      const target = attributes.Target.startsWith('/') ? attributes.Target.slice(1) : path.join('xl', attributes.Target);
      if (/^xl\/worksheets\/[^/]+\.xml$/.test(target)) links.set(attributes.Id, target);
    } });
    const worksheets = new Map();
    let date1904 = false;
    await readXml(zip, entries.get('xl/workbook.xml'), { opentag({ name, attributes }) {
      if (name === 'workbookPr') date1904 = ['1', 'true'].includes(attributes.date1904);
      if (name === 'sheet' && supported.has(attributes.name)) {
        worksheets.set(attributes.name, links.get(attributes['r:id']));
      }
    } });
    if (worksheets.size !== supported.size || date1904) throw Error('Las hojas o fechas del Excel de cartera cambiaron.');

    const strings = [];
    if (entries.has('xl/sharedStrings.xml')) {
      let item, reading = false, phonetic = false;
      await readXml(zip, entries.get('xl/sharedStrings.xml'), {
        opentag({ name }) {
          if (name === 'si') item = '';
          if (name === 'rPh') phonetic = true;
          if (name === 't' && !phonetic) reading = true;
        },
        text(chunk) { if (reading) item += chunk; },
        closetag({ name }) {
          if (name === 't') reading = false;
          if (name === 'rPh') phonetic = false;
          if (name === 'si') strings.push(item);
        }
      });
    }
    for (const [name, entry] of worksheets) {
      await readXml(zip, entries.get(entry), readRows(strings, (number, row) => onRow(name, number, row)));
    }
  } finally {
    zip.close();
  }
}

module.exports = { forEachCarteraSheet };

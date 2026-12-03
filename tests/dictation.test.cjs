const test = require('node:test');
const assert = require('node:assert/strict');
const original = require('../api/transcribe');
const fs = require('node:fs');
const path = require('node:path');
const dictate = (req,res) => original({...req,body:{...req.body,mode:'dictation'}},res);

function response() {
  return { statusCode: 200, headers: {}, setHeader(k,v){this.headers[k]=v;}, status(code){this.statusCode=code;return this;}, json(body){this.body=body;return this;}, end(){return this;} };
}

test('Spanish dictation uses the existing transcription provider, without translation; legacy Portuguese remains intact', async () => {
  const oldFetch=global.fetch, oldKey=process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY='fixture-key';
  const calls=[];
  global.fetch=async (url, options)=>{
    calls.push({url,body:options.body});
    return {ok:true,status:200,json:async()=>url.endsWith('/api/translate')?{ok:true,translatedText:'Hola'}:{text: options.body.get('language')==='es'?'Buenos días, TC 123.':'Olá'}};
  };
  try {
    const req={method:'POST',body:{audioBase64:Buffer.from('fake-audio').toString('base64'),fileName:'test.webm',mimeType:'audio/webm'},headers:{host:'fixture.local'}};
    const capability=response();await original({method:'GET'},capability);
    assert.deepEqual(capability.body,{ok:true,modes:['pt-es','dictation']});
    assert.equal(capability.headers['Cache-Control'],'no-store');
    assert.equal(calls.length,0);
    const res=response();await dictate(req,res);
    assert.deepEqual(res.body,{ok:true,mode:'dictation',transcript:'Buenos días, TC 123.'});
    assert.equal(calls.length,1);
    assert.equal(calls[0].body.get('language'),'es');
    assert.equal(calls[0].body.get('file').name,'test.webm');
    const legacy=response();await original(req,legacy);
    assert.equal(calls[1].body.get('language'),'pt');
    assert.equal(calls[2].url,'https://fixture.local/api/translate');
    assert.equal(legacy.body.spanish,'Hola');
    const invalid=response();await dictate({...req,body:{}},invalid);assert.equal(invalid.statusCode,400);
    const oversized=response();await dictate({...req,body:{audioBase64:'A'.repeat(4*1024*1024)}},oversized);assert.equal(oversized.statusCode,413);
    const badMode=response();await original({...req,body:{...req.body,mode:'unexpected'}},badMode);assert.equal(badMode.statusCode,400);
    assert.equal(calls.length,3);
  } finally {
    global.fetch=oldFetch;
    if(oldKey===undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY=oldKey;
  }
});

test('API functions stay within the Vercel Hobby limit', () => {
  const root = path.join(__dirname,'../api');
  function count(dir) { return fs.readdirSync(dir,{withFileTypes:true}).reduce((n,entry)=>n+(entry.isDirectory()?count(path.join(dir,entry.name)):/\.(?:js|ts|mjs|cjs)$/.test(entry.name)?1:0),0); }
  assert.ok(count(root)<=12,'Avoid adding another Vercel serverless function');
});

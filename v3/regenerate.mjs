// Use the reviewed CLI on PATH. See docs/rust-v3.md.
import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';

const table = new URL('./operations.tsv',import.meta.url);
const previous = readFileSync(table,'utf8');
const rows = new Map(previous.trim().split('\n').slice(1).map(line => {
  const [name,method,path,hash,scopeOrTool,operationId,alphaTool] = line.split('\t');
  const alpha = scopeOrTool === 'alpha';
  return [name,{method,path,hash,alpha,operationId,tool:alpha ? alphaTool : scopeOrTool}];
}));
const cli = (...args) => execFileSync('vapi',args,{encoding:'utf8',maxBuffer:32*1024*1024});
const spec = JSON.parse(cli('--alpha','--spec'));
const ops = JSON.parse(cli('--alpha','--schema')).operations;
const methods = ['get','put','post','delete','options','head','patch','trace'];
const idCounts = new Map();
for (const section of [spec.paths,spec.webhooks]) {
  for (const path of Object.values(section ?? {})) {
    for (const method of methods) {
      const id = path?.[method]?.operationId;
      if (typeof id === 'string') idCounts.set(id,(idCounts.get(id) ?? 0)+1);
    }
  }
}
const lines = ['# '+cli('--version').trim()+' | operation method path request-fingerprint policy'];
let pending = 0;
const seen = new Set();
for (const {operation:name,httpMethod:method,path} of ops.sort((a,b)=>a.operation.localeCompare(b.operation,'en'))) {
  const def = spec.paths[path]?.[method.toLowerCase()];
  if (!def || seen.has(name)) throw Error('Missing or duplicate definition for '+name);
  seen.add(name);
  const alpha = def['x-fern-availability'] === 'alpha';
  const operationId = alpha ? def.operationId : undefined;
  if (alpha && (typeof operationId !== 'string' || !/^[a-zA-Z0-9]/.test(operationId)
    || /[^a-zA-Z0-9_.-]/.test(operationId) || idCounts.get(operationId) !== 1)) {
    throw Error('Alpha operation '+name+' requires a valid, unique OpenAPI operationId');
  }
  // Include referenced DTOs so a provider field change is visible in review.
  const refs = new Set();
  const hash = createHash('sha256');
  function add(value) {
    hash.update(JSON.stringify(value,(key,v)=>{
      if (key==='$ref') refs.add(v);
      if ((key==='description'||key==='example') && typeof v==='string') return undefined;
      return v;
    }));
  }
  add([def.operationId,def.parameters,def.requestBody,def.security,def['x-vapi-permission'],def['x-vapi-policy'],def['x-vapi-conditional']]);
  for (const ref of refs) add(spec.components.schemas[ref.split('/').pop()] ?? null);
  const fingerprint = hash.digest('hex').slice(0,16);
  const old = rows.get(name);
  const same = old && old.method===method && old.path===path && old.hash===fingerprint
    && old.alpha===alpha && old.operationId===operationId;
  const tool = same ? old.tool : 'review';
  if (!['read','write','write-approved','act','blocked'].includes(tool) || (method==='DELETE' && !['blocked','write-approved','act'].includes(tool))) {
    console.error(name,method,path,'needs review, previously',old?.tool ?? 'absent');
    pending++;
  }
  lines.push([name,method,path,fingerprint,...(alpha ? ['alpha',operationId] : []),tool].join('\t'));
}
for (const name of rows.keys()) if (!seen.has(name)) console.error('Removed',name);
const next = lines.join('\n')+'\n';
if (process.argv.includes('--update')) writeFileSync(table,next);
else if (previous!==next) {
  console.error('CLI drift detected. Run the regenerate skill.');
  process.exitCode=1;
}
if (pending) process.exitCode=1;
console.log(ops.length,'CLI operations,',pending,'unreviewed');

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { seal, open, createJobAuth } from './job-auth.mjs';
const key=crypto.randomBytes(32).toString('base64'),DAY=864e5;
function fixture(t,at){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cofilm-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const file=path.join(dir,'t.json');fs.writeFileSync(file,JSON.stringify(seal({refresh:'old',at},key)));return file}
const reply=(j,ok=true)=>async()=>({ok,status:ok?200:400,json:async()=>j});
test('the token is unreadable without the key and never stored in clear',t=>{const f=fixture(t,0);assert.doesNotMatch(fs.readFileSync(f,'utf8'),/old|refresh/);assert.throws(()=>open(JSON.parse(fs.readFileSync(f)),crypto.randomBytes(32).toString('base64')),/could not be decrypted/);assert.throws(()=>seal({},'short'),/32 bytes/)});
test('a rotated token is stored after a week, not on every run',async t=>{
  const f=fixture(t,0),before=fs.readFileSync(f,'utf8'),r=reply({access_token:'a',refresh_token:'new',expires_in:3600});
  assert.equal(await createJobAuth({file:f,key,request:r,now:()=>DAY}).getAccessToken(),'a');assert.equal(fs.readFileSync(f,'utf8'),before);
  await createJobAuth({file:f,key,request:r,now:()=>8*DAY}).getAccessToken();assert.deepEqual(open(JSON.parse(fs.readFileSync(f)),key),{refresh:'new',at:8*DAY});
});
test('access tokens are reused; failures name only the error code',async t=>{
  const f=fixture(t,0);let n=0;const a=createJobAuth({file:f,key,now:()=>1,request:async()=>{n++;return(await reply({access_token:'a',expires_in:3600})())}});
  await a.getAccessToken();await a.getAccessToken();assert.equal(n,1);await a.getAccessToken({force:true});assert.equal(n,2);
  await assert.rejects(createJobAuth({file:f,key,request:reply({error:'invalid_grant',error_description:'secret someone@example.com'},false)}).getAccessToken(),e=>/invalid_grant/.test(e.message)&&!/example/.test(e.message));
});

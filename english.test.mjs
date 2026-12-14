import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {localEnglish,parseWhatFontIs,whatFontIs} from './english.mjs';
import {licenseReference,assessRights} from './rights.mjs';
const run=promisify(execFile);

test('English licence references do not infer rights from system installation or a similar name',()=>{
  assert.ok(licenseReference({name:'Inter Regular'}));
  assert.equal(licenseReference({name:'Inter Regular'}).kind,'open');
  assert.equal(licenseReference({name:'Arial Bold'}).kind,'unknown');
  assert.match(licenseReference({name:'Arial Bold'}).license,/许可场景/);
  assert.equal(licenseReference({name:'Not Inter Regular'}),null);
  assert.equal(assessRights({name:'Arial Regular'},{},{usage:'web'}).state,'identity');
});
test('WhatFontIs uses the documented base64 parameter, rejects unsafe results and never invents candidates without a key',async()=>{
  const original=globalThis.fetch,previous=process.env.WHATFONTIS_API_KEY;let called=false;
  globalThis.fetch=async(url,options)=>{called=true;assert.equal(url,'https://www.whatfontis.com/api2/');assert.equal(options.body.get('urlimagebase64'),'aW1n');assert.equal(options.body.get('urlimage'),null);assert.equal(options.body.get('FREEFONTS'),null);return Response.json([{title:'Example',url:'https://www.whatfontis.com/example.font',type:'Free'}]);};
  try{
    delete process.env.WHATFONTIS_API_KEY;
    assert.equal((await whatFontIs({bytes:Buffer.from('img')},new AbortController().signal,()=>{})).status,'not_integrated');assert.equal(called,false);
    process.env.WHATFONTIS_API_KEY='test-only';const r=await whatFontIs({bytes:Buffer.from('img')},new AbortController().signal,()=>{});assert.equal(r.candidates[0].license,'unknown');
    assert.throws(()=>parseWhatFontIs([{title:'x',url:'javascript:alert(1)'}]));
    assert.throws(()=>parseWhatFontIs({error:'no key'}));
  }finally{globalThis.fetch=original;if(previous===undefined)delete process.env.WHATFONTIS_API_KEY;else process.env.WHATFONTIS_API_KEY=previous;}
});
test('native English matcher retrieves known sans, serif bold and inverted italic screenshots',{skip:process.platform!=='win32',timeout:60000},async()=>{
  const folder=await fs.mkdtemp(path.join(os.tmpdir(),'fontcheck-english-'));
  const script=`$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Drawing; $root=$args[0]; foreach($fixture in @(@('Arial','Regular','white'),@('Georgia','Bold','white'),@('Consolas','Italic','black'))){$image=New-Object Drawing.Bitmap(1100,130);$g=[Drawing.Graphics]::FromImage($image);$g.Clear([Drawing.Color]::FromName($fixture[2]));$g.TextRenderingHint=[Drawing.Text.TextRenderingHint]::AntiAliasGridFit;$style=[Drawing.FontStyle]$fixture[1];$font=New-Object Drawing.Font($fixture[0],40,$style,[Drawing.GraphicsUnit]::Pixel);$brush=if($fixture[2] -eq 'black'){[Drawing.Brushes]::White}else{[Drawing.Brushes]::Black};$g.DrawString('Hamburgefonts 2026',$font,$brush,20,20);$image.Save((Join-Path $root ($fixture[0]+'.png')));$g.Dispose();$font.Dispose();$image.Dispose()}`;
  // The only interpolated path is a generated temporary folder; single quotes are escaped for PowerShell.
  await run('powershell.exe',['-NoProfile','-NonInteractive','-Command',script.replace('$root=$args[0]','$root=\''+folder.replaceAll("'","''")+'\'')],{windowsHide:true,timeout:10000});
  for(const family of ['Arial','Georgia','Consolas']){
    const result=await localEnglish(path.join(folder,family+'.png'),'Hamburgefonts 2026',new AbortController().signal,()=>{});
    assert.ok(result.candidates.slice(0,3).some(c=>c.raw.family===family),family+' not in top 3: '+JSON.stringify(result.candidates.slice(0,3)));
    assert.ok(result.installedFamilies>0);assert.ok(result.testedFaces>=result.installedFamilies);
    assert.equal(result.method,'local');assert.equal(result.candidates[0].license,'unknown');
  }
  await assert.rejects(localEnglish(path.join(folder,'Arial.png'),'中文',new AbortController().signal,()=>{}),/一行英文/);
});

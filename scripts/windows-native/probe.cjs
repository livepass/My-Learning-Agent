'use strict'
// For a trusted, disposable x64 build only. This runs native code. Never point at an installed application.
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),assert=require('node:assert/strict'),crypto=require('node:crypto')
const source=path.resolve(process.argv[2]||'unavailable'),dll=path.resolve(process.argv[3]||'unavailable')
const testlib=path.basename(dll)
assert(['libvips-cpp-8.17.3.dll','libvips-42.dll'].includes(testlib))
assert.equal(process.platform,'win32')
assert.equal(process.arch,'x64')
const original=JSON.parse(fs.readFileSync(path.join(__dirname,'sources.json'),'utf8')).files
const sha=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
for(const [name,digest] of Object.entries(original))assert.equal(sha(path.join(source,name)),digest)
assert.notEqual(sha(dll),original[testlib])
const folder=fs.mkdtempSync(path.join(__dirname,'trial-'))
for(const scenario of ['baseline','substitute']){
  const out=path.join(folder,scenario),to=path.join(out,'node_modules','@img','sharp-win32-x64','lib')
  fs.mkdirSync(to,{recursive:true})
  const deps=path.resolve(process.argv[4]||'node_modules')
  for(const pkg of ['sharp','@img/sharp-win32-x64','@img/colour','detect-libc','semver'])fs.cpSync(path.join(deps,pkg),path.join(out,'node_modules',pkg),{recursive:true,filter:src=>!src.endsWith('.node')&&!src.endsWith('.dll')})
  for(const name of Object.keys(original))fs.copyFileSync(scenario==='substitute'&&name===testlib?dll:path.join(source,name),path.join(to,name))
  fs.copyFileSync(path.join(__dirname,'smoke.cjs'),path.join(out,'smoke.cjs'))
  const sys=process.env.SystemRoot
  const result=JSON.parse(cp.execFileSync(process.execPath,['smoke.cjs'],{cwd:out,windowsHide:true,env:{SystemRoot:sys,PATH:path.join(sys,'System32'),TEMP:out,TMP:out,HOME:out,USERPROFILE:out},encoding:'utf8',timeout:90000}))
  assert.equal(result.hash,'64e63ef0ec7cefc6158b6ac194283cbd05a51169391f1ae247534700d27a4f44')
  console.log(scenario,result)
}

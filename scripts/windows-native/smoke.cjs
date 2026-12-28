'use strict'
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),hash=b=>require('node:crypto').createHash('sha256').update(b).digest('hex')
const local=path.resolve(__dirname,'node_modules/@img/sharp-win32-x64/lib')
const sharp=require('sharp')
const binding=require.resolve('@img/sharp-win32-x64/sharp.node')
assert.equal(path.dirname(binding),local)
assert(require.cache[binding])
async function run(){
const input=Buffer.from([32,118,211,255,62,88,102,233,150,143,233,255,49,66,98,255])
const png=await sharp(input,{raw:{width:2,height:2,channels:4}}).resize(4,4,{kernel:'nearest'}).png().toBuffer()
const meta=await sharp(png).metadata()
assert.deepEqual([meta.format,meta.width,meta.height],['png',4,4])
const raw=await sharp(png).raw().toBuffer()
assert.equal(raw.length,64)
assert.deepEqual(raw.subarray(0,4),input.subarray(0,4))
console.log(JSON.stringify({hash:hash(raw),vips:sharp.versions.vips,modules:fs.readdirSync(local).map(name=>[name,hash(fs.readFileSync(path.join(local,name)))])}))
}
run().catch(e=>{console.error(e.message);process.exitCode=1})

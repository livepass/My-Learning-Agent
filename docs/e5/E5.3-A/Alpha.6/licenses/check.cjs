// Evidence only. Run from the repository root. No package is installed or executed.
// --online explicitly checks the public registry and pinned source files in memory.
// --record requires a new empty output directory. It never replaces signed-off evidence.
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const https = require("node:https");
const tar = require("tar");
const asar = require("@electron/asar");

const args = process.argv.slice(2);
const base = path.resolve(args[0] || "../a6-5ce1472");
const online = args.includes("--online");
const record = args.indexOf("--record");
if (record >= 0) assert(online && args[record+1], "Record requires --online --record <new-dir>");
const dest = record >= 0 ? path.resolve(args[record+1]) : __dirname;
const read = file => fs.readFileSync(file);
const json = file => JSON.parse(read(file));
const hash = b => crypto.createHash("sha256").update(b).digest("hex");
const pin = (file, expected) => assert.equal(hash(read(file)), expected, file);
const sources = json(path.join(__dirname, "sources.json"));
const candidate = path.join(base, "candidate");
const inventory = path.join(candidate, "third-party-licenses.json");
const comparison = path.join(candidate, "dependency-comparison.json");
const archive = path.join(base, "payload/resources/app.asar");
const original = path.join(__dirname, "../candidate-manifest.json");
pin(path.join(__dirname, "audit.json"), "1005c913f4c534b5b9d9f1db927f702e42f0d2054e5015e177ab51d2fd9e3e80");
pin(original, "14d0f8231296229305538166f8309057306806daec2b0922061359f900f3c3f0");
const manifest = json(original);
pin(path.join(candidate,manifest.installer), manifest.sha256);
pin(archive, manifest.asar.sha256);
for (const file of [inventory, comparison]) pin(file, manifest.files.find(x => x.filename === path.basename(file)).sha256);
pin("package-lock.json", manifest.verification.lockfileSha256);
const lock = json("package-lock.json").packages;
const unresolved = json(comparison).unknown;
const all = json(inventory).packages;
assert.equal(all.length,232);
assert.equal(unresolved.length,20);
assert.equal(new Set(unresolved.map(x=>x.dir)).size,20);
assert.equal(sources.length,19);
const names = asar.listPackage(archive).map(x=>x.slice(1).replaceAll("\\","/")).sort();
const data = f => asar.extractFile(archive,path.normalize(f));
const notice = /(^|\/)(licen[cs]es?|copying|notice|copyright|third[-_ ]?party)([-_. /]|$)/i;

function download(url) {
  const u = new URL(url);
  assert(u.protocol==="https:" && ["registry.npmjs.org","raw.githubusercontent.com","api.github.com","www.unicode.org"].includes(u.hostname));
  return new Promise((resolve,reject)=>{
    const q=https.get(u,{timeout:45000,rejectUnauthorized:true,headers:{"User-Agent":"LearnSpace-offline-audit"}},res=>{
      if(res.statusCode!==200){res.resume();return reject(Error(url+" HTTP "+res.statusCode));}
      const chunks=[];let count=0;
      res.on("data",b=>{count+=b.length;if(count>64*1024*1024)res.destroy(Error("size limit"));else chunks.push(b);});
      res.on("error",reject);res.on("end",()=>resolve(Buffer.concat(chunks)));
    });
    q.on("timeout",()=>q.destroy(Error("timeout")));q.on("error",reject);
  });
}
async function unpack(b) {
  const files = new Map();
  const parser=tar.t({strict:true,onReadEntry:e=>{
    if(e.type!=="File"){e.resume();return;}
    const parts=[];e.on("data",chunk=>parts.push(chunk));e.on("end",()=>{
      const key=e.path.replace(/^package\//,"");assert(!files.has(key),key);files.set(key,Buffer.concat(parts));
    });
  }});
  await new Promise((resolve,reject)=>{parser.on("error",reject);parser.on("end",resolve);parser.end(b);});
  return files;
}
const raw = (s,f) => "https://raw.githubusercontent.com/"+s.repo+"/"+s.commit+"/"+f;
const ident = s=>s.name+"@"+s.version;
const reg = s=>"https://registry.npmjs.org/"+s.name.replace("/","%2f")+"/"+s.version;
const att = s=>"https://registry.npmjs.org/-/npm/v1/attestations/"+s.name.replace("/","%2f")+"@"+s.version;
const npmTag="https://api.github.com/repos/aws/aws-sdk-js-v3/git/";
const tagSha="ffe67d42ef308262ccf6a6b6de25bfb4b3845d9c";
async function verifyOnline(s,integrity) {
  const v=JSON.parse(await download(reg(s)));
  for(const key of ["name","version","license"])assert.equal(v[key],s[key]);
  assert.equal(v.dist.integrity,integrity);
  const tgz="https://registry.npmjs.org/"+s.name+"/-/"+s.name.split("/").pop()+"-"+s.version+".tgz";
  assert.equal(v.dist.tarball,tgz);
  if(s.identity==="gitHead")assert.equal(v.gitHead,s.commit);
  else if(s.identity==="npm-provenance"){
    const list=JSON.parse(await download(att(s))).attestations;
    const p=list.map(x=>JSON.parse(Buffer.from(x.bundle.dsseEnvelope.payload,"base64"))).find(x=>x.predicateType==="https://slsa.dev/provenance/v1");
    assert(p.subject.some(x=>x.digest.sha512===Buffer.from(integrity.slice(7),"base64").toString("hex")));
    assert(p.predicate.buildDefinition.resolvedDependencies.some(x=>x.uri.startsWith("git+https://github.com/"+s.repo+"@")&&x.digest.gitCommit===s.commit));
  }else assert.equal(s.identity,"aws-release");
  const src=await download(raw(s,s.manifest));
  assert.equal(hash(src),s.manifestSha256);
  const upstream=JSON.parse(src);
  for(const key of ["name","version","license"])assert.equal(upstream[key],s[key]);
  const b=await download(tgz);
  assert.equal("sha512-"+crypto.createHash("sha512").update(b).digest("base64"),integrity);
  return unpack(b);
}
function compareFiles(s,dir,tarFiles) {
  const list=[];
  for(const entry of names){
    if(!entry.startsWith(dir+"/"))continue;
    const key=entry.slice(dir.length+1);
    if(key.includes("node_modules/")||asar.statFile(archive,path.normalize(entry)).files)continue;
    const b=data(entry);
    const row={key,bytes:b.length,sha256:hash(b)};
    if(key==="package.json"){
      const p=JSON.parse(b);
      for(const field of ["name","version","license"])assert.equal(p[field],s[field]);
    }
    if(tarFiles){
      const src=tarFiles.get(key);
      assert(src,ident(s)+" missing "+key);
      if(!src.equals(b)){
        assert.equal(key,"package.json",dir+"/"+key+" changed");
        const a=JSON.parse(src),c=JSON.parse(b);
        row.changedMetadataKeys=[...new Set([...Object.keys(a),...Object.keys(c)])].filter(k=>!require("node:util").isDeepStrictEqual(a[k],c[k])).sort();
        assert(row.changedMetadataKeys.every(k=>["bugs","keywords","scripts"].includes(k)));
        for(const field of ["name","version","license"])assert.equal(a[field],s[field]);
      }
    }
    list.push(row);
  }
  return list;
}
const textPaths={aws:"LICENSE",pi:"LICENSE",esbuild:"LICENSE.md","standardwebhooks":"libraries/LICENSE","xxhash":"internal/xxhash/LICENSE.txt"};
function selectText(file,b) {
  if(file!=="README.md")return b;
  const v=b.toString("utf8");
  const start=v.indexOf("(The MIT License)");
  const end=v.indexOf("SOFTWARE.",v.indexOf("THE SOFTWARE IS PROVIDED"));
  assert(start>=0&&end>start);
  return Buffer.from(v.slice(start,end+"SOFTWARE.".length));
}
async function mapping() {
  const url="https://www.unicode.org/Public/idna/8.0.0/IdnaMappingTable.txt";
  const key="node_modules/tr46/lib/mappingTable.json",b=data(key);
  if(online){
    const txt=await download(url);
    const lines=txt.toString().split("\n").map(l=>l.split("#")[0].split(";").map(s=>s.trim())).filter(c=>c.length>1);
    for(const c of lines){
      const [a,z]=c[0].split("..");c[0]=[parseInt(a,16),parseInt(z||a,16)];
      if(c[2]!=null)c[2]=c[2]===""?[]:c[2].split(" ").map(v=>parseInt(v,16));
    }
    assert.equal(hash(JSON.stringify(lines)),hash(b),"Unicode IDNA table mismatch");
    return {url,sourceSHA256:hash(txt),key,sha256:hash(b),count:lines.length};
  }
  const proof=json(path.join(dest,"audit.json")).unicode;
  assert.equal(hash(b),proof.sha256);
  return proof;
}
async function moreEvidence() {
  const extras={
    go:"https://raw.githubusercontent.com/golang/go/c19862e5f8415b4f24b189d065ed739517c548ba/LICENSE",
    sys:"https://raw.githubusercontent.com/golang/sys/c0bba94af5f85fbad9f6dc2e04ed5b8fac9696cf/LICENSE",
    unicodeCurrent:"https://www.unicode.org/license.txt"
  };
  const evidence={};
  for(const [key,url] of Object.entries(extras)){
    const f=path.join(dest,key+".txt");
    const b=online?await download(url):read(f);
    assert(b.toString().includes(key==="unicodeCurrent"?"UNICODE LICENSE V3":"The Go Authors"));
    if(record>=0)fs.writeFileSync(f,b,{flag:"wx"});
    else assert(read(f).equals(b),key+" changed; review before replacing");
    evidence[key]={url,sha256:hash(b)};
  }
  const binary=data("node_modules/@esbuild/win32-x64/esbuild.exe");
  assert(binary.includes("go1.26.5")&&binary.includes("esbuild/internal/xxhash"));
  const mcp=data("node_modules/@earendil-works/pi-mcp/LICENSES/modelcontextprotocol-typescript-sdk.txt");
  assert(mcp.includes("Copyright (c) 2024 Anthropic, PBC"));
  const norm=b=>b.toString().replaceAll("&lt;","<").replaceAll("&gt;",">").replace(/\s/g,"");
  const notices=json(inventory).notices.map(x=>{
    const b=data(x.filename);
    assert.equal(hash(b),x.sha256);
    return [x.filename,norm(b)];
  });
  const matches={};
  for(const k of ["aws","pi","esbuild","xxhash","standardwebhooks","token","agent-base","https-proxy-agent","data-uri-to-buffer"]){
    const src=read(path.join(dest,k+".txt"));
    let n=norm(src);
    if(n.startsWith("(TheMITLicense)"))n=n.slice("(TheMITLicense)".length);
    assert(n.length>850);
    matches[k]=notices.filter(([,body])=>body.includes(n)).map(([file])=>file);
  }
  assert(data("node_modules/@aws-sdk/core/LICENSE").equals(read(path.join(dest,"aws.txt"))));
  return {evidence,noticeFileCount:notices.length,normalizedMatches:matches};
}
async function run() {
  if(record>=0)fs.mkdirSync(dest);
  const prev=json(path.join(__dirname,"audit.json"));
  const results=[],texts={};
  if(online && args.includes("--verify-tag")){
    assert.equal(JSON.parse(await download(npmTag+"ref/tags/v3.1138.0")).object.sha,tagSha);
    assert.equal(JSON.parse(await download(npmTag+"tags/"+tagSha)).object.sha,sources[0].commit);
  }
  for(const s of sources){
    const locks=Object.keys(lock).filter(k=>k.endsWith("node_modules/"+s.name)&&lock[k].version===s.version).sort();
    assert(locks.length>0);
    const integrity=lock[locks[0]].integrity;
    assert(integrity.startsWith("sha512-") && locks.every(k=>lock[k].integrity===integrity));
    const tarFiles=online?await verifyOnline(s,integrity):null;
    const matches=unresolved.filter(x=>x.name===s.name&&x.version===s.version);
    assert(matches.length>0);
    for(const {dir} of matches){
      assert(all.some(x=>x.dir===dir&&x.name===s.name&&x.version===s.version&&x.license===s.license));
      const items=compareFiles(s,dir,tarFiles);
      const prior=prev?.instances.find(x=>x.dir===dir);
      const payload=items.map(({key,bytes,sha256})=>({key,bytes,sha256}));
      results.push({dir,...s,locks,integrity,registry:reg(s),provenance:s.identity==="npm-provenance"?att(s):undefined,
        count:items.length,fileListSHA256:hash(JSON.stringify(payload)),
        shippedNotices:items.filter(x=>notice.test(x.key)),
        tarNotices:tarFiles?[...tarFiles.keys()].filter(x=>notice.test(x)).sort():prior.tarNotices,
        packedJsonChanges:tarFiles?(items.find(x=>x.key==="package.json").changedMetadataKeys||[]):prior.packedJsonChanges});
    }
    if(!s.text||texts[s.text])continue;
    for(const key of s.text==="esbuild"?[s.text,"xxhash"]:[s.text]){
      const file=textPaths[key]||"README.md";
      const location=raw(s,file);
      const local=path.join(dest,key+".txt");
      const bytes=online?await download(location):null;
      const body=online?selectText(file,bytes):read(local);
      const str=body.toString();
      if(key!=="aws")assert(/Copyright/i.test(str)&&/Permission\s+is\s+hereby\s+granted/i.test(str)&&/DEALINGS\s+IN\s+THE\s+SOFTWARE\./.test(str),key);
      else assert(str.includes("Apache License")&&str.includes("END OF TERMS AND CONDITIONS"));
      if(record>=0)fs.writeFileSync(local,body,{flag:"wx"});
      else assert(read(local).equals(body));
      if(tarFiles&&file==="README.md"){
        const excerpt=selectText(file,tarFiles.get(file));
        assert.equal(body.toString().replace(/\r\n/g,"\n"),excerpt.toString().replace(/\r\n/g,"\n"),key);
      }
      texts[key]={location,sourceSHA256:bytes?hash(bytes):prev.texts[key].sourceSHA256,sha256:hash(body),bytes:body.length};
    }
  }
  assert.equal(results.length,20);
  assert.equal(new Set(results.map(x=>x.dir)).size,20);
  const report={installerSHA256:manifest.sha256,asarSHA256:manifest.asar.sha256,instances:results,texts,unicode:await mapping(),extra:await moreEvidence()};
  if(record>=0)fs.writeFileSync(path.join(dest,"audit.json"),JSON.stringify(report,null,2)+"\n",{flag:"wx"});
  assert.deepEqual(JSON.parse(JSON.stringify(report)),prev);
  process.stdout.write(JSON.stringify({mode:online?"online":"offline",instances:results.length,files:results.reduce((t,x)=>t+x.count,0),matched:results.filter(x=>x.text).length,unresolved:results.filter(x=>!x.text).map(x=>x.name)})+"\n");
}
run().catch(e=>{process.stderr.write(String(e.stack).slice(0,900)+"\n");process.exitCode=1;});

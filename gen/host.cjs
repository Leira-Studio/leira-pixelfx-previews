// Headless host: runs the published Leira PixelFX bundle in Node + jsdom (no browser, no network).
const fs=require('fs'),vm=require('vm');const {JSDOM}=require('jsdom');
exports.sleep=ms=>new Promise(r=>setTimeout(r,ms));
exports.boot=async function(file,opt={}){
let s=fs.readFileSync(file,'utf8');
const scripts=[];
s=s.replace(/<script>([\s\S]*?)<\/script>/g,(m,b)=>{scripts.push(b);return '<script></script>'});
const E={errs:[],ios:[],ros:[],now:1000,rafs:[],puts:0};
const dom=new JSDOM(s,{pretendToBeVisual:true,url:'https://leira.studio/app/'});
const w=dom.window;E.w=w;E.d=w.document;
w.localStorage.setItem('leira.lang','en');
for(const [a,b] of Object.entries(opt.ls||{})) w.localStorage.setItem(a,b);
const RO=class{constructor(cb){this.cb=cb;this.els=new Set();E.ros.push(this)}observe(e){this.els.add(e)}unobserve(e){this.els.delete(e)}disconnect(){this.els.clear()}};
const IO=class{constructor(cb,o={}){this.cb=cb;this.o=o;this.root=o.root||null;this.rootMargin=o.rootMargin||'0px';this.els=new Map();E.ios.push(this)}observe(e){this.els.set(e,null)}unobserve(e){this.els.delete(e)}disconnect(){this.els.clear();this.dead=true}takeRecords(){return[]}};
const noop=()=>{};
const mk=(a,b,c2,d)=>{const W=Math.max(1,(c2!==undefined?c2:a)|0),H=Math.max(1,(d!==undefined?d:b)|0);return {data:new Uint8ClampedArray(4*W*H),width:W,height:H}};
const base={getImageData:mk,createImageData:mk,measureText:()=>({width:1}),createLinearGradient:()=>({addColorStop(){}}),createRadialGradient:()=>({addColorStop(){}}),createPattern:()=>({}),getTransform:()=>({a:1,b:0,c:0,d:1,e:0,f:0})};
for(const k of 'fillRect strokeRect clearRect beginPath closePath moveTo lineTo arc arcTo ellipse rect roundRect fill stroke clip save restore translate scale rotate transform setTransform resetTransform drawImage fillText strokeText setLineDash quadraticCurveTo bezierCurveTo'.split(' '))base[k]=noop;
w.HTMLCanvasElement.prototype.getContext=function(){if(this._c)return this._c;const c=this;const ctx=Object.create(base);ctx.canvas=c;ctx.putImageData=(img)=>{E.puts++;if(opt.capture)c._img=img};return c._c=ctx};
w.HTMLCanvasElement.prototype.toDataURL=()=>'data:image/png;base64,';
const real=performance.now.bind(performance);E.real=real;
const over={window:w,self:w,document:w.document,ResizeObserver:RO,IntersectionObserver:IO,
 requestAnimationFrame:cb=>{E.rafs.push(cb);return E.rafs.length},cancelAnimationFrame:noop,
 matchMedia:()=>({matches:false,addEventListener(){},addListener(){},removeEventListener(){}}),
 fetch:()=>Promise.reject(new Error('network disabled')),devicePixelRatio:1,
 performance:{now:()=>opt.manual?E.now+(opt.realcost?real()-E.t0:0):real(),timeOrigin:0}};
E.t0=real();
const def=(k,v)=>Object.defineProperty(globalThis,k,{value:v,writable:true,configurable:true,enumerable:false});
for(const [k,v] of Object.entries(over)){def(k,v);if(k!=='window'&&k!=='self'&&k!=='document')try{Object.defineProperty(w,k,{value:v,writable:true,configurable:true})}catch{}}
for(const k of Object.getOwnPropertyNames(w)){if(k in globalThis)continue;let v;try{v=w[k]}catch{continue}if(typeof v==='function'&&/^[a-z]/.test(k))v=v.bind(w);def(k,v)}
for(const k of ['addEventListener','removeEventListener','dispatchEvent','getComputedStyle','navigator','crypto']){let v=w[k];if(typeof v==='function')v=v.bind(w);def(k,v)}
const ce=console.error;console.error=(...a)=>E.errs.push(a.map(String).join(' ').slice(0,300));console.warn=noop;
process.on('uncaughtException',e=>E.errs.push('uncaught '+(e.stack||e).slice(0,400)));
process.on('unhandledRejection',e=>E.errs.push('unhandled '+String(e&&e.stack||e).slice(0,400)));
let names=null;
for(let b of scripts){const k=b.indexOf('var LzP244Ext');if(k>=0){names=exports.resolveNames(b);
// Expose the Library's own tile builder so previews come from exactly the same code path.
if(!opt.plain){const hook='return { reset, bind, attach, see, frame,';if(!b.includes(hook))throw new Error('app bundle layout not recognised: LPXPreview');
b=b.replace(hook,'return { __build: build, __dispose: dispose, reset, bind, attach, see, frame,');}
b=b.slice(0,k)+'globalThis.__X={ev:(c)=>eval(c)};'+b.slice(k);}vm.runInThisContext(b)}
if(!names)throw new Error('app bundle layout not recognised (no LzP244Ext anchor)');
E.names=names;
for(let i=0;i<300;i++){await exports.sleep(50);if(globalThis.__X&&__X.ev(names.qe+'.tiles.length'))break;}
E.ev=__X.ev;
E.api=()=>__X.ev('({'+Object.entries(names).map(([k,v])=>k+':'+v).join(',')+'})');
E.frame=async(dt=16.7)=>{E.now+=dt;E.t0=real();const r=E.rafs;E.rafs=[];for(const cb of r)cb(E.now);await new Promise(r=>setImmediate(r));};
return E;};

// Minified bundle names can change between releases, so find them through stable anchors.
exports.resolveNames=function(b){
const I='([A-Za-z_$][\\w$]*)';
const find=(what,re,from=0)=>{const r=new RegExp(re.replace(/@/g,I));const m=r.exec(from?b.slice(from):b);if(!m)throw new Error('app bundle layout not recognised: '+what);return m;};
const tail=Math.max(0,b.indexOf('var LzP244Ext')-3000000);
const n={};
n.QK=find('player factory','function @\\((\\w+),(\\w+),(\\w+),(\\w+),(\\w+)\\)\\{if\\(\\2\\.kind==="fx"\\)\\{let \\w+=new ',tail)[1];
n.qe=find('library state',',@=\\{cat:null,q:"",tiles:\\[\\]',tail)[1];
n.CK=find('visible list','@=\\(\\)=>\\[\\.\\.\\.[\\w$]+,\\.\\.\\.[\\w$]+\\]\\.filter\\(',tail)[1];
n.oE=find('category','isPx=\\w+=>PXset\\.has\\(\\w+\\),@=',tail)[1];
n.up=find('category list','function @\\(\\)\\{let \\w+=\\w+=>[\\w$]+\\(\\)\\.filter\\(\\w+=>[\\w$]+\\(\\w+\\)===\\w+\\)\\.length',tail)[1];
n.oh=find('grid','function @\\(\\)\\{let \\w+=[\\w$]+\\("#grid"\\),\\w+=[\\w$]+\\.q\\.trim',tail)[1];
n.mit=find('class skins','[,; ]@=\\[\\["rycerz",\\{build:"knight"',tail)[1];
n.wit=find('skins',',@=\\[\\["Leira",',tail)[1];
n.C2=find('core','\\}=@[,;]',b.indexOf('var{createFrame:'))[1];
n.oit=find('version','var @="\\d+\\.\\d+\\.\\d+[^"]*",LzHistoryI18n')[1];
const lm=/var ([A-Za-z_$][\w$]*)=[A-Za-z_$][\w$]*\(\);document\.documentElement\.lang=\1;/.exec(b.slice(tail));
E_lang=lm?lm[1]:null;
return n;};
var E_lang=null;exports.langVar=()=>E_lang;

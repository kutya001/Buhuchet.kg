'use strict';
// Текст из PDF без сторонних библиотек (v215): нужен загрузке файла года в «Производственный календарь». Читает файлы с текстовым слоем
// (Word, Tunduk, iLovePDF): объекты и потоки объектов, FlateDecode, шрифты с ToUnicode, вложенные формы. Скан без текста вернёт пустую строку.
const PDF_MAX=20*1024*1024;
const pdfLat=u=>{let s='';for(let i=0;i<u.length;i+=8192)s+=String.fromCharCode.apply(null,u.subarray(i,i+8192));return s};
// Предел на распакованный поток — против «бомбы» в файле: дальше поток не читается
async function pdfInflateSafe(u,max=30*1024*1024){const r=new Blob([u]).stream().pipeThrough(new DecompressionStream('deflate')).getReader(),P=[];let n=0;
  try{for(;;){const x=await r.read();if(x.done)break;n+=x.value.length;if(n>max)throw new Error('big');P.push(x.value)}}catch(e){if(e.message==='big'||!P.length)throw e}
  const o=new Uint8Array(n);let i=0;P.forEach(p=>{if(i+p.length<=n){o.set(p,i);i+=p.length}});return o}
async function pdfText(buf){const B=new Uint8Array(buf),s=pdfLat(B),O={};
  if(!/^\s*%PDF-/.test(s.slice(0,1024)))throw new Error('not pdf');if(/\/Encrypt\s+\d+\s+\d+\s+R/.test(s))throw new Error('locked');
  const re=/(\d+)\s+\d+\s+obj\b/g;let m;
  while((m=re.exec(s))){const id=+m[1],a=re.lastIndex,e0=s.indexOf('endobj',a),st=s.indexOf('stream',a);
    if(st>=0&&(e0<0||st<e0)&&s.slice(st-3,st)!=='end'){const d=s.slice(a,st);let b=st+6;if(s[b]==='\r')b++;if(s[b]==='\n')b++;const L=/\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(d);
      let e=L?b+ +L[1]:-1;if(e<0||!/^\s*endstream/.test(s.slice(e,e+20)))e=s.indexOf('endstream',b);if(e<0)break;O[id]={d,b,e};re.lastIndex=e}
    else{const e=e0<0?s.length:e0;O[id]={d:s.slice(a,e)};re.lastIndex=e}}
  const data=async o=>{if(!o||o.b==null)return null;if(o.u!==undefined)return o.u;const raw=B.subarray(o.b,o.e);if(!/\/Filter/.test(o.d))return o.u=raw;
    if(!/\/FlateDecode/.test(o.d)||/\/(DCT|JPX|CCITTFax|JBIG2|ASCII85|LZW)/.test(o.d))return o.u=null;try{return o.u=await pdfInflateSafe(raw)}catch(e){return o.u=null}};
  for(const id of Object.keys(O)){const o=O[id];if(!/\/Type\s*\/ObjStm/.test(o.d))continue;const u=await data(o);if(!u)continue;const t=pdfLat(u),n=+(/\/N\s+(\d+)/.exec(o.d)||[])[1],f=+(/\/First\s+(\d+)/.exec(o.d)||[])[1];
    const h=t.slice(0,f).trim().split(/\s+/).map(Number);for(let i=0;i<n;i++){const k=h[2*i],a=f+h[2*i+1],b=i+1<n?f+h[2*i+3]:t.length;if(!O[k])O[k]={d:t.slice(a,b)}}}
  const ref=x=>{const r=/^\s*(\d+)\s+\d+\s+R/.exec(x||'');return r?(O[+r[1]]||{d:''}):null};
  // Значение ключа словаря: ссылка, вложенный словарь или массив
  const key=(d,k)=>{const r=new RegExp('/'+k+'(?![A-Za-z0-9])\\s*').exec(d);if(!r)return '';const i=r.index+r[0].length;if(d.startsWith('<<',i)||d[i]==='['){const o=d[i]==='['?'[':'<<',c=o==='['?']':'>>';let n=0,j=i;for(;j<d.length;j++){if(d.startsWith(o,j)){n++;j+=o.length-1}else if(d.startsWith(c,j)){n--;j+=c.length-1;if(!n)break}}return d.slice(i,j+1)}
    return (/^(\d+\s+\d+\s+R|\/?[^\s/<>\[\]()]+)/.exec(d.slice(i))||[''])[0]};
  const dict=(d,k)=>{const v=key(d,k),r=ref(v);return r?r.d:v};
  const names=d=>{const R={};for(const x of d.matchAll(/\/([^\s/<>\[\]()]+)\s+(\d+)\s+\d+\s+R/g))R[x[1]]=+x[2];return R};
  const u16=h=>{let t='';for(let i=0;i+3<h.length;i+=4)t+=String.fromCharCode(parseInt(h.slice(i,i+4),16));return t};
  const F={};const font=async id=>{if(F[id])return F[id];const o=O[id]||{d:''},f=F[id]={w:/\/Type0/.test(o.d)||/Identity-H/.test(o.d)?2:1,m:null},tu=ref(key(o.d,'ToUnicode')),u=tu&&await data(tu);if(!u)return f;
    const t=pdfLat(u),M=f.m={};for(const bl of t.matchAll(/beginbfchar([\s\S]*?)endbfchar/g))for(const x of bl[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f\s]+)>/g))M[parseInt(x[1],16)]=u16(x[2].replace(/\s/g,''));
    for(const bl of t.matchAll(/beginbfrange([\s\S]*?)endbfrange/g))for(const x of bl[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(?:<([0-9A-Fa-f]+)>|\[([^\]]*)\])/g)){const a=parseInt(x[1],16),b=Math.min(parseInt(x[2],16),a+65535);
      if(x[3]){const p=x[3].slice(0,-4),l=parseInt(x[3].slice(-4),16);for(let c=a;c<=b;c++)M[c]=u16(p)+String.fromCharCode(l+c-a)}else [...x[4].matchAll(/<([0-9A-Fa-f]+)>/g)].forEach((y,i)=>{M[a+i]=u16(y[1])})}
    return f};
  let out='',ly=null;
  const run=async(u,res,depth)=>{if(!u||depth>6)return;const t=pdfLat(u),FN=names(dict(res,'Font')),XO=names(dict(res,'XObject'));let f=null,y=0,ctm=[1,0,0,1,0,0],Q=[],tm=[1,0,0,1,0,0],lead=0,st=[];
    const show=b=>{let x='';if(f&&f.w===2){for(let i=0;i+1<b.length;i+=2){const c=b.charCodeAt(i)*256+b.charCodeAt(i+1);x+=f.m?f.m[c]??'':''}}else for(let i=0;i<b.length;i++){const c=b.charCodeAt(i);x+=f&&f.m&&f.m[c]!=null?f.m[c]:String.fromCharCode(c)}
      if(!x)return;y=tm[5]*ctm[3]+ctm[5];if(ly!=null&&Math.abs(y-ly)>2.5)out+='\n';ly=y;out+=x};
    const T=/\((?:\\[\s\S]|[^\\()]|\((?:\\[\s\S]|[^\\()])*\))*\)|<<|>>|<[0-9A-Fa-f\s]*>|\[|\]|\/[^\s/<>\[\]()]*|[-+]?\d*\.?\d+|[A-Za-z'"*]+[01]?/g;let k;
    const str=x=>x[0]==='<'?(h=>{let r='';for(let i=0;i<h.length;i+=2)r+=String.fromCharCode(parseInt(h.substr(i,2).padEnd(2,'0'),16));return r})(x.slice(1,-1).replace(/\s/g,'')):x.slice(1,-1).replace(/\\(\r?\n|[0-7]{1,3}|[\s\S])/g,(q,c)=>/^[0-7]/.test(c)?String.fromCharCode(parseInt(c,8)&255):/^\r?\n$/.test(c)?'':({n:'\n',r:'\r',t:'\t',b:'\b',f:'\f'})[c]||c);
    const mv=(a,b)=>{tm=[tm[0],tm[1],tm[2],tm[3],tm[4]+a*tm[0]+b*tm[2],tm[5]+a*tm[1]+b*tm[3]]};
    while((k=T.exec(t))){const x=k[0],c=x[0];if(c==='('||c==='<'||c==='/'||c==='['||c===']'||c==='>'||/[-+.\d]/.test(c)){st.push(x);if(st.length>4000)st.splice(0,2000);continue}
      const n=i=>+st[st.length-i]||0;
      if(x==='BI'){const e=t.indexOf('EI',T.lastIndex);if(e>0)T.lastIndex=e+2}
      else if(x==='q')Q.push(ctm.slice());else if(x==='Q')ctm=Q.pop()||ctm;else if(x==='cm'){const [a,b,cc,d,e,g]=[6,5,4,3,2,1].map(n),C=ctm;ctm=[a*C[0]+b*C[2],a*C[1]+b*C[3],cc*C[0]+d*C[2],cc*C[1]+d*C[3],e*C[0]+g*C[2]+C[4],e*C[1]+g*C[3]+C[5]]}
      else if(x==='BT')tm=[1,0,0,1,0,0];else if(x==='Tf'){const id=FN[(st[st.length-2]||'').slice(1)];f=id?await font(id):null}
      else if(x==='Tm')tm=[6,5,4,3,2,1].map(n);else if(x==='Td')mv(n(2),n(1));else if(x==='TD'){lead=-n(1);mv(n(2),n(1))}else if(x==='TL')lead=n(1);else if(x==='T*')mv(0,-lead);
      else if(x==='Tj')show(str(st[st.length-1]||'()'));else if(x==="'"||x==='"'){mv(0,-lead);show(str(st[st.length-1]||'()'))}
      else if(x==='TJ')st.forEach(z=>{if(z[0]==='('||(z[0]==='<'&&z!=='<<'))show(str(z));else if(+z<-250)out+=' '});
      else if(x==='Do'){const o=O[XO[(st[st.length-1]||'').slice(1)]];if(o&&/\/Subtype\s*\/Form/.test(o.d))await run(await data(o),dict(o.d,'Resources')||res,depth+1)}
      st=[]}};
  const pages=[],seen=new Set(),walk=(o,res,n)=>{if(!o||seen.has(o)||n>40)return;seen.add(o);const r=dict(o.d,'Resources')||res;if(/\/Kids/.test(o.d)){for(const x of key(o.d,'Kids').matchAll(/(\d+)\s+\d+\s+R/g))walk(O[+x[1]],r,n+1)}else if(/\/Type\s*\/Page(?!s)/.test(o.d))pages.push([o,r])};
  const cat=Object.values(O).find(o=>/\/Type\s*\/Catalog/.test(o.d));if(cat)walk(ref(key(cat.d,'Pages')),'',0);if(!pages.length)Object.values(O).forEach(o=>{if(/\/Type\s*\/Page(?!s)/.test(o.d))pages.push([o,dict(o.d,'Resources')])});
  for(const [o,r] of pages.slice(0,60)){const v=key(o.d,'Contents');const ids=v[0]==='['?[...v.matchAll(/(\d+)\s+\d+\s+R/g)].map(x=>+x[1]):[+(/^\d+/.exec(v)||[0])[0]];const P=[];for(const i of ids){const u=await data(O[i]);if(u)P.push(u)}
    const u=new Uint8Array(P.reduce((a,x)=>a+x.length+1,0));let i=0;P.forEach(x=>{u.set(x,i);i+=x.length;u[i++]=10});ly=null;await run(u,r,0);out+='\n\f\n'}
  return out.replace(/\u00a0/g,' ').replace(/[ \t]+/g,' ')}

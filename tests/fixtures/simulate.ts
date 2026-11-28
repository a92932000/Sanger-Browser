// Minimal ABIF writer + trace simulator for testing core modules
export function mulberry(seed:number){return()=>{seed|=0;seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
export const comp:any={A:'T',T:'A',C:'G',G:'C'};
export const rc=(s:string)=>s.split('').reverse().map(c=>comp[c]||'N').join('');
export function randSeq(n:number,seed=1){const r=mulberry(seed);return Array.from({length:n},()=>'ACGT'[Math.floor(r()*4)]).join('')}
// bases: primary; sec: optional map idx->[base,frac]
export function makeAb1(bases:string, sec:Record<number,[string,number]>={}, opts:{step?:number,lead?:number,withPcon?:boolean,fwo?:string}={}):ArrayBuffer{
  const step=opts.step??12, lead=opts.lead??60, fwo=opts.fwo??'GATC';
  const n=bases.length, nt=lead+n*step+60;
  const ch:Record<string,Int16Array>={A:new Int16Array(nt),C:new Int16Array(nt),G:new Int16Array(nt),T:new Int16Array(nt)};
  const ploc=new Int16Array(n);
  const r=mulberry(7);
  for(let i=0;i<n;i++){
    const c=lead+i*step; ploc[i]=c;
    const amp=900+r()*200;
    const add=(b:string,a:number)=>{ if(!ch[b])return; for(let t=-6;t<=6;t++){ch[b][c+t]+=Math.round(a*Math.exp(-(t*t)/(2*2.2*2.2)))} };
    if(sec[i]){ add(bases[i],amp*(1-sec[i][1])); add(sec[i][0],amp*sec[i][1]); } else add(bases[i],amp);
  }
  const dyeOrder=fwo; // channel k -> dye fwo[k]
  const tags:{name:string,num:number,type:number,size:number,count:number,data:Uint8Array}[]=[];
  const i16=(a:Int16Array)=>{const u=new Uint8Array(a.length*2);const v=new DataView(u.buffer);a.forEach((x,i)=>v.setInt16(i*2,x,false));return u};
  tags.push({name:'FWO_',num:1,type:2,size:1,count:4,data:new TextEncoder().encode(dyeOrder)});
  for(let k=0;k<4;k++)tags.push({name:'DATA',num:9+k,type:4,size:2,count:nt,data:i16(ch[dyeOrder[k]])});
  const be=new TextEncoder().encode(bases);
  tags.push({name:'PBAS',num:1,type:2,size:1,count:n,data:be});
  tags.push({name:'PBAS',num:2,type:2,size:1,count:n,data:be});
  tags.push({name:'PLOC',num:1,type:4,size:2,count:n,data:i16(ploc)});
  if(opts.withPcon){tags.push({name:'PCON',num:1,type:1,size:1,count:n,data:new Uint8Array(n).fill(40)})}
  let off=128; const placed=tags.map(t=>{const inline=t.data.length<=4;const o=inline?0:off; if(!inline)off+=t.data.length+(t.data.length&1);return{...t,o,inline}});
  const dirOff=off; const total=dirOff+placed.length*28;
  const buf=new ArrayBuffer(total); const dv=new DataView(buf); const u8=new Uint8Array(buf);
  u8.set(new TextEncoder().encode('ABIF'),0); dv.setInt16(4,101,false);
  u8.set(new TextEncoder().encode('tdir'),6); dv.setInt32(10,1,false); dv.setInt16(14,1023,false); dv.setInt16(16,28,false);
  dv.setInt32(18,placed.length,false); dv.setInt32(22,placed.length*28,false); dv.setInt32(26,dirOff,false);
  placed.forEach((t,i)=>{const e=dirOff+i*28; u8.set(new TextEncoder().encode(t.name),e); dv.setInt32(e+4,t.num,false); dv.setInt16(e+8,t.type,false); dv.setInt16(e+10,t.size,false); dv.setInt32(e+12,t.count,false); dv.setInt32(e+16,t.data.length,false);
    if(t.inline){u8.set(t.data,e+20)} else {dv.setInt32(e+20,t.o,false); u8.set(t.data,t.o)}});
  return buf;
}

const fs=require('node:fs');
const vm=require('node:vm');
const filename=process.argv[2] || './public/vendor/codec.js';
const sandbox={module:{exports:{}},exports:{},Uint8Array,DataView,Math,Set,Map,Array,JSON,TextEncoder,TextDecoder};
vm.runInNewContext(fs.readFileSync(filename,'utf8'),sandbox,{filename});
const QRB=sandbox.module.exports;
const data=Uint8Array.from({length:12000},(_,i)=>(i*37+19)&255);
const meta={n:'test image.png',t:'image/png',s:data.length,h:'test'};
const container=QRB.packContainer(meta,data);
for (const loss of [0,0.1,0.3]) {
 const enc=new QRB.FountainEncoder(container,360,12345); const dec=new QRB.FountainDecoder();
 let dropped=0, seq=0;
 while(!dec.done && seq<enc.k+5000){
   if (((seq*17+3)%100)/100 >= loss) { const b=enc.frame(seq); const text=QRB.base45Encode(b); const unpack=QRB.unpackFrame(QRB.base45Decode(text)); dec.addFrame(unpack); }
   else dropped++;
   seq++;
 }
 if(!dec.done) throw new Error('decoder did not finish at loss='+loss+' k='+enc.k+' solved='+dec.solvedCount);
 const out=QRB.parseContainer(dec.getContainer());
 if(!out || out.meta.n!==meta.n || out.data.length!==data.length || out.data.some((v,i)=>v!==data[i])) throw new Error('roundtrip mismatch '+loss);
 console.log(JSON.stringify({loss,frames:seq,dropped,k:enc.k,bytes:out.data.length,ok:true}));
}

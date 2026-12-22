// Película «agentes»: una instrucción, los pasos del agente en vivo,
// tres agentes a la vez, el plan que avanza solo y el ícono que se arma con
// los píxeles del trabajo. Todo es canvas 2D, función del tiempo: el mismo
// segundo da siempre el mismo cuadro.
//
// La interfaz sigue las capturas en español de Claupet (docs/capturas/readme/es).
// El proyecto, las tareas y las cifras son de ejemplo. Los agentes van por su
// nombre, sin logos de terceros.

const par=new URLSearchParams(location.search),W=Number(par.get('w'))||1280,H=W*9/16,MUESTRAS=Number(par.get('multi'))||1

// ---- Contenido ---------------------------------------------------------------
const ES={
 placeholder:'Escriba a Claude Code…',instruccion:'Agrega validación al formulario de registro',
 leyo:'Leyó',busco:'Buscó',edito:'Editó',ejecuto:'Ejecutó',sinCommit:'1 sin commit',envia:'Intro envía',
 sesiones:['Corrige el redondeo del total','Agrega un aviso de cookies','Agrega validación al formulario'],
 enVivo:'Cada paso, en vivo.',plan:'El plan se actualiza solo.',proyecto:'Notas 2.0',
 columnas:['Por hacer','En curso','Revisión','Hecho'],
 lema:brief.lema||'Un solo lugar para todos sus agentes de IA.',
 tareas:{c:'Validar el registro',x:'Acelerar la búsqueda',g:'Notas sin conexión',n:'Notas de la versión',d:'Modelo de datos'},
 pedidos:['Agrega validación al registro','Acelera la búsqueda de notas','Sincroniza sin conexión'],
}
const EN={
 placeholder:'Write to Claude Code…',instruccion:'Add validation to the sign-up form',
 leyo:'Read',busco:'Searched',edito:'Edited',ejecuto:'Ran',sinCommit:'1 uncommitted',envia:'Enter sends',
 sesiones:['Fix the total rounding','Add a cookie banner','Add validation to the sign-up form'],
 enVivo:'Every step, live.',plan:'The plan updates itself.',proyecto:'Notes 2.0',
 columnas:['To do','In progress','Review','Done'],
 lema:brief.lema||'One home for all your AI coding agents.',
 tareas:{c:'Sign-up validation',x:'Faster search',g:'Offline notes',n:'Release notes',d:'Data model'},
 pedidos:['Add sign-up validation','Speed up note search','Sync notes offline'],
}
const TX=brief.idioma==='en'?EN:ES
const REPO='notas-app'
const AGENTES=[
 {id:'c',letra:'C',nombre:'Claude Code',color:'#c98468',rama:'feat/registro',pasos:[
  ['leyo','RegisterForm.tsx'],['busco','isValidEmail'],['edito','validation.ts','+6'],['ejecuto','npm test']],
  codigo:['+const EMAIL = /^[^\\s@]+@[^\\s@]+$/;','+','+export function isValidEmail(v) {','+  return EMAIL.test(v.trim());','+}']},
 {id:'x',letra:'X',nombre:'Codex',color:'#3f7fe0',rama:'feat/busqueda',pasos:[
  ['leyo','search.ts'],['busco','indexNotes'],['edito','index.ts','+4','-1'],['ejecuto','npm run bench']],
  codigo:['-  return notes.filter(match);','+  const hits = index.get(term);','+  if (!hits) return [];','+  return hits.map(byId)','+    .sort(byScore);']},
 {id:'g',letra:'G',nombre:'Gemini',color:'#7a5cf0',rama:'feat/sync',pasos:[
  ['leyo','sync.ts'],['busco','onReconnect'],['edito','queue.ts','+5'],['ejecuto','npm test']],
  codigo:['+export async function flush() {','+  for (const op of queue) {','+    await push(op);','+  }','+}']},
]
const DIFF1=[' export function isEmpty(value: string): boolean {','   return value.trim().length === 0;',' }','+','+const EMAIL = /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/;','+','+export function isValidEmail(value: string): boolean {','+  return EMAIL.test(value.trim());','+}']
const DIFF2=['-  if (isEmpty(email)) return;','-  if (isEmpty(password)) return;',"+  if (!isValidEmail(email)) return setError('email');","+  if (password.length < 8) return setError('password');",'+  setError(null);']

// ---- Colores de la app -------------------------------------------------------
const FONDO='#141311',VENTANA='#1e1e1c',PANEL='#262624',BORDE='#3a3a37',ELEGIDO='#3a3a37',ENTRADA='#2f2f2c'
const TEXTO='#f3efe9',SUAVE='#a8a39b',TENUE='#77736c',ACENTO=brief.acento,CREMA='#f4e3d3'
const MAS='#4cc26e',MENOS='#f0655c',FMAS='#233624',FMENOS='#402523'

// ---- Tiempo ------------------------------------------------------------------
const {sin,cos,PI,min,max,floor,round,exp}=Math,TAU=PI*2
const cl=x=>min(1,max(0,x)),u=(t,a,b)=>cl((t-a)/(b-a)),mix=(a,b,k)=>a+(b-a)*k
const o=(t,a,b)=>1-(1-u(t,a,b))**4,s=(t,a,b)=>{const v=u(t,a,b);return v*v*(3-2*v)}
const io=(t,a,b)=>{const v=u(t,a,b);return v<.5?16*v**5:1-16*(1-v)**5}
const io3=(t,a,b)=>{const v=u(t,a,b);return v<.5?4*v**3:1-4*(1-v)**3}
const muelle=(t,a,d=.6)=>{const x=(t-a)/d;return x<=0?0:1-exp(-6.2*x)*cos(8.2*x)}
let semilla=2749;const azar=()=>((semilla=semilla*16807%2147483647)/2147483647)

// ---- Lienzos y tipografías ---------------------------------------------------
const lienzo=(w,h)=>Object.assign(document.createElement('canvas'),{width:w,height:h})
const cuadro=lienzo(W,H),c=cuadro.getContext('2d',{alpha:false}),out=lienzo(W,H),f=out.getContext('2d',{alpha:false})
await Promise.all([document.fonts.load('500 20px Mono'),document.fonts.load('700 20px Mono'),document.fonts.load('500 34px I'),document.fonts.load('700 46px I')])

function letra(str,x,y,tam,col=TEXTO,{peso=500,al='left',ls=-.014,mono=false}={}){
 c.fillStyle=col;c.textAlign=al;c.textBaseline='alphabetic'
 c.font=`${peso} ${tam}px ${mono?'Mono':'I'}`;c.letterSpacing=(mono?0:ls*tam)+'px'
 c.fillText(str,x,y)
}
function ancho(str,tam,{peso=500,ls=-.014,mono=false}={}){
 c.font=`${peso} ${tam}px ${mono?'Mono':'I'}`;c.letterSpacing=(mono?0:ls*tam)+'px';return c.measureText(str).width
}
function caja(x,y,w,h,r,col,borde){
 c.beginPath();c.roundRect(x,y,w,h,r);if(col){c.fillStyle=col;c.fill()}
 if(borde){c.strokeStyle=borde;c.lineWidth=1;c.stroke()}
}
function circulo(x,y,r,col){c.beginPath();c.arc(x,y,r,0,TAU);c.fillStyle=col;c.fill()}
function resplandor(x,y,r,col,a){
 if(a<=0)return
 const g=c.createRadialGradient(x,y,0,x,y,r);g.addColorStop(0,col);g.addColorStop(1,col+'00')
 c.save();c.globalAlpha*=a;c.fillStyle=g;c.fillRect(x-r,y-r,r*2,r*2);c.restore()
}
const con=(alfa,fn)=>{if(alfa<=0)return;c.save();c.globalAlpha*=min(1,alfa);fn();c.restore()}
function sombra(x,y,w,h,r,col,desenfoque,a){
 c.save();c.shadowColor=`rgba(0,0,0,${a})`;c.shadowBlur=desenfoque*W/1920;c.shadowOffsetY=desenfoque*.35*W/1920;caja(x,y,w,h,r,col);c.restore()
}
// Pantalla: 1920 x 1080. Cámara: (cx, cy) de la app en el centro, con zoom z.
const pantalla=()=>c.setTransform(W/1920,0,0,W/1920,0,0)
function camara({x,y,z}){pantalla();c.translate(960,540);c.scale(z,z);c.translate(-x,-y)}

function avatar(a,x,y,r){circulo(x,y,r,a.color);letra(a.letra,x,y+r*.36,r*1.02,'#fff',{peso:700,al:'center'})}
// Un paso: gira mientras trabaja y termina en una marca.
function marcaPaso(x,y,r,t,t0){
 const listo=o(t,t0+.16,t0+.34)
 c.lineCap='round';c.lineJoin='round'
 if(listo<1)con(1-listo,()=>{c.beginPath();c.arc(x,y,r*.8,t*14,t*14+4.2);c.strokeStyle=ACENTO;c.lineWidth=r*.3;c.stroke()})
 if(listo>0){c.beginPath();c.moveTo(x-r*.75,y+r*.02);c.lineTo(x-r*.2,y+r*.55)
  if(listo>.3)c.lineTo(mix(x-r*.2,x+r*.8,(listo-.3)/.7),mix(y+r*.55,y-r*.6,(listo-.3)/.7))
  c.strokeStyle='#b9c7b4';c.lineWidth=r*.28;c.stroke()}
}
function lineaCodigo(str,x,y,w,alto,tam,t,t0,dur=.16){
 const p=u(t,t0,t0+dur);if(p<=0)return
 const signo=str[0],mas=signo==='+',menos=signo==='-'
 if(mas||menos){c.fillStyle=mas?FMAS:FMENOS;c.fillRect(x,y,w*o(t,t0,t0+dur*.8),alto)}
 const base=y+alto*.72
 if(mas||menos)letra(signo,x+tam*.7,base,tam,mas?MAS:MENOS,{peso:700,mono:true})
 letra(str.slice(1,1+Math.ceil((str.length-1)*p)),x+tam*1.35,base,tam,mas||menos?TEXTO:'#bdb8b0',{peso:mas||menos?700:500,mono:true})
}

// ---- 1 y 2. La consola: instrucción y pasos ----------------------------------
const ENVIA=1.92,CORTE=4.35
const TECLEO=[.34,1.62]
function camaraConsola(t){
 const cerca={x:mix(478,512,s(t,0,1.9)),y:754,z:mix(4.15,3.95,u(t,0,1.92))}
 const entera={x:640,y:400,z:1.27},codigo={x:716,y:mix(262,276,u(t,3,3.6)),z:2.2},codigo2={x:716,y:470,z:2.2}
 const m=(a,b,k)=>({x:mix(a.x,b.x,k),y:mix(a.y,b.y,k),z:exp(mix(Math.log(a.z),Math.log(b.z),k))})
 let k=m(cerca,entera,1-(1-u(t,ENVIA,2.62))**3)
 k=m(k,codigo,io3(t,2.62,3.3))
 return m(k,codigo2,io3(t,3.48,3.98))
}
function filaPaso(verbo,dato,y,t,t0,mas,menos){
 const a=o(t,t0,t0+.2);if(a<=0)return
 con(a,()=>{
  const d=(1-a)*8
  marcaPaso(309,y-4+d,5,t,t0)
  letra(verbo,325,y+d,14.5,SUAVE)
  letra(dato,325+ancho(verbo,14.5)+9,y+d,13,TEXTO,{peso:700,mono:true})
  let x=1246
  for(const [v,col] of [[menos,MENOS],[mas,MAS]])if(v){letra(v,x,y+d,12.5,col,{peso:700,mono:true,al:'right'});x-=ancho(v,12.5,{peso:700,mono:true})+9}
 })
}
function sesion(y,titulo,elegida,vivo,t){
 if(elegida)caja(10,y-20,270,34,9,ELEGIDO)
 circulo(28,y-4,3.6,vivo?ACENTO:TENUE)
 c.save();c.beginPath();c.rect(44,y-20,206,34);c.clip();letra(titulo,47,y+1,14.5);c.restore()
 if(vivo)con(.55+.45*sin(t*7+y),()=>circulo(267,y-5,3.4,ACENTO))
}
// Con `vista`, dibuja la consola con esa cámara sobre lo que ya hay.
function consola(t,vista){
 pantalla()
 if(!vista){c.fillStyle=FONDO;c.fillRect(0,0,1920,1080);resplandor(960,1000,1100,ACENTO,.1)}
 camara(vista||camaraConsola(t))
 if(!vista){sombra(0,0,1280,800,14,VENTANA,90,.6);caja(0,0,1280,800,14,VENTANA,BORDE)}
 // Barra lateral
 letra('api-notas',35,34,12.5,SUAVE,{peso:700,mono:true});letra('fix/total',37,56,12,TENUE,{peso:700,mono:true});letra('· '+TX.sinCommit,108,56,12.5,TENUE)
 sesion(90,TX.sesiones[0],false,true,t)
 letra(REPO,35,126,12.5,SUAVE,{peso:700,mono:true});letra('feat/registro',37,148,12,TENUE,{peso:700,mono:true});letra('· '+TX.sinCommit,138,148,12.5,TENUE)
 sesion(182,TX.sesiones[1],false,true,t);sesion(217,TX.sesiones[2],true,t>ENVIA,t)
 // Panel
 if(!vista)caja(280,10,990,780,12,PANEL,BORDE)
 letra(REPO,300,38,13.5,TEXTO,{peso:700,mono:true});letra('/',300+ancho(REPO,13.5,{peso:700,mono:true})+9,38,13.5,TENUE,{mono:true})
 letra('feat/registro',300+ancho(REPO,13.5,{peso:700,mono:true})+27,38,13.5,SUAVE,{peso:700,mono:true})
 // Pasos en vivo
 con(o(t,2.2,2.5),()=>{letra('›',303,85,16,ACENTO,{peso:700});c.fillStyle=BORDE;c.fillRect(301,100,948,1)})
 filaPaso(TX.leyo,'RegisterForm.tsx',127,t,2.4);filaPaso(TX.busco,'isEmpty|isValidEmail',159,t,2.64);filaPaso(TX.edito,'validation.ts',191,t,2.88,'+6')
 con(o(t,2.94,3.08),()=>{caja(321,201,928,192,9,VENTANA);c.save();c.beginPath();c.roundRect(321,201,928,192,9);c.clip()
  DIFF1.forEach((l,i)=>lineaCodigo(l,321,207+i*20,928,20,12.4,t,i<3?2.96:3+(i-3)*.09));c.restore()})
 filaPaso(TX.edito,'RegisterForm.tsx',421,t,3.6,'+3','-2')
 con(o(t,3.64,3.78),()=>{caja(321,432,928,112,9,VENTANA);c.save();c.beginPath();c.roundRect(321,432,928,112,9);c.clip()
  DIFF2.forEach((l,i)=>lineaCodigo(l,321,438+i*20,928,20,12.4,t,3.68+i*.085));c.restore()})
 filaPaso(TX.ejecuto,'npm test -- RegisterForm',571,t,4.14)
 // La barra donde se escribe
 const foco=1-o(t,ENVIA,2.2),golpe=t>ENVIA?exp(-9*(t-ENVIA)):0
 if(foco>0){c.save();c.shadowColor=ACENTO;c.shadowBlur=(46+26*golpe)*W/1920;con(foco*(.75+.12*sin(t*5)),()=>caja(293,733,964,44,12,null,ACENTO));c.restore()}
 caja(293,733,964,44,12,ENTRADA,BORDE)
 con(foco,()=>{c.beginPath();c.roundRect(293,733,964,44,12);c.strokeStyle=ACENTO;c.lineWidth=.9;c.stroke()})
 letra(TX.envia,1161,759,12,TENUE);letra('↑',1236,760,15,t>ENVIA?SUAVE:ACENTO,{peso:600,al:'center'})
 letra('Opus 5.5',1048,759,12.5,SUAVE);circulo(972,755,3,'#b9d3a8');letra('Personal',981,759,12.5,SUAVE)
 const n=floor(TX.instruccion.length*u(t,...TECLEO)+.0001)
 if(n===0||t>2.3)con(t>2.3?o(t,2.3,2.6):1,()=>letra(TX.placeholder,308,760,14.5,TENUE))
 // Al enviar, la instrucción sube y pasa a ser el mensaje.
 const sube=io3(t,ENVIA+.04,2.56),x=mix(308,325,sube),y=mix(760,85,sube)
 if(n>0)letra(TX.instruccion.slice(0,n),x,y,14.5,TEXTO,{peso:round(mix(500,620,sube))})
 if(t<ENVIA&&(t>TECLEO[0]&&t<TECLEO[1]||floor(t*3.4)%2===0)){c.fillStyle=ACENTO;c.fillRect(308+(n?ancho(TX.instruccion.slice(0,n),14.5)+1.5:-1),746,1.6,18)}
}

// ---- 3. Tres agentes a la vez --------------------------------------------------
const PW=548,PH=742,PX=[102,686,1270],PY=236
const LLEGA=[4.35,4.62,4.8]
const TARJETA={w:352,h:112}
const COL={x:i=>142+i*417,y:250,w:385,h:690}
const ranura=(col,fila)=>({x:COL.x(col)+16.5,y:COL.y+74+fila*122})
function panelAgente(a,i,t,w,h,detalle){
 const rx=22
 sombra(0,0,w,h,rx,PANEL,60,.5);caja(0,0,w,h,rx,PANEL,BORDE)
 c.save();c.beginPath();c.roundRect(0,0,w,h,rx);c.clip()
 con(detalle,()=>{
  resplandor(60,0,380,a.color,.2)
  avatar(a,58,64,28);letra(a.nombre,102,60,35,TEXTO,{peso:680,ls:-.03})
  letra(a.rama,103,90,20,SUAVE,{mono:true})
  con(.5+.5*sin(t*8+i*2),()=>circulo(w-42,60,8,ACENTO))
  c.fillStyle=BORDE;c.fillRect(30,122,w-60,1.5)
  letra('›',32,167,27,ACENTO,{peso:700});letra(TX.pedidos[i],56,166,25,TEXTO,{peso:620})
  const t0=LLEGA[i]+.2
  a.pasos.forEach(([v,d,mas,menos],j)=>{
   const tj=t0+[0,.17,.34,1.15][j],y=[222,272,322,636][j],k=o(t,tj,tj+.2)
   con(k,()=>{const dy=(1-k)*14
    marcaPaso(43,y-8+dy,9.5,t,tj);letra(TX[v],70,y+dy,25,SUAVE)
    letra(d,70+ancho(TX[v],25)+13,y+dy,23,TEXTO,{peso:700,mono:true})
    let x=w-32;for(const [val,col] of [[menos,MENOS],[mas,MAS]])if(val){letra(val,x,y+dy,22,col,{peso:700,mono:true,al:'right'});x-=ancho(val,22,{peso:700,mono:true})+12}
   })
  })
  con(o(t,t0+.4,t0+.55),()=>{
   caja(30,346,w-60,238,14,VENTANA);c.save();c.beginPath();c.roundRect(30,346,w-60,238,14);c.clip()
   a.codigo.forEach((l,j)=>lineaCodigo(l,30,360+j*42,w-60,42,20.5,t,t0+.46+j*.12,.2));c.restore()
  })
 })
 c.restore()
}
function tarjeta(a,titulo,hecho,w,h,alfa){
 con(alfa,()=>{
  const tono=hecho>.5?'#6aa0e8':a.color
  c.fillStyle=tono;c.beginPath();c.roundRect(12,18,5,h-36,3);c.fill()
  letra(titulo,34,48,27,hecho>.5?SUAVE:TEXTO,{peso:600,ls:-.02})
  if(hecho>0){c.fillStyle=SUAVE;c.fillRect(34,39,ancho(titulo,27,{peso:600,ls:-.02})*hecho,2.4)}
  letra(a.nombre,34,83,22,TENUE)
  avatar(a,w-34,h-32,17)
  if(hecho>0){c.save();c.translate(w-74,h-32);c.scale(hecho,hecho);circulo(0,0,15,'#2e6d36');c.beginPath();c.moveTo(-6,0);c.lineTo(-1.5,5);c.lineTo(7,-5);c.strokeStyle='#d9f2dd';c.lineWidth=3.2;c.lineCap='round';c.lineJoin='round';c.stroke();c.restore()}
 })
}
function titular(str,t,a,b,x,y,tam,al='center'){
 const palabras=str.split(' ');c.save();let w=ancho(str,tam,{peso:680,ls:-.04}),px=al==='center'?x-w/2:x
 palabras.forEach((p,i)=>{const k=o(t,a+i*.07,a+i*.07+.42),sal=1-s(t,b-.2,b)
  con(k*sal,()=>letra(p,px,y+(1-k)*42,tam,TEXTO,{peso:680,ls:-.04}))
  px+=ancho(p+' ',tam,{peso:680,ls:-.04})})
 c.restore()
}

// ---- 4. El plan ----------------------------------------------------------------
// Cada tarea: [segundo, columna, fila]. El avance es el de las tareas hechas.
const RUTAS={
 c:[[6.55,1,0],[7.2,2,0],[7.68,3,1]],
 x:[[6.55,1,1],[7.44,2,1],[7.92,3,2]],
 g:[[6.55,1,2],[7.68,2,2],[8.16,3,3]],
 n:[[6.55,0,0],[7.8,1,0],[8.1,2,0],[8.4,3,4]],
 d:[[6.55,3,0]],
}
const HECHAS=[7.68,7.92,8.16,8.4]
const SALTO=.3
function lugar(id,t){
 const r=RUTAS[id];let p=ranura(r[0][1],r[0][2]),alza=0
 for(let i=1;i<r.length;i++){const k=io(t,r[i][0]-SALTO,r[i][0]+.04);if(k<=0)break
  const q=ranura(r[i][1],r[i][2]);p={x:mix(p.x,q.x,k),y:mix(p.y,q.y,k)};alza=sin(PI*k)}
 const ultimo=r[r.length-1],hecho=ultimo[1]===3?(r.length===1?1:o(t,ultimo[0],ultimo[0]+.25)):0
 return {...p,alza,hecho}
}
function tablero(t){
 const a=o(t,6.35,6.8)
 con(a,()=>{
  for(let i=0;i<4;i++){
   const y=COL.y+(1-o(t,6.35+i*.05,6.85+i*.05))*60
   caja(COL.x(i),y,COL.w,COL.h,20,'#22221f',BORDE)
   circulo(COL.x(i)+34,y+38,8,[TENUE,ACENTO,'#d8b45c','#4cc26e'][i])
   letra(TX.columnas[i],COL.x(i)+54,y+47,27,SUAVE,{peso:600})
   const cuenta=Object.values(RUTAS).filter(r=>{let col=r[0][1];for(const p of r)if(t>=p[0]-.1)col=p[1];return col===i}).length
   letra(String(cuenta),COL.x(i)+COL.w-28,y+47,25,TENUE,{al:'right',peso:600})
  }
  // Avance del plan
  let pct=20;for(const h of HECHAS)pct+=20*o(t,h,h+.26)
  const x=1698,y=148,r=58
  c.lineCap='round';c.lineWidth=11;c.beginPath();c.arc(x,y,r,0,TAU);c.strokeStyle='#33332f';c.stroke()
  c.beginPath();c.arc(x,y,r,-PI/2,-PI/2+TAU*pct/100);c.strokeStyle=pct>99.5?'#4cc26e':ACENTO;c.stroke()
  letra(String(round(pct)),x,y+13,37,TEXTO,{peso:680,al:'center'})
  letra(TX.proyecto,x-86,y+12,36,SUAVE,{peso:600,al:'right'})
 })
 titular(TX.plan,t,6.72,9.2,142,170,80,'left')
}

function agentes(t){
 pantalla();c.fillStyle=FONDO;c.fillRect(0,0,1920,1080)
 resplandor(960,1150,1200,ACENTO,.12)
 const sale=io(t,8.72,9.2)
 c.save();c.globalAlpha=1-s(t,8.8,9.14);c.translate(960,540);c.scale(1-.1*sale,1-.1*sale);c.translate(-960,-540)
 if(t>6.3)tablero(t)
 titular(TX.enVivo,t,4.92,6.5,960,158,92)
 // La tarea ya hecha y la que espera
 for(const [id,ag] of [['d',AGENTES[1]],['n',AGENTES[0]]]){
  const k=o(t,6.62,7);if(k<=0)continue
  const l=lugar(id,t);c.save();c.globalAlpha*=k;c.translate(l.x,l.y-8*l.alza)
  sombra(0,0,TARJETA.w,TARJETA.h,14,PANEL,18+40*l.alza,.35);caja(0,0,TARJETA.w,TARJETA.h,14,PANEL,BORDE)
  tarjeta(ag,TX.tareas[id],l.hecho,TARJETA.w,TARJETA.h,1);c.restore()
 }
 AGENTES.forEach((a,i)=>{
  const encoge=io(t,6.32+i*.06,6.9+i*.06),l=lugar(a.id,t)
  let r={x:PX[i],y:PY,w:PW,h:PH}
  if(i===0){ // El panel de la consola se achica hasta ser el primero de los tres.
   const k=o(t,CORTE-.04,4.95),z=2.2,ini={x:960+(280-716)*z,y:540+(10-470)*z,w:990*z,h:780*z}
   r={x:mix(ini.x,r.x,k),y:mix(ini.y,r.y,k),w:mix(ini.w,r.w,k),h:mix(ini.h,r.h,k)}
  }else{const k=muelle(t,LLEGA[i]-.12,.62);if(t<LLEGA[i]-.12)return;r.x+=(1-k)*760;r.y+=(1-k)*60}
  r={x:mix(r.x,l.x,encoge),y:mix(r.y,l.y-8*l.alza,encoge),w:mix(r.w,TARJETA.w,encoge),h:mix(r.h,TARJETA.h,encoge)}
  const queda=i===0?1-s(t,4.36,4.58):0
  c.save();c.translate(r.x,r.y)
  if(encoge<.999)panelAgente(a,i,t,r.w,r.h,(1-s(encoge,.05,.4))*(i?1:s(t,4.52,4.74)))
  else{sombra(0,0,r.w,r.h,14,PANEL,18+40*l.alza,.35);caja(0,0,r.w,r.h,14,PANEL,BORDE)}
  tarjeta(a,TX.tareas[a.id],l.hecho,r.w,r.h,s(encoge,.4,.8))
  // El código de la consola se va mientras su panel se achica.
  if(queda>0){c.beginPath();c.roundRect(0,0,r.w,r.h,22);c.clip();c.globalAlpha*=queda
   const z=r.w/990;consola(t,{z,x:280+(960-r.x)/z,y:10+(540-r.y)/z})}
  c.restore()
 })
 c.restore()
}

// ---- 5. El ícono se arma con los píxeles del trabajo ---------------------------
// Con logo en la marca, los píxeles salen de él y al final queda el logo nítido.
// Sin logo: el ícono de Claupet si la marca es Claupet, o la inicial de la marca.
const CLAUPET=['.aaaaaaa.','aaaaaaaaa','aacccccaa','aacococaa','.accccca.','.aaaaaaa.','..bbbbb..','..bbbbb..']
const TINTA={a:ACENTO,c:CREMA,o:'#1f1e1d',b:'#b4532f'}
const LADO=14
function cuadricula(pintar){
 const m=lienzo(LADO*8,LADO*8),g=m.getContext('2d',{willReadFrequently:true});pintar(g,LADO*8)
 const datos=g.getImageData(0,0,m.width,m.height).data,celdas=[]
 for(let y=0;y<LADO;y++)for(let x=0;x<LADO;x++){
  let r=0,v=0,a=0,z=0
  for(let j=0;j<8;j++)for(let i=0;i<8;i++){const p=((y*8+j)*m.width+x*8+i)*4,q=datos[p+3];r+=datos[p]*q;v+=datos[p+1]*q;a+=datos[p+2]*q;z+=q}
  if(z>255*64*.4)celdas.push({x,y,color:`rgb(${round(r/z)},${round(v/z)},${round(a/z)})`})
 }
 return celdas
}
function icono(){
 if(logoMarca)return {columnas:LADO,filas:LADO,celdas:cuadricula((g,n)=>{
  const k=min(n/logoMarca.naturalWidth,n/logoMarca.naturalHeight),w=logoMarca.naturalWidth*k,h=logoMarca.naturalHeight*k
  g.drawImage(logoMarca,(n-w)/2,(n-h)/2,w,h)})}
 if(brief.brand.toLowerCase()==='claupet')return {columnas:9,filas:8,celdas:CLAUPET.flatMap((fila,y)=>[...fila].flatMap((k,x)=>k==='.'?[]:[{x,y,color:TINTA[k],ojo:k==='o'}]))}
 return {columnas:LADO,filas:LADO,celdas:cuadricula((g,n)=>{
  g.fillStyle=ACENTO;g.font=`800 ${n*1.25}px I`;g.textAlign='center'
  const inicial=[...brief.brand.trim()][0].toUpperCase(),m=g.measureText(inicial)
  g.fillText(inicial,n/2,(n+m.actualBoundingBoxAscent-m.actualBoundingBoxDescent)/2)})}
}
const ICONO=icono(),ESCALA=9/ICONO.columnas,pixeles=ICONO.celdas
pixeles.forEach((p,i)=>{
 // Sale de una línea de alguna tarjeta terminada.
 const l=ranura(3,i%5);p.x0=l.x+20+azar()*300;p.y0=l.y+20+azar()*76;p.w0=26+azar()*90
 p.col0=[MAS,ACENTO,'#3f7fe0','#7a5cf0',SUAVE][floor(azar()*5)]
 p.t0=8.86+(1-p.y/(ICONO.filas-1))*.595+azar()*.16;p.giro=(azar()-.5)*3;p.curva=(azar()-.5)*420
})
const ARMA=10.32
function cierre(t){
 pantalla()
 if(t>9.14){c.fillStyle=FONDO;c.fillRect(0,0,1920,1080)}
 const calor=s(t,9,10.3);resplandor(960,500,mix(500,900,calor)+18*sin(t*2.4),ACENTO,.2*calor)
 // Del centro al lugar junto al nombre
 const lado=io3(t,10.42,10.96),marca=brief.brand,tipo=brief.producto?' '+brief.producto:''
 const mide=n=>[ancho(marca,n,{peso:740,ls:-.05}),tipo?ancho(tipo,n,{peso:430,ls:-.05}):0],celda1=19,hueco=44
 const libre=mide(138),tam=min(138,138*1420/(libre[0]+libre[1])),[wm,wt]=mide(tam)
 const total=celda1*9+hueco+wm+wt,x1=960-total/2
 const golpe=t>ARMA?exp(-8*(t-ARMA))*sin((t-ARMA)*22):0
 const celda=mix(50,celda1,lado)*(1+.05*golpe)*ESCALA,cx=mix(960,x1+celda1*4.5,lado),cy=mix(520,466,lado)
 const guino=1-(s(t,11.62,11.68)-s(t,11.74,11.82))
 for(const p of pixeles){
  if(t<p.t0||logoMarca&&t>ARMA+.12)continue
  const k=io(t,p.t0,p.t0+.8),tx=cx+(p.x-ICONO.columnas/2)*celda,ty=cy+(p.y-ICONO.filas/2)*celda
  const x=mix(p.x0,tx,k)+sin(PI*k)*p.curva*.4,y=mix(p.y0,ty,k)-sin(PI*k)*Math.abs(p.curva)*.45
  const junta=k===1?1.6:.6,w=mix(p.w0,celda+junta,s(k,.15,.85)),h=mix(6,celda+junta,s(k,.15,.85))
  c.save();c.globalAlpha=o(t,p.t0,p.t0+.12);c.translate(x+w/2,y+h/2);c.rotate(p.giro*(1-k)*sin(PI*min(1,k*1.2)))
  if(p.ojo&&k===1){c.fillStyle=CREMA;c.fillRect(-w/2,-h/2,w,h);c.fillStyle=TINTA.o;c.fillRect(-w/2,-h/2*guino,w,h*guino)}
  else{c.fillStyle=k<.45?p.col0:p.color;c.fillRect(-w/2,-h/2,w,h)}
  c.restore()
 }
 // El logo nítido reemplaza a sus píxeles.
 if(logoMarca)con(s(t,ARMA,ARMA+.12),()=>{
  const n=celda*LADO,k=min(n/logoMarca.naturalWidth,n/logoMarca.naturalHeight),w=logoMarca.naturalWidth*k,h=logoMarca.naturalHeight*k
  c.drawImage(logoMarca,cx-w/2,cy-h/2,w,h)})
 if(t>10.78){
  const x=x1+celda1*9+hueco
  c.save();c.beginPath();c.rect(x-14,300,(wm+wt+60)*io3(t,10.76,11.2),330);c.clip()
  const d=(1-o(t,10.78,11.3))*-60
  letra(marca,x+d,512,tam,TEXTO,{peso:740,ls:-.05});if(tipo)letra(tipo,x+wm+d,512,tam,SUAVE,{peso:430,ls:-.05});c.restore()
 }
 const k=o(t,11.04,11.5);con(k,()=>letra(TX.lema,960,672+(1-k)*24,54,TEXTO,{peso:520,al:'center',ls:-.025}))
 const j=brief.apoyo?o(t,11.3,11.75):0;con(j,()=>letra(brief.apoyo,960,752+(1-j)*18,29,SUAVE,{al:'center',mono:true}))
}

// ---- Cuadro -------------------------------------------------------------------
const grano=lienzo(512,512),gg=grano.getContext('2d'),gp=gg.createImageData(512,512)
for(let i=0;i<gp.data.length;i+=4){const v=azar()*255;gp.data.set([v,v,v,9],i)}
gg.putImageData(gp,0,0)
const trama=f.createPattern(grano,'repeat')
function render(t){
 if(t<CORTE-.04)consola(t)
 else if(t<9.14)agentes(t)
 if(t>=8.84)cierre(t)
}
window.draw=(t,codificar=true)=>{
 const n=t>11.9?1:MUESTRAS
 for(let i=0;i<n;i++){
  c.save();render(max(0,t+.9*((i+.5)/n-.5)/60));c.restore()
  f.globalAlpha=1/(1+i);f.drawImage(cuadro,0,0)
 }
 f.globalAlpha=.5;f.fillStyle=trama;f.fillRect(0,0,W,H);f.globalAlpha=1
 return codificar?out.toDataURL('image/jpeg',.977).split(',')[1]:out
}

const par=new URLSearchParams(location.search),W=Number(par.get('w'))||1280,H=W*9/16,N=Number(par.get('multi'))||1
const {sin,cos,PI:P,abs,min,max,pow,floor,round,hypot,exp,sqrt}=Math,TAU=P*2,cl=x=>min(1,max(x,0)),u=(x,a,b)=>cl((x-a)/(b-a)),s=(x,a,b)=>{let v=u(x,a,b);return v*v*(3-2*v)},o=(x,a,b)=>1-(1-u(x,a,b))**4,io=(x,a,b)=>{let t=u(x,a,b);return t<.5?8*t**4:1-8*(1-t)**4},mix=(a,b,t)=>a+(b-a)*t
function spring(x,a,b){let t=u(x,a,b);return 1-(1-t)**4*cos(6.7*t)}
function pulse(t,a,k=10){return t<a?0:exp(-k*(t-a))}
const v=(...a)=>new T.Vector3(...a)
const paper='#f7f7f5',ink='#0a1024',orange='#ff4a0b'
// Textos visibles por idioma (brief.idioma). Lo que no es texto del producto vive aquí.
const TEXTOS={
 en:{admission:'General admission',tickets:'Tickets',total:'Total',pay:'Pay',on:'On',sale:'sale.',sold:'Tickets sold',admit:'ADMIT',one:'ONE',soldOut:'Sold out.'},
 es:{admission:'Entrada general',tickets:'Entradas',total:'Total',pay:'Pagar',on:'A la',sale:'venta.',sold:'Entradas vendidas',admit:'PASE',one:'ÚNICO',soldOut:'Agotado.'},
}
const COPIA=TEXTOS[brief.idioma]||TEXTOS.en
// Mezcla dos colores #rrggbb (k=0: a, k=1: b).
function tinte(a,b,k){
 const n=x=>[1,3,5].map(i=>parseInt(x.slice(i,i+2),16))
 const A=n(a),B=n(b)
 return '#'+A.map((v,i)=>Math.round(v+(B[i]-v)*k).toString(16).padStart(2,'0')).join('')
}
// Ancho de un texto con la fuente de la película.
function medir(str,size,wt=650,ls=-.082){const k=frame.getContext('2d');k.save();k.font=wt+' '+size+'px I';k.letterSpacing=ls*size+'px';const w=k.measureText(str).width;k.restore();return w}
let seed=2749,rand=()=>((seed=seed*16807%2147483647)/2147483647)
const cvs=(w,h)=>{let a=document.createElement('canvas');a.width=w;a.height=h;return a}
const frame=cvs(W,H),c=frame.getContext('2d',{alpha:false}),out=cvs(W,H),f=out.getContext('2d',{alpha:false})
await Promise.all([document.fonts.load('500 34px I'),document.fonts.load('675 46px I')])
function type(ctx,str,x,y,size,wt=570,col=ink,ls=-.058,align='center',font='I'){
 ctx.save();ctx.fillStyle=col;ctx.textAlign=align;ctx.font=wt+' '+size+'px '+font;ctx.letterSpacing=(ls*size)+'px';ctx.textBaseline='alphabetic';ctx.fillText(str,x,y)
 let w=ctx.measureText(str).width;ctx.restore();return w
}
function circ(ctx,x,y,r,col){ctx.fillStyle=col;ctx.beginPath();ctx.arc(x,y,r,0,TAU);ctx.fill()}
function box(ctx,x,y,w,h,r,col){ctx.fillStyle=col;ctx.beginPath();ctx.roundRect(x,y,w,h,r);ctx.fill()}
function glow(ctx,x,y,w,h,col,opacity=1){
 ctx.save();ctx.translate(x,y);ctx.scale(w,h);ctx.globalAlpha*=opacity
 let g=ctx.createRadialGradient(0,0,0,0,0,1);g.addColorStop(0,col);g.addColorStop(.47,col+'87');g.addColorStop(1,col+'00');ctx.fillStyle=g;ctx.fillRect(-1,-1,2,2);ctx.restore()
}
let grain=cvs(512,512),gc=grain.getContext('2d'),pix=gc.getImageData(0,0,512,512)
for(let j=0;j<pix.data.length;j+=4){let col=rand()*255;pix.data.set([col,col,col,8],j)}
gc.putImageData(pix,0,0)
window.draw=(t,encode=true)=>{
 let ns=t>11.9?2:N
 for(let i=0;i<ns;i++){
  render(max(0,t+.76*((i+.5)/ns-.5)/60))
  f.globalAlpha=1/(1+i);f.drawImage(frame,0,0)
 }
 f.globalAlpha=.45;f.fillStyle=f.createPattern(grain,'repeat');f.fillRect(0,0,W,H)
 if(!encode)return out
 return out.toDataURL('image/jpeg',.977).split(',')[1]
}

function point(x,y,z,a){
 c.save();c.translate(x,y);c.rotate(a);c.scale(z,z)
 let p=new Path2D('M0 0 L7 98 Q8 103 13 99 L35 77 L57 119 L78 108 L54 66 L84 63 Q89 62 85 57 Z')
 c.shadowBlur=21*W/1920;c.shadowColor='#1c171446';c.shadowOffsetY=9*W/1920;c.strokeStyle='white';c.lineWidth=9;c.lineJoin='round';c.stroke(p)
 c.shadowBlur=0;c.fillStyle='#090909';c.fill(p);c.restore()
}

const {blue,lime,purple,mint}=brief
const currency=brief.currency,unit=brief.unitPrice
const price=n=>currency+(n*unit).toFixed(2)
// El logo en un solo color, como una marca de agua: se lee igual sobre papel
// que sobre el color de la marca. Una copia por color.
const logosTenidos=new Map()
function logoTenido(col){
 if(!logosTenidos.has(col)){
  const k=min(1,1024/logoMarca.width),l=cvs(max(1,round(logoMarca.width*k)),max(1,round(logoMarca.height*k))),g=l.getContext('2d')
  g.drawImage(logoMarca,0,0,l.width,l.height);g.globalCompositeOperation='source-in';g.fillStyle=col;g.fillRect(0,0,l.width,l.height)
  logosTenidos.set(col,l)
 }
 return logosTenidos.get(col)
}
// La marca: el logo del proyecto (marca.json), con su proporción, o el nombre en texto.
function marca(k,x,y,w,col,show=1){
 k.save();k.globalAlpha*=o(show,0,.82)
 if(logoMarca&&logoMarca.width&&logoMarca.height){
  const h=min(w*logoMarca.height/logoMarca.width,w*.62),ww=h*logoMarca.width/logoMarca.height
  k.drawImage(logoTenido(col),x-ww/2,y-h/2+h*.3*(1-o(show,0,.9)),ww,h)
 }else{
  const z=w/Math.max(3.1,brief.brand.length*.53)
  type(k,brief.brand,x,y+z*(.344+.42*(1-o(show,0,.9))),z,715,col,-.063)
 }
 k.restore()
}
function ease(t,a,b){
 let x=u(t,a,b)
 return x**2.65/(x**2.65+(1-x)**2.65)
}
function grad(k,x,y,X,Y,...cols){let g=k.createLinearGradient(x,y,X,Y);cols.forEach((l,i)=>g.addColorStop(i/(cols.length-1),l));return g}
function back(k,col){k.fillStyle=col;k.fillRect(0,0,1920,1080)}
function label(k,txt,x,y,sz,wt,col=ink,spacing=-.074,align='left'){return type(k,txt,x,y,sz,wt,col,spacing,align)}
function star(k,x,y,r,n,col,ang=0,width=.45){
 k.save();k.translate(x,y);k.rotate(ang);k.beginPath()
 for(let j=0;j<2*n;j++){
  let a=j*P/n,l=r*(j%2?width:1)
  k.lineTo(l*cos(a),l*sin(a))
 }
 k.closePath();k.fillStyle=col;k.fill();k.restore()
}
function words(str,x,y,sz,t,t0,step,col,spacing=-.082,wt=650){
 c.save();c.font=wt+' '+sz+'px I';c.letterSpacing=spacing*sz+'px';c.fillStyle=col
 let w=c.measureText(str).width
 for(let j=0;j<str.length;j++){
  let h=t0+step*j,m=1-spring(t,h,h+.725)
  if(m>.998)continue
  c.save();c.globalAlpha*=cl(1-m)
  c.translate(x-w/2+c.measureText(str.slice(0,j)).width+sz*.201*m,y+sz*.77*m);c.rotate(m*.275)
  c.fillText(str[j],0,0);c.restore()
 }
 c.restore()
}
const renderer=new T.WebGLRenderer({antialias:true,alpha:true,powerPreference:'high-performance',preserveDrawingBuffer:true})
renderer.setSize(W,H)
const cam=new T.PerspectiveCamera(24,16/9,1,8000),sc=new T.Scene()
cam.position.z=540/Math.tan(P/15)
function obj(parent,g,m){let a=new T.Mesh(g,m);parent.add(a);return a}
const vr=`varying vec2 tx;varying vec3 n,eye,p;
void main(){tx=uv;vec4 a=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*a;n=normalMatrix*normal;eye=-a.xyz;p=position;}`
function ticketMap(idx){
 const k=cvs(1536,2304).getContext('2d')
 k.scale(3,3)
 let black=idx===1,bg=black?lime:idx===2?'#ff7443':purple,fg=black?ink:'#ffffff'
 box(k,0,0,512,768,24,'#fff')
 k.save();k.clip()
 box(k,0,0,512,585,0,grad(k,0,120,420,560,...(black?['#deff77',lime,'#99ea31']:idx===2?['#ffa96a','#ff7049','#fd5695']:[brief.highlight,purple,brief.shade])))
 for(let i=0;i<24;i++){
  k.strokeStyle=black?'#00000020':'#ffffff32';k.lineWidth=.75
  k.beginPath();k.ellipse(265,325,112+11*i,88+i*6,-.4,0,TAU);k.stroke()
 }
 label(k,brief.event,22,99,Math.min(94,800/brief.event.length+14),675,fg,-.084)
 label(k,brief.city.toUpperCase(),29,139,Math.min(20,268/brief.city.length),570,fg,.023)
 label(k,brief.date.toUpperCase(),479,139,20,570,fg,.023,'right')
 star(k,256,132,10,8,fg,.24,.34)
 glow(k,262,397,231,142,'#100932',.46)
 label(k,COPIA.admission,27,556,31,570,fg,-.055)
 label(k,brief.time,482,556,30,530,fg,-.037,'right')
 k.fillStyle=bg;k.fillRect(0,580,512,6)
 k.setLineDash([6,6]);k.beginPath();k.moveTo(0,586);k.lineTo(512,586);k.strokeStyle='#26232f';k.lineWidth=1.15;k.stroke()
 let x=31
 for(let i=0;x<326;i++){
  let d=1.15+floor(rand()*5)*1.29
  k.fillStyle=ink;k.fillRect(x,620,d,82)
  x+=d+2+rand()*4.2
 }
 type(k,[...brief.event.slice(0,2).toUpperCase()].join(' ')+'     0 0 0 4 2 8     '+[...brief.city.slice(0,3).toUpperCase()].join(' '),30,734,16,600,ink,.099,'left','Consolas')
 label(k,currency+unit,482,696,69,655,ink,-.07,'right')
 k.restore()
 k.globalCompositeOperation='destination-out';for(let i of [0,512])circ(k,i,585,19,'black')
 let a=new T.CanvasTexture(k.canvas);a.anisotropy=8;return a
}
const foil=new T.ShaderMaterial({vertexShader:vr,uniforms:{t:{value:0}},fragmentShader:`
varying vec3 n,eye,p; varying vec2 tx;uniform float t;
void main(){
 vec3 N=normalize(n),V=normalize(eye),R=reflect(-V,N);
 float a=R.x*.75+R.y*.72+.18*sin(t*2.1+R.z*3.)+.38*R.z;
 vec3 cold=vec3(.39,.89,1.);
 vec3 spectral=.56+.44*cos(vec3(0.,2.,4.1)+R.z*3.3+2.*R.y+t*.95+2.4*p.y/140.);
 vec3 col=mix(vec3(.10,.048,.29),vec3(.6,.62,1.),smoothstep(-1.,1.,a));
 col+=spectral*.53;
 col*=.55+.46*cos(7.*a+.9*sin(R.z*4.));
 col+=vec3(.95,1.,1.)*(smoothstep(.49,.55,a)-smoothstep(.62,.82,a));
 col+=vec3(.67,.85,1.)*smoothstep(.25,.01,abs(a+.63));
 col+=vec3(.97,.72,.91)*smoothstep(.15,.00,abs(a+.04));
 col+=vec3(.77,.98,1.)*pow(1.-max(0.,dot(N,V)),3.);
 col*=.67+.38*smoothstep(-75.,74.,p.z);
 gl_FragColor=vec4(col,1.);
}`})
function rosette(){
 let geom=new T.BufferGeometry(),points=[],uv=[],idx=[],L=864,B=74
 for(let i=0;i<=L;i++)for(let j=0;j<=B;j++){
  let a=TAU*i/L,b=TAU*j/B,q=3*a+.54
  let h=17*cos(q),r=125+h+(.98+.065*cos(72*a))*cos(b)*56
  let z=42*sin(q)+(.98+.085*cos(72*a))*sin(b)*64
  points.push(r*cos(a),r*sin(a),z);uv.push(i/L,j/B)
  let m=i*(B+1)+j
  if(i<L&&j<B)idx.push(m,m+B+1,m+1,m+1,m+B+1,m+B+2)
 }
 geom.setAttribute('position',new T.Float32BufferAttribute(points,3));geom.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
 geom.setIndex(idx);geom.computeVertexNormals();return geom
}
let sculpture=rosette()
const passes=[0,1,2].map((idx)=>{
 let g=new T.Group();sc.add(g)
 let m=new T.ShaderMaterial({uniforms:{im:{value:ticketMap(idx)},tm:{value:0}},vertexShader:vr,fragmentShader:`
 varying vec2 tx;uniform sampler2D im;uniform float tm;
 void main(){
 vec4 a=texture2D(im,tx);
 if(a.a<.45)discard;
 float flare=exp(-pow(abs(tx.x+tx.y*.62-1.65+.74*sin(tm*3.45)),2.)*54.);
 gl_FragColor=vec4(a.rgb+flare*.115,1.);
 }`})
 let card=obj(g,new T.PlaneGeometry(512,768),m)
 let holder=new T.Group();holder.scale.z=.21;holder.position.set(0,49,34);g.add(holder)
 let art=obj(holder,sculpture,foil)
 let shade=obj(g,new T.PlaneGeometry(784,1030),new T.ShaderMaterial({transparent:true,depthWrite:false,vertexShader:vr,fragmentShader:`
 varying vec3 p;void main(){
 vec2 q=abs(p.xy)-vec2(226.,354.);
 float d=length(max(q,0.))+min(max(q.x,q.y),0.)-30.;
 gl_FragColor=vec4(.031,.022,.16,.25*exp(-max(0.,d)*.035)+.15*exp(-max(0.,d)*.14));
 }`}))
 shade.position.set(-3,-17,-2.1)
 return {g,card,art,shade}
})
function ticket(t){
 let enter=ease(t,-.154,1.06),fan=spring(t,.54,1.62)*(1-ease(t,1.92,2.56)),close=ease(t,1.975,2.93)
 let x=mix(0,389,enter)-688*close,y=mix(-75,0,enter)
 let sca=mix(4.24,.988,enter)-.32*close
 for(let j of [2,1,0]){
  let {g,card,art}=passes[j],sig=[0,1,-1][j]
  g.visible=!j||fan>.002
  g.position.set(x+sig*224*fan,y-17*fan*(j+1),j?-115-56*j:0)
  g.scale.setScalar(sca*(j?.85:1))
  g.rotation.set(.19*(1-close)*sin(t*3.77),(.21*sin(4*t+.7))*(1-close),.48*(1-enter)+(.111+.049*sin(3.77*t))*(1-close)-sig*.465*fan)
  card.material.uniforms.tm.value=t+j
  art.rotation.set(.48*sin(t*3.1+j)+.22,.35+.47*cos(3.4*t),-.42*t+j*.91)
  art.scale.setScalar(.937+.055*sin(t*5.2))
 }
 foil.uniforms.t.value=t
 renderer.render(sc,cam);c.drawImage(renderer.domElement,0,0,1920,1080)
}
function render(t){
 c.setTransform(W/1920,0,0,W/1920,0,0)
 if(t<5)renderFirst(t);if(t>4.758&&t<9.381)arena(t);if(t>8.78&&t<11.393)burst(t);if(t>10.21)finish(t)
}


function roundBox(x,y,w,h,r,fill){
 box(c,x,y,w,h,r,fill)
}
function tick(k,x,y,r,a,col){
 k.save();k.translate(x,y);k.scale(r,r)
 k.beginPath();k.lineWidth=.196;k.lineCap='round';k.lineJoin='round';k.strokeStyle=col
 let h=cl(a*2.7),b=cl((a-.37)/.63)
 k.moveTo(-.43,.018);k.lineTo(-.43+.294*h,.018+.304*h)
 if(b>0)k.lineTo(-.136+b*.61,.322-.65*b)
 k.stroke();k.restore()
}
function line(x,y,x2,y2,w,col){
 c.beginPath();c.moveTo(x,y);c.lineTo(x2,y2);c.lineWidth=w;c.lineCap='round';c.strokeStyle=col;c.stroke()
}
function shadowBox(x,y,w,h,r,offset,b,alpha){
 c.save();c.shadowColor='rgba(14,10,49,'+alpha+')';c.shadowBlur=b*W/1920;c.shadowOffsetY=offset*W/1920
 box(c,x,y,w,h,r,'#fff');c.restore()
}
function wiggle(t){
 let m=o(t,.858,1.474)
 if(m<=0)return
 c.save();c.translate(126,792);c.rotate(-.043)
 c.beginPath();c.moveTo(0,0);c.bezierCurveTo(97,-14,291,-18,539,-4)
 c.lineCap='round';c.strokeStyle=blue;c.lineWidth=14;c.setLineDash([550*m,635]);c.stroke()
 let n=o(t,1.057,1.68)
 c.beginPath();c.moveTo(437,-2);c.quadraticCurveTo(224,12,153,30);c.lineWidth=8;c.setLineDash([310*n,355]);c.stroke()
 c.restore()
}
function part(k,x,y,w,h,col,sz,text){
 box(k,x,y,w,h,33,col);type(k,text,x+w/2,y+h*.5+sz*.36,sz,550,'white')
}
function ring(t,x,y,start,rad,col){
 let a=o(t,start,start+.452)
 if(a==0||a==1)return
 c.save();c.globalAlpha*=1-a
 for(let i=0;i<10;i++){
  let angle=i*P/5,rr=rad*(.75+.84*a)
  line(x+rr*cos(angle),y+rr*sin(angle),x+(rr+rad*.47)*cos(angle),y+(rr+rad*.47)*sin(angle),7,col)
 }
 c.restore()
}
function checkout(t){
 let q=ease(t,2.31,2.961),slide=1-q,closer=ease(t,2.931,3.611),z=1+.227*closer+.17*ease(t,3.805,4.51)
 let add=s(t,3.284,3.413)-s(t,3.414,3.58),paid=s(t,4.212,4.351)-s(t,4.351,4.54)
 let px=1162,py=735,ax=1390,ay=545
 let fly=ease(t,4.344,4.995)
 let tx=960-73*closer-21*ease(t,3.746,4.37),ty=540-58*ease(t,3.691,4.418)
 let X=(px-960)*z+tx,Y=(py-540)*z+ty
 c.save();c.translate(tx,ty);c.scale(z,z);c.translate(-960,-540)
 if(t<4.942){
  c.save()
  c.globalAlpha=q
  let expand=spring(t,2.31,3.11)
  let x=438,w=366+683*expand
  shadowBox(x,229,w,622,65,40,103,.118)
  shadowBox(x,229,w,622,65,5,18,.068)
  c.restore()
  c.save();c.translate(0,32*slide)
  c.beginPath();c.rect(866,220,620*q,644);c.clip()
  c.globalAlpha=q
  marca(c,966,315,159,blue)
  c.save();c.strokeStyle='#818998';c.lineWidth=4
  c.beginPath();c.arc(1421,310,10,P,TAU);c.lineTo(1431,323);c.stroke()
  box(c,1405,311,32,26,5,'#818998')
  circ(c,1421,323,4,'#ffffff');c.restore()
  label(c,brief.event,884,424,Math.min(76,920/brief.event.length),650,ink,-.068)
  label(c,brief.city+'  ·  '+brief.date,888,474,Math.min(36,815/(brief.city.length+brief.date.length+3)),475,'#677187',-.037)
  line(890,498,1435,498,1.6,'#e5e8ef')
  label(c,COPIA.tickets,889,559,38,530,ink,-.045)
  box(c,1175,507,260,78,38,'#f2f3f6')
  c.save();c.translate(ax,ay);c.scale(1-.18*add,1-.18*add)
  circ(c,0,0,32,add>.2?ink:'#ffffff')
  let col=add>.2?'#ffffff':ink
  line(-11,0,11,0,4,col);line(0,-11,0,11,4,col);c.restore()
  line(1208,546,1229,546,4,'#676e80')
  let roll=o(t,3.408,3.731)
  c.save();c.beginPath();c.rect(1273,514,66,64);c.clip()
  for(let j=0;j<2;j++)type(c,j?'2':'1',1306,559+67*(j-roll),37,605)
  c.restore()
  ring(t,ax,ay,3.418,39,blue)
  label(c,COPIA.total,888,637,34,540,ink,-.046)
  type(c,price(roll>.38?2:1),1434,637,35,625,ink,-.04,'right')
  c.restore()
  ticket(t)
 }
 c.save();c.globalAlpha=s(t,2.576,2.84)
 c.translate(px+(960-X)*fly/z,py+(540-Y)*fly/z);c.scale(1-.086*paid,1-.086*paid)
 let w=544-407*fly,h=119+18*fly
 box(c,-w/2,-h/2,w,h,23+46*fly,blue)
 c.save();c.beginPath();c.roundRect(-w/2,-h/2,w,h,23+46*fly);c.clip()
 c.globalAlpha*=1-s(t,4.34,4.541)
 type(c,COPIA.pay,-79+medir('Pay',46,590,-.042)/2,16,46,590,'white',-.042,'right')
 let digits=price(1),after=price(2)
 c.save();c.beginPath();c.rect(-30,-36,174,72);c.clip()
 for(let j=0;j<6;j++){
  let a=o(t,3.405+.024*j,3.764+.024*j),x=[-9,20,49,69,89,118][j]
  if(j===1||j===2){
   type(c,digits[j],x,16-a*88,46,590,'white',-.03)
   type(c,after[j],x,104-a*88,46,590,'white',-.03)
  }else type(c,digits[j],x,16,46,590,'white',-.03)
 }
 c.restore();c.restore();c.restore()
 let hover=o(t,2.692,3.32),move=ease(t,3.484,4.176),dis=1-s(t,4.345,4.559)
 if(hover>0&&dis>0){
 c.save();c.globalAlpha=dis
 point(ax+10+428*(1-hover)-88*move,ay+7+293*(1-hover)+201*move+63*sin(P*move),(.74-.136*(paid+add))*dis,-.047-.15*move)
 c.restore()
 }
 c.restore()
 if(t>=4.389){
  let radi=ease(t,4.344,4.995),a=ease(t,4.418,4.943)
  let x=mix(X,960,radi),y=mix(Y,540,radi)
  for(let i=0;i<3;i++){
   let r=(1490-i*152)*ease(t,4.389+i*.032,4.987+i*.018)
   circ(c,x,y,r,[tinte(blue,'#ffffff',.78),tinte(blue,'#ffffff',.32),blue][i])
  }
 }
}
function renderFirst(t){
 back(c,paper)
 if(t<2.723){
  c.save();let close=ease(t,1.975,2.93);c.translate(-close*1235,0);c.globalAlpha=1-s(t,2.05,2.72)
  marca(c,230,168,222,blue,o(t,.26,.86))
  // Alineadas a la izquierda donde empezaban "On" y "sale.", y nunca más anchas que ellas.
  let izq=282-medir('On',278,650,-.065)/2,s1=278*min(1,medir('sale.',286,650,-.067)/medir(COPIA.on,278,650,-.065)),s2=286*min(1,medir('sale.',286,650,-.067)/medir(COPIA.sale,286,650,-.067))
  words(COPIA.on,izq+medir(COPIA.on,s1,650,-.065)/2,503,s1,t,.364,.048,ink,-.065)
  words(COPIA.sale,izq+medir(COPIA.sale,s2,650,-.067)/2,748,s2,t,.5,.053,ink,-.067)
  wiggle(t);c.restore()
 }
 if(t<2.21)ticket(t);else checkout(t)
}



const seats=[]
for(let j=0;j<7;j++){
 let count=[52,58,65,71,78,85,91][j]
 let rad=214+43*j+(j>3?24:0)
 let l=TAU*rad+1112
 for(let i=0;i<count;i++){
  let k=i/count*l
  let [x,y]=k<278?[k,-rad]:k<278+P*rad?[278+rad*sin((k-278)/rad),-rad*cos((k-278)/rad)]:k<834+P*rad?[556+P*rad-k,rad]:k<834+TAU*rad?[-278-rad*sin((k-834)/rad-P),rad*cos((k-834)/rad-P)]:[k-l,-rad]
  let angle=Math.abs(Math.atan2(x,-y))
  seats.push({x,y,j,i,phase:angle+.117*j+.043*rand()+.14*sin(angle*3+j*.32)})
 }
}
seats.sort((a,b)=>a.phase-b.phase)
const seatColor=[0,1,2,3,4,5,6].map(i=>tinte(lime,mint,i/6))
function odometer(t,count){
 let w=119
 c.save()
 c.beginPath();c.rect(-227,-98,454,176);c.clip()
 for(let i=0;i<3;i++){
  let a=10**(2-i)
  let raw=floor(count+.32)/a,b=floor(raw),fraction=0
  if(i===2)fraction=0
  if(i===1)fraction=0
  for(let m=0;m<2;m++){
   let y=58+181*(m-fraction)
   type(c,String((b+m)%10),w*(i-1),y,196,600,'#fff',0)
  }
 }
 c.restore()
 type(c,COPIA.sold,0,125,43,480,tinte(blue,'#ffffff',.68),-.04)
}
function arena(t){
 let zoom=ease(t,5.416,6.99),turn=1-zoom,deep=s(t,5.651,6.69)
 if(t>4.98)back(c,blue)
 let cnt=2+498*(s(t,5.964,8.417)*.73+ease(t,6.213,8.234)*.27)
 let exit=ease(t,8.551,9.323),k=1+turn**2.37*10.62-.045*sin(P*zoom)+exit*.32
 c.save();c.globalAlpha=deep;back(c,tinte(brief.shade,'#000000',.76));glow(c,962,466,930,887,tinte(brief.shade,'#000000',.2),.78);c.restore()
 let hx=960,hy=540
 if(t<6.68){
 let q=spring(t,4.769,5.524),off=1-s(t,5.46,5.97)
 c.save();c.translate(hx,hy);c.rotate(-.27*(1-q))
 for(let i=0;i<3;i++){
 let vis=u(t,4.803+i*.084,5.739+i*.085)
 if(vis>0&&vis<1){
 c.globalAlpha=.68*(1-vis)*off
 c.beginPath();c.arc(0,0,150+o(vis,0,1)*(346+68*i),0,TAU);c.strokeStyle='white';c.lineWidth=3.2;c.stroke()
 }}
 c.restore()
 ring(t,960,540,4.94,253,'#f5fffd')
 }
 c.save()
 let scale=k*(1-.127*zoom-.026*s(t,7.41,8.41)+.068*pulse(t,8.395))
 c.translate(960,540)
 c.rotate(-2.12*turn*zoom+.20*exit)
 c.scale(scale,scale)
 c.translate(0,214*(1-zoom**1.7))
 let visible=s(t,5.676,6.092)
 if(visible>0){
  c.save();c.globalAlpha=visible*.28
  for(let rr of [365,525]){
   c.beginPath();c.roundRect(-278-rr,-rr,556+2*rr,2*rr,rr)
   c.strokeStyle=brief.highlight;c.lineWidth=1.2;c.stroke()
  }
  c.restore()
 }
 let stamp=spring(t,4.768,5.391)
 let pos=0
 for(let seat of seats){
  let {x,y,j,i}=seat,a=pos++
  if(a&&visible<=0)continue
  let on=cnt-a,gain=cl(on*.7),pop=1+.46*exp(-Math.abs(on-2)*.093)*sin(P*gain/2)
  let r=15.11*pop
  if(a===0)r=19*stamp*(1-zoom)+r*zoom
  else r*=visible
  if(r<=.03)continue
  let tint=gain>.28?seatColor[j]:tinte(blue,'#000000',.12)
  if(gain>.02&&on<8&&a>1){
   glow(c,x,y,r*2.42,r*2.42,seatColor[j],.36)
  }
  circ(c,x,y,r,tint)
  if(a===0){
   tick(c,x,y,r,o(t,4.862,5.277),ink)
  }
 }
 c.save();c.globalAlpha=s(t,6.198,6.81)*(1-s(t,8.66,9.12))
 if(c.globalAlpha>0){c.translate(0,-13);odometer(t,2+498*(s(floor(t*18)/18,5.964,8.417)*.73+ease(floor(t*18)/18,6.213,8.234)*.27))}
 c.restore()
 c.restore()
}




const stubs=new T.Scene()
const palette=[blue,lime,'#ff715b','#71f0d5',ink,'#ffbcfa']
const smallTickets=palette.map((bg,index)=>{
 let a=cvs(960,456),k=a.getContext('2d');k.scale(3,3)
 let fg=index===0||index===4?'white':ink
 k.save()
 box(k,0,0,320,152,12,bg);k.clip()
 for(let i=0;i<2;i++){
  for(let j=0;j<13;j++){
   k.globalCompositeOperation='destination-out'
   circ(k,i*320,j*12+4,3.9,'black')
  }
  circ(k,230,i*152,12,'black');k.globalCompositeOperation='source-over'
 }
 k.fillStyle=fg;k.font='600 18px Consolas'
 k.fillText(brief.city.slice(0,3).toUpperCase()+'   '+brief.date.toUpperCase(),22,32)
 star(k,197,27,12,11,fg,0,.46)
 label(k,COPIA.admit,18,87,52,810,fg,-.078)
 label(k,COPIA.one,18,134,54,810,fg,-.08)
 k.setLineDash([3,3]);k.strokeStyle=fg;k.lineWidth=.9;k.beginPath();k.moveTo(230,11);k.lineTo(230,141);k.stroke()
 for(let j=13;j<140;j+=2+rand()*3.4)k.fillRect(247,j,49,1+rand()*2)
 k.restore()
 let tex=new T.CanvasTexture(a);tex.anisotropy=8
 return tex
})
let stubdata=[
 [218,115,-.48,1.17,1],[775,2,.19,.85,0],[1374,156,.4,1.03,3],[1850,343,.78,1.5,0],[1699,865,-.34,1.08,1],[1194,1074,-.48,.92,2],[596,973,.5,1.11,0],[87,754,.72,1.27,2],[-20,400,-.57,.73,5],[1572,-88,-.26,.92,4],[351,1108,-.48,.84,3]
]
let pieces=stubdata.map(([x,y,a,k,index],i)=>{
 let mat=new T.ShaderMaterial({uniforms:{map:{value:smallTickets[index]},tm:{value:0}},side:T.DoubleSide,
 vertexShader:`varying vec2 tx;varying float bright;uniform float tm;
 void main(){
 vec3 p=position;
 float angle=sin(tm)*1.14*p.x/160.;
 float phase=p.x/137.*2.6+tm;
 p.z+=42.*cos(phase)+angle*p.y*.42;
 p.y+=17.*sin(.6*phase)+cos(tm)*p.x*.05;
 bright=.89+.114*cos(phase-.8)+.087*sin(tm+uv.y*1.44);
 tx=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
 }`,
 fragmentShader:`uniform sampler2D map;varying vec2 tx;varying float bright;
 void main(){vec4 col=texture2D(map,tx);if(col.a<.48)discard;
 gl_FragColor=vec4(col.rgb*bright+vec3(.12,.15,.21)*smoothstep(.97,1.082,bright),1.);}`})
 return obj(stubs,new T.PlaneGeometry(320,152,63,12),mat)
})
let bits=Array.from({length:177},(_,j)=>{
 let a=j*2.399
 return [cos(a)*(566+rand()*813),sin(a)*(383+rand()*567),8+rand()*23,4.6+rand()*7,rand(),rand()]
})
function burst(t){
 let a=ease(t,8.818,9.336)
 if(t<9.36){
  c.save();c.translate(960,540);c.rotate(-.086*(1-a))
  for(let j of [2,1,0]){
    let r=ease(t,8.826-.014*j,9.379-.036*j)
    if(r>.001)box(c,-1221*r,-731*r,2442*r,1462*r,730*r,[paper,lime,mint][j])
  }
  c.restore()
 } else back(c,paper)
 if(t<9.014)return
 let d=t-9.014
 let push=1-o(t,9.098,9.904)
 let b=1+.345*push+.06*sin(P*s(t,9.312,9.816))
 c.save();c.translate(960,539);c.scale(b,b);c.rotate(-.026*push)
 words(COPIA.soldOut,0,91,268*min(1,medir('Sold out.',268,672,-.061)/medir(COPIA.soldOut,268,672,-.061)),t,9.051,.034,ink,-.061,672)
 c.save()
 let q=o(t,9.49,9.866)
 c.scale(.821,.85);c.translate(-58,-612)
 c.globalAlpha=q;wiggle(t-8.63);c.restore();c.restore()
 for(let [i,[x,y,size,speed,z,dir]] of bits.entries()){
  let r=o(d,z*.212,z*.212+.74),travel=1+.16*d*dir
  if(!r)continue
  let X=960+x*r*travel+sin(d*3+z*10)*d*58,Y=540+y*r*travel-215*d+137*d*d
  if(X<-30||X>1950||Y<-30||Y>1110)continue
  if(abs(X-960)<562&&abs(Y-540)<172&&d>.58)continue
  let col=palette[i%6]
  c.save();c.translate(X,Y)
  c.rotate(d*speed+i);c.scale(r,r*cos(d*speed+z*6))
  if(i%11==0)star(c,0,0,1.15*size,5,col,0,.42)
  else if(i%6==0)circ(c,0,0,size*.44,col)
  else box(c,-size*.5,-size*.21,size,size*.42,1,col)
  c.restore()
 }
 for(let [i,[x,y,a,k,index]] of stubdata.entries()){
  let m=pieces[i],delay=.045*(i%4)
  let j=d-delay,r=o(j,.0,.886)
  m.visible=j>0
  m.rotation.set((1-r)*2.31+.42*cos(i+j*2.9),.48*sin(i*1.2+3.1*j)+(1-r)*3.64,a+(.25*sin(3*j+i)-.16*j)+(1-r)*i*.46)
  m.position.set((x-960)*r+66*sin(i+j*3)*j,(540-y)*r+j*203-137*j*j,(1-r)*431)
  m.scale.setScalar(max(.0001,k*(.9+.08*cos(j+i))*r))
  m.material.uniforms.tm.value=t*3.97+1.14*i
 }
 renderer.render(stubs,cam);c.drawImage(renderer.domElement,0,0,1920,1080)
}
function finish(t){
 let a=ease(t,10.367,11.361)
 c.save()
 if(t<11.38){
  for(let i of [3,2,1,0]){
   let h=1711-2150*ease(t,10.43-i*.058,11.383-i*.065)
   c.beginPath();c.moveTo(0,h);c.lineTo(1920,h-556);c.lineTo(1920,h+2380);c.lineTo(0,h+2380);c.closePath()
   c.fillStyle=[blue,brief.highlight,mint,lime][i];c.fill()
  }
 }else back(c,blue)
 let p=s(t,10.85,11.423),settle=ease(t,10.803,11.916)
 c.save();c.globalAlpha=p
 for(let i=0;i<9;i++){
  let z=1-s(t,10.789+i*.082,11.657+i*.091)
  if(z===0)continue
  let h=966-(1-z)*2020+i*88
  c.globalAlpha=z*p*.51
  c.beginPath();c.moveTo(0,h);c.lineTo(1920,h-556);c.lineTo(1920,h-415);c.lineTo(0,h+141);c.closePath()
  c.fillStyle=grad(c,0,h,0,h+115,blue+'00',brief.highlight);c.fill()
 }
 c.restore()
 let w=612+(1-settle)*253+6*sin(t-11.7)
 if(t>10.846)marca(c,960,532,w,'white',u(t,10.846,11.915))
 c.restore()
}




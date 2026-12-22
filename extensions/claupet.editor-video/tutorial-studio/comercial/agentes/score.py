import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent.parent))
from sintesis import *
# --- Arreglo de Claupet Console: 125 BPM (negra = 0.48 s), re menor -> fa mayor.
# Las funciones de arriba son las del comercial de serie; lo de abajo es propio
# de esta escena y sigue sus segundos: tecleo, envío, pasos, paneles, plan, ícono.
q=.12
ACORDES=[(0,38,[57,62,65,69]),(1.92,34,[58,62,65,69]),(3.84,41,[57,60,65,69]),(5.76,36,[55,60,64,67]),(7.68,34,[58,62,65,69]),(9.12,38,[57,62,65,72])]
FIN=[a[0] for a in ACORDES[1:]]+[10.8]
for (t0,raiz,notas),t1 in zip(ACORDES,FIN):
 pad(t0-.1,notas,.42 if t0<1.9 else .62,t1-t0+.5)
 i=0;t=t0
 while t<t1-.02:                       # bajo y arpegio en semicorcheas
  if t>=1.9 and not 8.8<t<9.5:
   if i%2==0:bass(t,raiz-(0 if i%8 else 0),.2,.5 if i%4 else .78)
   if t>=2.8:key(t,notas[(i*3)%4]+(12 if i%8>4 else 0),.42 if t<4.7 else .6,.3,.5*s(i*1.7))
  i+=1;t=t0+i*q
for i in range(int(12.5/.48)+1):         # pulso
 t=i*.48
 if t<1.9 or 8.6<t<9.5 or t>11.1:continue
 hit(t,.62 if t<4.3 else .8)
 if t>=4.7:hat(t+.24,.9,.2)
 if t>=4.7 and i%2:snap(t,.6)
# 1. Tecleo: una tecla por letra, sin ritmo exacto; y Enter
n=43
for i in range(n):
 if i in (6,17,20,31,34):continue
 t=.34+1.28*(i+1)/n+r.uniform(-.006,.006)
 x=tt(.06);put(t,(.12*nz(x,900,5200)*np.exp(-x*150)+.05*s(2*pi*r.uniform(300,420)*x)*np.exp(-x*90))*env(x,.0005,.01),r.uniform(-.25,.25))
click(1.92,1.15);swish(2.3,.62,.6,320)
# 2. Pasos y líneas del diff
for t,nn in [(2.6,74),(2.84,77),(3.08,81),(3.8,77),(4.32,86)]:blip(t,.8,nn,-.2)
for i in range(6):tap(3+i*.09,.34,900+90*i,.3)
for i in range(5):tap(3.68+i*.085,.34,820+90*i,-.3)
# 3. Tres paneles
swish(4.6,.7,.9,240)
for t,nn,p in [(4.5,62,-.6),(4.62,69,0),(4.8,74,.6)]:click(t,.6);blip(t,.9,nn,p)
for i,t0 in enumerate([4.35,4.62,4.8]):
 for d in (.36,.53,.7,1.51):blip(t0+d,.42,[81,84,88][i],[-.6,0,.6][i])
 for j in range(5):tap(t0+.66+j*.12,.2,1000+260*i+60*j,[-.6,0,.6][i])
# 4. El plan: cada tarea hecha sube un grado
swish(6.6,.8,.85,260)
for t in [7.2,7.44,7.68,7.8,8.1]:tap(t,.42,700)
for t,nn in [(7.68,74),(7.92,77),(8.16,81),(8.4,86)]:blip(t,1.2,nn,.35);key(t,nn-12,1.1,.5,.2)
# 5. Píxeles que caen en su sitio (mismos tiempos que la escena, aproximados)
for i in range(57):
 f=i/56;t=9.3+f*1.0+r.uniform(-.03,.03)
 tap(t,.16+.12*f,620+1500*f,r.uniform(-.6,.6))
swish(9.3,.9,.6,300);hit(10.32,.95);blip(10.32,1,62,0)
swish(10.9,.5,.5,420);hit(11.04,.7)
chords(11.04,[53,57,60,65,69,72],.95,1.3);pad(10.75,[53,57,60,65],.8,1.75);bass(11.04,41,1.1,.8)
for t,nn in [(11.65,84),(11.77,89)]:blip(t,.35,nn,.1)
x=tt(12.5);y*=env(x,.003,.7)[:,None]
y-=y.mean(0)
salida=np.tanh(1.3*y);salida/=max(1,abs(salida).max()/.93)
with wave.open('mix.wav','wb') as w:
 w.setparams((2,2,fs,0,'NONE',''));w.writeframes((32000*salida).astype('<i2').tobytes())
print('pico %.2f'%abs(salida).max(),'rms por segundo',[round(float(20*np.log10(np.sqrt((salida[i*fs:(i+1)*fs]**2).mean())+1e-9)),1) for i in range(12)])

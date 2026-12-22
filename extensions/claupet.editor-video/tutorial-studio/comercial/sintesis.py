# Sintetizadores de las partituras de los comerciales (NumPy y SciPy). Cada
# función suma su sonido a la mezcla "y"; las usan score.py y agentes/score.py.
import numpy as np,wave
from scipy.signal import butter,sosfilt
fs=48000
pi=np.pi
r=np.random.default_rng(22341)
s=np.sin;cos=np.cos
def tt(d):return np.arange(round(fs*d))/fs
def sat(x):return np.clip(x,0,1)
def env(x,a=.006,h=.065):return sat(x/a)*sat((x[-1]-x)/h)
def nz(x,low,high):
 y=sosfilt(butter(2,[low,high],fs=fs,btype='band',output='sos'),r.normal(size=len(x)))
 return y/(y.std()+1e-9)
def hz(no):return 440*2**((no-69)/12)
y=np.zeros((int(fs*12.5),2))
def put(t,u,p=0,delay=0):
 i=int(round(t*fs));a=max(i,0);b=min(len(y),i+len(u))
 if b<=a:return
 y[a:b]+=u[a-i:b-i,None]*np.sqrt([1-p,1+p])
 if delay:
  for j in range(1,5):put(t+j*.18,u*delay**j,.64*(-1)**j)
def hit(t,g=1):
 x=tt(.48)
 phase=2*pi*(48*x+2.38*(1-np.exp(-x*66))+.4*(1-np.exp(-x*331)))
 u=np.tanh(1.28*s(phase))*np.exp(-9*x)
 u+=nz(x,1400,7500)*.12*np.exp(-220*x)
 put(t,g*.65*u*env(x,.00045,.09))
def snap(t,g):
 x=tt(.218)
 for j in range(3):
  put(t+.009*j,g*nz(x,780+j*280,6900)*np.exp(-x*(54 if j<2 else 23))*env(x,.0006,.09)*.071,(j-1)*.65)
 put(t,g*.114*s(2*pi*(193*x+.58*(1-np.exp(-x*66))))*np.exp(-23*x)*env(x,.001))
def hat(t,g,p):
 x=tt(.09)
 put(t,g*.035*nz(x,6000,14000)*np.exp(-52*x)*env(x,.001,.015),p)
def bell(t,no,g=1,p=0,dk=4,echo=.32):
 x=tt(1.8)
 phase=2*pi*hz(no)*x
 u=s(phase+.42*np.exp(-15*x)*s(phase*2.005))+.086*s(phase*2.002)+.059*s(phase*3.996)*np.exp(-x*4)
 put(t,g*.157*u*np.exp(-dk*x)*env(x,.002,.21),p,echo)
def pad(t,notes,g,d):
 x=tt(d)
 for j,n in enumerate(notes):
  for lr in (-1,1):
   f=hz(n+lr*.052+r.uniform(-.015,.015))
   ph=2*pi*f*x+.11*s(x*14+j)+r.random()*3
   u=s(ph)+.31*s(2*ph)+.22*s(3*ph)+.055*s(5*ph)
   side=1-.55*np.exp(-((x+t)%0.5)*11)
   put(t,.045*g*env(x,.21,.52)*u*side,lr*.76)
def bass(t,n,d,g):
 x=tt(d);ph=2*pi*(hz(n)*x+.15*(1-np.exp(-48*x)))
 u=s(ph+.22*s(ph))+.22*s(ph*2)+.10*s(ph*3)
 put(t,.236*g*env(x,.024,.077)*u)
def swish(t,d,g,base=350):
 x=tt(d);u=x/d
 for lr in (-1,1):
  flutter=1+.19*s(27*x+.9*lr)
  z=nz(x,base,base*3)*.75+nz(x,base*3,base*7)*.25
  put(t-.72*d+.021*lr,z*g*.15*flutter*np.exp(-abs(u-.72)*8.2)*env(x,.09,.19),.7*lr)
def tap(t,g,no=1100,p=.04):
 x=tt(.075)
 put(t,g*(.15*nz(x,2100,11500)*np.exp(-x*280)+.27*s(2*pi*no*x)*np.exp(-x*134)+.14*s(2*pi*no*.418*x)*np.exp(-x*70))*env(x,.00037,.012),p)


def key(t,n,g,d=.45,p=.1):
 x=tt(d);a=x*2*pi*hz(n)
 u=s(a+1.15*np.exp(-x*14)*s(a*2.001))+.18*s(a*2.01)+.115*s(a*3.008)
 u=u*np.exp(-x*4.88)*env(x,.0015,.083)
 put(t,g*u*.093,p,.16)
def pluck(t,n,d,g):
 x=tt(d);a=2*pi*(x*hz(n)+.32*(1-np.exp(-65*x)))
 u=s(a+.62*s(2*a)*np.exp(-21*x))+.283*s(2*a)+.116*s(a*3)+.19*s(4*a)*np.exp(-5*x)
 put(t,g*np.tanh(u*1.24)*.311*env(x,.009,.057))
def blip(t,g,n,p):
 x=tt(.126)
 ph=2*pi*hz(n)*(x+.018*(1-np.exp(-68*x)))
 put(t,.184*g*(s(ph)+.22*s(2*ph))*env(x,.002,.047)*np.exp(-x*19),p,.18)
def click(t,g):
 x=tt(.14)
 put(t,g*nz(x,250,2180)*.155*np.exp(-x*122)*env(x,.001))
 tap(t+.003,g*.77,1130);tap(t+.032,g*.62,722)
def flick(t,g):
 swish(t,.398,g,717)
 for j in range(6):tap(t-.078+.021*j,g*.246,1350+j*186,.6*s(j*.82))
def chords(t,notes,g,d):
 for j,n in enumerate(notes):key(t+.007*j,n,g,d,.54*cos(j*2.5))
def disco(t,n):
 for j,(a,step,d) in enumerate([(0,0,.304),(.364,12,.144),(.735,7,.2),(.952,0,.25),(1.316,10,.222),(1.682,12,.161)]):
  pluck(t+a,n+step,d,.99 if j in [0,3] else .63)

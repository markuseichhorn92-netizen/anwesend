# Eigenkomposition (Fit-Inn / Lena, A-0520): D-Dur, 96 BPM, ruhig-energetisch, 100 s nahtlose Schleife. Rein synthetisch, keine Samples, kein Fremdmaterial.
import numpy as np, av, sys
SR=44100; BPM=96; beat=60/BPM; bar=4*beat; BARS=40   # 40 Takte = 100 s
N=int(BARS*bar*SR); rng=np.random.default_rng(520)
def hz(m): return 440*2**((m-69)/12)
def env(n,a,r):
    e=np.ones(n); a=min(int(a*SR),n//2); r=min(int(r*SR),n//2)
    e[:a]=np.linspace(0,1,a); e[-r:]=np.linspace(1,0,r)**1.5; return e
def tone(f,d,kind):
    n=int(d*SR); t=np.arange(n)/SR
    if kind=='pad':
        s=sum(np.sin(2*np.pi*f*(1+dt)*t+p) for dt,p in [(0,0),(.004,1),(-.004,2)])/3; return s*env(n,1.2,1.8)
    if kind=='pluck':
        s=np.sin(2*np.pi*f*t)+.35*np.sin(2*np.pi*2*f*t)*np.exp(-t*6)+.15*np.sin(2*np.pi*3*f*t)*np.exp(-t*9); return s*np.exp(-t*3.2)*env(n,.004,.05)
    if kind=='bass':
        return (np.sin(2*np.pi*f*t)+.2*np.sin(2*np.pi*2*f*t))*env(n,.02,.25)
out=np.zeros((N,2))
def put(x,start,pan=.5,g=1):
    i=int(start*SR); x=x[:max(0,N-i)] if i<N else x[:0]
    seg=out[i:i+len(x)]
    if len(x)==0: return
    out[i:i+len(x),0]+=x*g*(1-pan)*1.4; out[i:i+len(x),1]+=x*g*pan*1.4
    # Rest über das Ende hinaus nahtlos vorn einblenden (Schleife)
def putw(x,start,pan=.5,g=1):
    i=int(start*SR)%N
    for k in range(len(x)):
        pass
    j=np.arange(len(x))+i; j%=N
    out[j,0]+=x*g*(1-pan)*1.4; out[j,1]+=x*g*pan*1.4
prog=[(62,[62,66,69],[74,78,81]),(55,[59,62,67],[71,74,79]),(59,[59,62,66],[71,74,78]),(67,[62,67,71],[74,79,83])]  # D G Bm G/… (Wurzel,Akkord,Arpeggio-Töne)
# Akkorde: D - A - Bm - G
chords=[(38,[62,66,69]),(33+12,[61,64,69]),(35+12,[62,66,71]),(31+12,[59,62,67])]
for b in range(BARS):
    r,ch=chords[b%4]; t0=b*bar
    sec=b//4
    putw(tone(hz(ch[0]),bar+1.5,'pad'),t0,.4,.16)
    putw(tone(hz(ch[1]),bar+1.5,'pad'),t0,.6,.13)
    putw(tone(hz(ch[2]),bar+1.5,'pad'),t0,.5,.11)
    if sec>=1:
        putw(tone(hz(r-12 if r>45 else r),bar,'bass'),t0,.5,.28)
    if sec>=2:
        arp=[ch[0]+12,ch[1]+12,ch[2]+12,ch[1]+24 if False else ch[2]+12,ch[1]+12,ch[0]+12,ch[1]+12,ch[2]+24]
        for k,m in enumerate(arp):
            putw(tone(hz(m),1.2,'pluck'),t0+k*beat/2,.3+.4*(k%2),.16*(1 if sec%3 else .8))
    if sec>=4 and sec<9:
        # leises Tick (Hi-Hat) auf Achteln
        for k in range(8):
            n=int(.04*SR); h=rng.standard_normal(n)*np.exp(-np.arange(n)/SR*90)
            h=np.diff(np.concatenate([[0],h]))
            putw(h*.05,t0+k*beat/2+beat/4,.55,1)
# sanfter Weichzeichner-Hall (einfaches Echo) + Normalisierung auf ca. -20 LUFS-nah (leise Hintergrundmusik)
for d,g in [(.19,.25),(.37,.15)]:
    s=int(d*SR); out+=g*np.roll(out,s,axis=0)
out=out/np.max(np.abs(out)); out*=.32
# Schleife: Anfang und Ende überblenden ist durch zyklisches Schreiben bereits nahtlos
pcm=(np.clip(out,-1,1)*32767).astype(np.int16)
fmt=sys.argv[1] if len(sys.argv)>1 else 'mp3'
c=av.open('rueckblick-musik.'+fmt,'w'); st=c.add_stream('libmp3lame' if fmt=='mp3' else 'aac',rate=SR); st.bit_rate=96000; st.layout='stereo'
fr=av.AudioFrame.from_ndarray(pcm.T.copy(order='C').reshape(1,-1) if False else np.ascontiguousarray(pcm.reshape(-1)).reshape(1,-1),format='s16',layout='stereo'); fr.sample_rate=SR
for p in st.encode(fr): c.mux(p)
for p in st.encode(None): c.mux(p)
c.close()

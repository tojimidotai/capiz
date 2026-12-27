// Capiz icon, GOLDEN MORNING: the sun behind the shell. One capiz sash is drawn aside; the same low sun stands clear over a glittering sea and turns to honey in the shells.
// A path tracer. Units: the tile is 1 wide, x to the right, y UP, z towards the viewer; the front of the sash is z = 0 and maps 1:1 to the tile.
// Architectural view: the picture plane is parallel to the window, so uprights stay upright and the horizon is level.
// p0 = drawing size: 0 = 1024, 0.1 = 512, 0.35 = 256, 0.65 = 128, 1 = 64 (bolder, no fine texture)
#define G(i,d) (s.p[i]==0 ? (d) : s.p[i])
inline float ss(float a, float b, float x){ x=saturate((x-a)/(b-a)); return x*x*(3-2*x); }
inline float h11(float n){ return fract(sin(n*127.1)*43758.5453); }
inline float2 h22(float2 p){ return fract(sin(float2(dot(p,float2(127.1,311.7)),dot(p,float2(269.5,183.3))))*43758.5453); }
inline float vn(float2 p){ float2 i=floor(p),f=p-i; f=f*f*f*(f*(f*6-15)+10); float a=h22(i).x,b=h22(i+float2(1,0)).x,c=h22(i+float2(0,1)).x,d=h22(i+float2(1,1)).x; return mix(mix(a,b,f.x),mix(c,d,f.x),f.y); }
inline float fbm(float2 p){ return 0.55*vn(p)+0.27*vn(p*2.03+7.1)+0.13*vn(p*4.1+3.7)+0.05*vn(p*8.3+1.9); }

struct S { float ledge, zb; float xe, x1, aw, ah, bar, yb, th, fy, rnd, rin, zs, k; float3 eye; float3 sun; float hz, px, t; constant float* p; };   // xe = free edge of the sash, x1 = right side of its first shell; sun = x, y, radius on the tile
inline float rbox(float2 p, float2 b, float r){ float2 q=abs(p)-b+r; return min(max(q.x,q.y),0.0)+length(max(q,0.0))-r; }
inline float2 cell(float2 p, thread const S& s, thread float2& id){ float2 per=float2(s.aw,s.ah)+s.bar; float2 c=float2(s.x1+s.bar*0.5-p.x,p.y-s.yb+s.bar*0.5)/per; id=max(floor(c),0.0); float2 q=(c-id-0.5)*per; return float2(-q.x,q.y); }
inline float sashOnly(float3 p, thread const S& s){
    float2 id, q=cell(p.xy,s,id); float d2=max(max(-rbox(q,float2(s.aw,s.ah)*0.5,s.rin),p.x-s.xe),s.fy-0.05-p.y)+s.rnd;
    float2 w=float2(d2,abs(p.z+s.th*0.5)-s.th*0.5+s.rnd); return min(max(w.x,w.y),0.0)+length(max(w,0.0))-s.rnd;
}
inline float scene(float3 p, thread const S& s){ float sash=sashOnly(p,s); float2 n=float2(p.y-s.fy+0.3,p.z-0.5*(s.ledge+s.zb)); return min(sash,rbox(n,float2(0.3,0.5*(s.ledge-s.zb)),0.012));
}
inline float3 nrm(float3 p, thread const S& s){ const float2 e=float2(0.0004,-0.0004); return normalize(e.xyy*scene(p+e.xyy,s)+e.yyx*scene(p+e.yyx,s)+e.yxy*scene(p+e.yxy,s)+e.xxx*scene(p+e.xxx,s)); }
inline float3 cosHemi(float3 n, thread uint& r){ float2 x=rand2(r); float a=2*PI*x.x,z=1-2*x.y; float3 v=float3(sqrt(max(0.0,1-z*z))*float2(cos(a),sin(a)),z); return normalize(n+v*0.999); }
inline float3 ggxH(float3 n, float a, thread uint& r){ float2 x=rand2(r); float c=sqrt((1-x.y)/(1+(a*a-1)*x.y)),sn=sqrt(max(0.0,1-c*c)),f=2*PI*x.x; float3 t=normalize(abs(n.y)<0.9?cross(n,float3(0,1,0)):cross(n,float3(1,0,0))),b=cross(n,t); return normalize(t*cos(f)*sn+b*sin(f)*sn+n*c); }

// a shell. p = place on the tile. Every shell grew from a point near the sun, so its rings and fibres run out from the light.
struct Shell { float3 tr; float film; float2 tilt; };
inline Shell shell(float2 p, float2 id, thread const S& s){
    float2 h=h22(id*1.7+3.1), k=h22(id*2.3+9.4);
    float2 c=s.sun.xy+(id.y<0.5?float2(-0.055,-0.075):float2(-0.03,0.095))+float2(0.0,0.05*id.x);
    float2 d=p-c; float r=length(d), a=atan2(d.y,-d.x);
    float wob=0.034*(vn(float2(a*1.9+h.y*20,r*2.0))-0.5)+0.012*(vn(float2(a*6+h.x*20,r*7))-0.5)+0.003*(vn(float2(a*23,r*20))-0.5);
    float g=(r+wob)*(13.0+3.0*k.y); g+=1.2*vn(float2(g*0.7,h.x*31)); float gi=floor(g), gf=g-gi, w=0.035+0.10*s.k;
    float a0=0.25+0.75*h11(gi+id.y*5+3), a1=0.25+0.75*h11(gi+1+id.y*5+3);
    float step_=a0*(1-gf)-a0*0.5;                                                        // each year's layer ends in a lip and thins out towards the next
    float lip=a0*ss(0.0,w,gf)*exp(-gf*17.0), dark=a1*ss(1.0-5*w,1.0,gf)*(1-ss(1.0-w*0.6,1.0,gf)*0.5);
    float gm=(r+wob)*(88.0+h.x*9), micro=0.6*(vn(float2(gm,a*2.0))-0.5)+0.4*(vn(float2(gm*2.3+7,a*3.0))-0.5); micro*=0.55+0.9*vn(float2(a*2.0+9,r*9));   // fine growth lines between the years
    float silk=0.45*(vn(float2(a*44,r*5+h.x*9))-0.5)+0.55*(vn(float2(a*150,r*8))-0.5); silk*=ss(0.03,0.18,r);
    float soft=fbm(p*4.2+id*3.7+11)-0.5, cloud=fbm(float2(a*2.2,r*6)+id*2.0+5)-0.5, q=1-s.k;
    float t=1+q*(0.12*soft+0.22*cloud+G(9,0.24)*(0.45*step_+0.95*lip-0.35*dark)+0.16*micro+G(10,0.17)*silk);
    Shell o; float hue=0.5+0.9*soft+0.8*cloud+0.15*step_+0.3*silk*q; o.tr=mix(float3(0.90,0.94,1.02),float3(1.02,0.95,0.91),clamp(hue,0.0,1.0))*t;
    o.film=0.25*h.x+2.6*r+0.5*soft+0.06*step_+0.05*micro; o.tilt=q*(float2(fbm(p*5.0+id*5)-0.5,fbm(p*5.0+id*5+31)-0.5)*0.12+0.05*silk*float2(-d.y,d.x)/max(r,0.03)+(0.10*lip-0.08*dark+0.05*micro)*d/max(r,0.03));
    return o;
}
inline float3 film(float th, float c){ float x=th*c+0.10; return 0.5+0.5*cos(2*PI*(x*float3(1.0,1.18,1.36)+float3(0.02,0.36,0.62))); }   // pearl: pink, green, violet in turn

// what a shell makes of the light behind it: a blurred sun, cream and honey in the middle, then rose, and cool lilac away from it
inline float3 glow(float2 p, thread const S& s){
    float d=length((p-s.sun.xy)*float2(1.0,0.94)), R=s.sun.z;
    float hot=exp(-pow(d/(R+0.060),2.6)), ro=exp(-pow(d/(R+0.135),2.0));
    float3 c=mix(float3(0.165,0.105,0.400),float3(0.105,0.064,0.340),ss(0.25,1.05,p.y+0.35*(0.4-p.x)))*G(11,1.0);
    c+=float3(0.68,0.38,0.70)*0.52*exp(-pow(d/0.40,2.0)); c*=1-0.75*hot;
    c+=float3(1.06,0.60,0.36)*0.66*ro*(1-0.5*hot)+float3(1.06,0.86,0.52)*2.3*hot;
    return c*G(12,1.0);
}
inline float3 sky(float x){                                                              // x = distance from the rim of the sun
    const float at[7]={0.0,0.05,0.13,0.22,0.32,0.45,0.75};                                          // gold, honey, apricot, rose, orchid, violet, evening violet
    const float3 c[7]={float3(1.38,0.95,0.43),float3(1.30,0.79,0.30),float3(1.20,0.555,0.235),float3(0.93,0.290,0.300),float3(0.500,0.148,0.430),float3(0.155,0.076,0.500),float3(0.046,0.030,0.270)};
    x=clamp(x,0.0,0.749); int i=0; while(i<5&&x>=at[i+1]) i++; float f=(x-at[i])/(at[i+1]-at[i]);
    float3 a=sqrt(c[max(i-1,0)]),b=sqrt(c[i]),d=sqrt(c[i+1]),e=sqrt(c[min(i+2,6)]); float3 v=b+0.5*f*(d-a+f*(2*a-5*b+4*d-e+f*(3*(b-d)+e-a))); return v*v; }
// THE GLITTER. The water is laid out in rows that grow with nearness (row height = a fixed part of the distance to the horizon) and slide slowly towards us.
// Every cell of a row holds one wave facet at a time: a thin level lens that opens, flashes and closes in 0.1 to 0.4 s, then another one opens elsewhere in the cell.
inline uint uh(int x, int y, int z, uint s){ uint h=uint(x)*0x9E3779B1u^uint(y)*0x85EBCA77u^uint(z)*0x27D4EB2Fu^s*0xC2B2AE3Du; h^=h>>15; h*=0x2C1B3C6Du; h^=h>>12; h*=0x297A2D39u; return h^(h>>15); }
inline float b8(uint h, uint k){ return float((h>>k)&255u)/255.0; }
inline float swell(float ly, float X, float t){ return 0.50*sin(ly*13.0-t*1.25+X*1.1)+0.30*sin(ly*24.0-t*1.7-X*2.3+1.0)+0.20*sin(ly*7.0-t*0.6+X*3.1+4.0); }     // three slow swells
inline float path(float x, float k){ float a=x/(0.130*(0.46+0.44*min(k,2.0))); return 0.80*exp(-a*a)+0.20*exp(-a*a*0.13); }
constant float Y0=0.020;
inline float2 glint(float x, float ly, float y, float b, float asp, float run, uint s, float t, float px){          // → brightness, whiteness.  ly = log(y)
    float l=ly*b-run*t, j=floor(l), f=l-j, yr=exp((j+0.5+run*t)/b), hh=yr/b, w=hh*asp; int J=int(j); uint hr=uh(J,11,3,s);
    float u=x/w+b8(hr,0)*31.0+t*(b8(hr,8)-0.5)*0.5, i=floor(u), c=u-i, xc=x+(0.5-c)*w; int I=int(i); uint h0=uh(I,J,1,s);
    float ph=t*mix(1.35,2.9,b8(h0,0)*b8(h0,0))+b8(h0,8)*7.0, n=floor(ph), e=ph-n; uint h=uh(I,J,int(n)+17,s), h2=uh(I,J,int(n)+91,s+5u);
    float k=max(yr-Y0,0.0)/0.140, den=path(xc,k)*(0.74+0.42*swell(log(yr),xc/(yr+0.07),t))*mix(0.55,1.0,ss(0.0,0.45,k)); if(b8(h,0)>den*1.25) return 0;
    float on=mix(0.33,0.58,b8(h,8)), v=ss(0.0,0.22*on,e)*ss(on,0.45*on,e); if(v<=0) return 0;
    float cr=saturate(den*1.15-0.15), L=mix(0.13,0.48,b8(h,16)*mix(b8(h,16),1.0,cr))*mix(0.5,1.0,v), th=mix(0.055,0.23,b8(h,24)*mix(b8(h,24),1.0,cr*0.7))*mix(0.45,1.0,v)*hh; L=min(max(L,max(1.6*px,2.5*th)/w),0.48); float dx=(c-mix(L,1-L,b8(h2,0)))/L; if(abs(dx)>=1) return 0;
    float yc=mix(0.34,0.66,b8(h2,8))+(b8(h2,16)-0.5)*0.11*dx*dx, dy=abs(f-yc)*hh, pr=1-dx*dx, tt=max(th,0.5*px)*pr*mix(1.0,sqrt(pr),0.5);
    float cov=saturate((tt-dy)/px+0.5)*min(1.0,th*2.0/px), halo=0.30*pr*pr*exp(-dy*dy/(hh*hh*0.030))*ss(0.40,0.20,abs(f-0.5)); return ss(0.45,1.1,hh/px)*max(cov,halo)*float2(mix(0.55,1.0,b8(h2,24))*min(1.0,v*1.3),cov*saturate(0.25+den*1.3));
}
// the world outside, as a picture on the tile: morning sky, sun, sea. The same water as in the startup, one moment of it, with coarser glints the smaller the drawing
inline float3 sea(float2 p, thread const S& s){
    const float U=0.8125; float x=(p.x-s.sun.x)*U, y=(s.hz-p.y)*U, k=y/0.140, px=s.px*U, Y=y+Y0, ly=log(Y), t=s.t, sw=swell(ly,x/(Y+0.07),t), z=1-0.75*s.k;
    float fl=vn(float2(x/(Y+0.02)*2.0+3,ly*15.0))-0.5, f2=(vn(float2(x/(Y+0.012)*4.2,ly*37.0+5))-0.5)*z, f3=(vn(float2(x/(Y+0.012)*7.5+9,ly*88.0))-0.5)*z*z;
    float wv=(0.42*sw+0.80*fl+1.15*f2+1.0*f3)*min(k*5,1.0)*mix(1.0,0.6,s.k), d=max(length(float2(x*0.95,(s.sun.y-s.hz)*U+0.55*y))/U-s.sun.z+0.11*k+0.10*wv,0.0);
    float3 S=sky(d)*mix(float3(1),float3(1.0,0.66,0.92),ss(0.0,0.45,k)), c=S*mix(0.70,0.16,ss(0.0,0.75,k))*(1-0.30*wv)+float3(0.005,0.022,0.082)*ss(0.0,0.7,k);
    float pa=path(x,k), I=mix(min(1.15*pa,1.0)*0.62,ss(0.06,0.50,pa)*ss(-0.04,0.56,wv+0.62*pa-0.34),ss(0.0,0.40,k)*(1-0.6*s.k)); c*=1-0.55*I; c+=mix(float3(0.85,0.20,0.26),float3(1.26,0.66,0.215)*(1+1.10*f3+0.75*f2),ss(0.10,0.62,I))*I*0.92;
    const float B[11]={9.5,12.0,15.0,19.0,26.0,30.0,36.0,48.0,17.0,22.5,41.0}; float m=mix(0.62,0.34,s.k), gq=1-ss(0.50,0.64,s.k)*0.55, lyw=ly+0.018*sw; const float3 hot=float3(3.3,2.9,2.1), warm=float3(1.55,0.80,0.33);
    for(int i=0;i<11;i++){ float2 g=glint(x,lyw,Y,B[i]*m,5.5,0.5,uint(i)+1u,t*(0.8+0.05*i),px); c=mix(c,mix(warm,hot,g.y),g.x*gq); }
    if(s.k>0.5){                                                                             // the small drawings: the path as a few bold bars of light, straight under the sun
        const float4 M[24]={float4(0.07,0.000,0.045,0.030),float4(0.08,0.080,0.018,0.026),float4(0.17,-0.050,0.040,0.034),float4(0.18,0.042,0.036,0.034),float4(0.17,0.115,0.014,0.026),float4(0.295,0.004,0.074,0.038),float4(0.29,0.128,0.022,0.032),
            float4(0.42,-0.060,0.040,0.040),float4(0.43,0.052,0.052,0.042),float4(0.41,0.165,0.020,0.034),float4(0.57,-0.010,0.082,0.046),float4(0.575,0.134,0.030,0.040),float4(0.73,-0.066,0.042,0.048),float4(0.735,0.050,0.056,0.050),float4(0.72,0.190,0.028,0.042),float4(0.88,0.000,0.070,0.05),
            float4(0.35,0.235,0.016,0.030),float4(0.60,0.285,0.020,0.034), float4(0.10,0.000,0.078,0.055),float4(0.355,0.018,0.126,0.075),float4(0.36,0.215,0.024,0.05),float4(0.66,-0.010,0.112,0.085),float4(0.68,0.150,0.034,0.075),float4(0.90,0.010,0.150,0.06)};
        bool big=s.k<0.85; c*=1-0.35*pa; for(int i=big?0:18;i<(big?18:24);i++){ float dx=(x-M[i].y)/M[i].z; if(abs(dx)<1){ float hh=M[i].w*(1-dx*dx), o=ss(0.09,0.20,abs(M[i].y)); c=mix(c,mix(mix(float3(1.45,0.72,0.26),float3(3.0,2.4,1.45),ss(1.0,0.35,abs(dx))),float3(1.65,0.95,0.45),o),ss(hh+0.012,hh-0.012,abs(k-M[i].x))*0.95); } }
    }
    return c+float3(0.26,0.13,0.06)*exp(-k*30.0)*exp(-x*x/0.09);
}
inline float3 outside(float2 p, thread const S& s, bool sunOn){
    if(p.y<s.hz) return sea(p,s);
    float R=s.sun.z; float2 e=p-s.sun.xy; float d=length(e), v=(p.y-s.hz)/(1-s.hz);
    float3 c=sky(max(length(e*float2(0.95,1.0))-R,0.0)*(1.0+0.25*ss(0.0,0.9,v))+0.020*s.k)+float3(0.62,0.46,0.22)*exp(-max(d-R,0.0)/0.022)*0.8*(1-0.75*s.k);
    if(sunOn){ float f=ss(R+0.0022,R-0.0022,d); c=mix(c,mix(float3(2.9,2.65,2.15),float3(2.30,1.68,0.82),ss(0.60,1.0,d/R)),f); }
    return c;
}
inline float2 onTile(float3 rd, thread const S& s){ return s.eye.xy+rd.xy*(s.eye.z/max(-rd.z,0.02)); }
inline float3 env(float3 d, bool pearl){                                                   // the room behind us: one tall soft window high on the left
    float3 w=normalize(pearl?float3(-0.56,0.47,0.70):float3(-0.62,0.95,0.42)), a=normalize(cross(w,float3(0.35,1,0))), c=cross(a,w);
    float2 q=float2(dot(d,a),dot(d,c))/max(dot(d,w),0.01)/(pearl?float2(0.16,0.60):float2(0.55,0.50)); float k=dot(d,w)>0?exp(-pow(abs(q.x),4.0)-pow(abs(q.y),4.0)):0.0;
    return float3(0.030,0.019,0.085)+float3(0.075,0.045,0.22)*max(d.y,0.0)+(pearl?float3(0.70,0.62,1.0)*1.15:float3(0.60,0.48,1.0)*3.4)*k;
}
inline float3 key(float3 p, float3 n){ return float3(0.74,0.66,1.0)*max(dot(n,normalize(float3(-0.45,0.60,0.62))),0.0)*(0.65+0.55*ss(0.5,-0.1,p.x)*ss(0.2,1.0,p.y)); }
// light of the opening on the wood beside it: strongest at the far edge of the sash, thinning towards us
inline float3 spill(float3 p, float3 n, thread const S& s){
    if(p.x>s.xe+0.002||p.y<s.fy) return 0; float near=exp(-pow((p.y-s.sun.y)/0.34,2.0)); float x=s.xe-p.x;
    float jamb=max(n.x,0.0), dep=saturate(-p.z/s.th); float3 c=mix(float3(0.66,0.10,0.24),float3(1.50,0.86,0.22),near*(0.10+0.90*dep))*0.85;
    return c*jamb*(0.26+0.74*pow(dep,1.3))*(0.16+1.15*near)*(1-0.55*(1-s.k)*exp(-pow((dep-0.42)/0.035,2.0)));
}
inline float3 sunlight(float3 p, float3 n, thread const S& s, thread uint& rng){          // the low sun itself on floor and wood
    float2 x=rand2(rng); float a=2*PI*x.x, r=s.sun.z*sqrt(x.y); float2 q=s.sun.xy+r*float2(cos(a),sin(a)); float3 l=normalize(float3((q-s.eye.xy)/s.eye.z,-1)); float nl=dot(n,l); if(nl<=0) return 0;
    float tz=(s.zs-p.z)/l.z; float3 c=1; if(tz>0){ float3 h=p+l*tz; if(h.x<s.xe-0.004) c=float3(0.16,0.09,0.13); }
    float t=0.002, te=(-s.th-0.01-p.z)/l.z; for(int i=0;i<60&&t<te;i++){ float d=sashOnly(p+l*t,s); if(d<0.0004) return 0; t+=max(d,0.0008); }
    return c*nl*float3(1.0,0.72,0.34);
}
float3 trace(float3 ro, float3 rd, thread const S& s, constant U& u, thread uint& rng){
    float3 thr=1, L=0; bool pearl=false; float zb=s.zb;
    for(int b=0;b<6;b++){
        float ts=(s.zs-ro.z)/rd.z; if(!(ts>1e-4)||ro.x+rd.x*ts>s.xe-0.003) ts=1e9;
        float tf=rd.y<0?(s.fy-ro.y)/rd.y:1e9; if(!(tf>1e-4)||ro.z+rd.z*tf<zb+0.012||ro.z+rd.z*tf>s.ledge-0.012) tf=1e9; float tm=min(ts,tf);
        float t=0; bool hit=false; if(ro.z>s.ledge+0.004&&rd.z<0) t=(s.ledge+0.004-ro.z)/rd.z;
        for(int i=0;i<160;i++){ float3 q=ro+rd*t; float d=scene(q,s); if(d<0.00025){hit=true;break;} t+=d; if(t>tm||(q.z<-s.th-0.01&&rd.z<0&&q.y>s.fy+0.01&&rd.y>=0)||(q.z>0.01&&rd.z>0&&rd.y>=0)||q.z>s.ledge+0.02&&rd.z>0||q.z<zb-0.01&&rd.z<0) break; }
        if(hit&&(t>tm||(tm==tf&&tm<1e8&&abs(ro.y+rd.y*t-s.fy)<0.0008))) hit=false;
        if(!hit){
            if(tm>1e8){ L+=thr*(rd.z<0?outside(onTile(rd,s),s,true):env(rd,pearl)); break; }
            float3 p=ro+rd*tm;
            if(tm==tf){                                                                    // the floor: dark violet, polished
                float gr=(1-s.k)*(fbm(p.xz*float2(4,110))-0.5); float3 n=normalize(float3(0.006*(vn(p.xz*float2(9,40))-0.5),1,0.006*(vn(p.xz*float2(9,40)+9)-0.5)));
                float c=max(-dot(n,rd),0.0), fr=0.05+0.95*pow(1-c,5.0), ps=clamp(0.3+fr,0.0,0.85); float edge=ss(zb,zb+0.010,p.z);
                if(rand(rng)<ps){ float3 r=reflect(rd,ggxH(n,0.065+0.03*gr,rng)); if(r.y<=0) break; thr*=fr/ps*G(14,0.80)*float3(1.0,0.80,0.52)*(float3(0.17,0.13,0.52)+float3(0.83,0.87,0.48)*exp(-pow((s.eye.x+(p.x-s.eye.x)*s.eye.z/(s.eye.z-p.z)-s.sun.x)/float3(0.225,0.185,0.17),2.0))); rd=r; }
                else { float3 al=float3(0.042,0.024,0.130)*(1+0.4*gr); thr*=(1-fr)/(1-ps); L+=thr*(al*0.5+float3(0.200,0.150,0.055)*(1+0.35*gr))*G(15,38.0)*exp(-pow((s.eye.x+(p.x-s.eye.x)*s.eye.z/(s.eye.z-p.z)-s.sun.x)/float3(0.185,0.155,0.18),2.0))*sunlight(p,n,s,rng)+thr*al*0.55*key(p,n); thr*=al; rd=cosHemi(n,rng); }
                pearl=false; ro=p+n*0.0006; continue; }
            float2 id, q=cell(p.xy,s,id); Shell sh=shell(p.xy,id,s); float f=rd.z<0?1.0:-1.0;
            float3 n=normalize(float3(sh.tilt*f,f)); float c=abs(dot(n,rd)), fr=0.045+0.955*pow(1-c,5.0), ps=b==0?0.30:0.0;
            if(f<0) break;
            if(rand(rng)<ps){ float3 r=reflect(rd,ggxH(n,0.17,rng)); if(r.z<=0) r.z=-r.z; thr*=fr/ps*mix(float3(1),film(sh.film,c)*2.0,0.65)*1.5; rd=r; ro=p+float3(0,0,0.0006); pearl=true; continue; }
            float2 lp=ro.xy; (void)lp; float2 e=float2(s.aw,s.ah)*0.5-abs(q); float vg=ss(-0.004,0.030,min(e.x,e.y));             // the frame behind the shell takes a little light at the rim
            float2 at=b==0?s.eye.xy+(p.xy-s.eye.xy)*s.eye.z/(s.eye.z-p.z):p.xy;
            L+=thr*(1-fr)/(1-ps)*sh.tr*glow(at,s)*mix(0.50,1.0,vg)*mix(float3(0.93,0.97,1.08),float3(1.09,0.97,0.95),0.5+0.5*(1-s.k)*cos(6.2832*sh.film)); break;
        }
        float3 p=ro+rd*t, n=nrm(p,s); float c=max(-dot(n,rd),0.0), gr=(1-s.k)*(fbm(p.y<s.fy+0.001?p.xy*float2(3,80):p.x>s.x1+0.004?p.yx*float2(3,60):p.xy*float2(4,70))-0.5);
        float fr=0.045+0.955*pow(1-c,5.0), ps=clamp(0.25+fr,0.0,0.9);
        if(rand(rng)<ps){ float3 hh=ggxH(n,0.22+0.08*gr,rng), r=reflect(rd,hh); if(dot(r,n)<=0) break; thr*=(0.045+0.955*pow(1-max(-dot(rd,hh),0.0),5.0))/ps; rd=r; pearl=false; }
        else { float3 al=float3(0.060,0.034,0.175)*(1+0.30*gr); thr*=(1-fr)/(1-ps); L+=thr*(al*key(p,n)*(p.y<s.fy+0.001?1.50-1.2*(s.fy-p.y):1.0)+spill(p,n,s)); thr*=al; rd=cosHemi(n,rng); pearl=false; }
        ro=p+n*0.0006;
        if(b>2){ float m=min(max(thr.x,max(thr.y,thr.z))*4,0.95); if(rand(rng)>m) break; thr/=m; }
    }
    return min(L,float3(6));
}
inline float3 tone(float3 x){ float l=max(x.x,max(x.y,x.z)); float k=l<0.62?1.0:(0.62+0.38*(1-exp(-(l-0.62)/0.50)))/l; float3 y=x*k; return mix(y,float3(max(y.x,max(y.y,y.z))),ss(1.1,3.2,l)*0.55); }

float4 shade(float2 px, constant U& u, thread uint& rng){
    rng=(rng^(uint(px.x)*0x9E3779B1u)^(uint(px.y)*0x85EBCA77u))+u.sample*0xC2B2AE3Du; rand(rng); rand(rng);
    S s; s.p=u.p; s.k=u.p[0]; float k=s.k;
    s.xe=G(1,mix(0.425,0.43,k)); s.x1=G(2,mix(0.347,0.325,k)); s.aw=s.ah=G(3,mix(0.455,0.43,k)); s.bar=mix(0.044,0.078,k); s.yb=mix(0.207,0.225,k); s.th=G(4,0.12); s.fy=mix(0.135,0.135,k); s.rnd=0.0035; s.rin=0.010; s.zs=-0.045; s.ledge=G(13,0.30); s.zb=-s.th-0.05;
    s.sun=float3(G(5,0.545),G(6,0.525),G(7,mix(0.160,0.168,k))); s.hz=G(8,0.300); s.eye=float3(0.93,s.hz,1.30); s.px=0.6/u.res.x; s.t=37.6+u.time;
    const int N=16; float3 acc=0;
    for(int i=0;i<N;i++){
        float2 q=px+(rand2(rng)-0.5)*1.0;
        if(i<1){ float2 x=rand2(rng); float a=2*PI*x.x, rr=u.res.x*0.035*(1/sqrt(1-0.98*x.y)-1); q+=rr*float2(cos(a),sin(a)); }     // the lens: a little bloom
        float2 v=float2(q.x/u.res.x,1-q.y/u.res.y); acc+=trace(s.eye,normalize(float3(v,0)-s.eye),s,u,rng);
    }
    return float4(clamp(tone(acc/N),0.0,1.0),1);
}

// Capiz startup, GOLDEN MORNING: the sun behind the shell. The icon's own window, filling the app window.
// The low sun is first only a honey glow in the shells; the front sash glides aside and, where its edge passes, the same sun stands clear over a glittering sea.
// Then the sashes part, we lean out over the ledge, and the app appears inside the sunlight; the light leaves last, with the sashes.
//   p0 = second at which the app is ready · p1 = 1 in light mode · p2 = pixels per point.   One sample per pixel, all analytic.
// Space: q = place on the picture in units of the window height, from the middle of the window and the horizon, y DOWN.
// The front sash stands at distance 1 from the eye. A thing at distance d and place X is seen at q = c + (X-c)/d, c = the eye.
inline uint uh(int x, int y, int z, uint s){ uint h=uint(x)*0x9E3779B1u^uint(y)*0x85EBCA77u^uint(z)*0x27D4EB2Fu^s*0xC2B2AE3Du; h^=h>>15; h*=0x2C1B3C6Du; h^=h>>12; h*=0x297A2D39u; return h^(h>>15); }
inline float hs(float2 p){ int2 k=int2(floor(p*256.0+0.5)); return float(uh(k.x,k.y,0,4u)>>8)/16777216.0; }   // a random number 0..1 for a place, the same every time
inline float vn(float2 p){ float2 i=floor(p),f=p-i; f=f*f*(3-2*f); return mix(mix(hs(i),hs(i+float2(1,0)),f.x),mix(hs(i+float2(0,1)),hs(i+float2(1,1)),f.x),f.y); }
inline float ss(float a, float b, float x){ x=saturate((x-a)/(b-a)); return x*x*(3-2*x); }
inline float box(float2 p, float2 b, float r){ float2 q=abs(p)-b+r; return min(max(q.x,q.y),0.0)+length(max(q,0.0))-r; }
inline float seg(float2 p, float2 a, float2 b){ float2 d=b-a; return length(p-a-d*saturate(dot(p-a,d)/dot(d,d))); }
inline float ease(float x, float a, float b){ x=saturate(x); float p=pow(x,a), q=pow(1-x,b); return p/(p+q); }

constant float TILE=0.8125, R0=0.160, TH=0.106, RAIL=0.050, STILE=0.064, BAR=0.036, P=0.406, ZN=0.767;      // TILE = the icon's tile, in window heights; the rest are measured on the icon
struct T { float day, t, e, un, rise, amp, soft, D, h, xl, xr, xl0, xr0, zoom, lt; float2 c, sun; };

inline float3 tone(float3 x, float day){ float l=max(x.x,max(x.y,x.z)), a=mix(0.62,0.80,day); float k=l<a?1.0:(a+(1-a)*(1-exp(-(l-a)/mix(0.50,0.30,day))))/l; float3 y=x*k; return mix(y,float3(max(y.x,max(y.y,y.z))),ss(1.1,3.2,l)*0.55); }
constant float AT[7]={0.0,0.05,0.13,0.22,0.32,0.45,0.75};                                     // gold, honey, apricot, rose, orchid, violet, evening violet
constant float3 CN[7]={float3(1.38,0.95,0.43),float3(1.30,0.79,0.30),float3(1.20,0.555,0.235),float3(0.93,0.290,0.300),float3(0.500,0.148,0.430),float3(0.155,0.076,0.500),float3(0.046,0.030,0.270)};
constant float3 CD[7]={float3(1.16,0.88,0.50),float3(1.17,0.86,0.51),float3(1.12,0.75,0.55),float3(1.04,0.65,0.64),float3(0.92,0.59,0.79),float3(0.74,0.59,0.93),float3(0.65,0.60,0.95)};
inline float3 sky(float x, float day){                                                       // the icon's sky: x = distance from the rim of the sun, in tiles
    x=clamp(x,0.0,0.749); int i=x<0.13?(x<0.05?0:1):x<0.22?2:x<0.32?3:x<0.45?4:5; float f=(x-AT[i])/(AT[i+1]-AT[i]); int j=max(i-1,0), k=min(i+2,6);
    float3 a=sqrt(mix(CN[j],CD[j],day)),b=sqrt(mix(CN[i],CD[i],day)),d=sqrt(mix(CN[i+1],CD[i+1],day)),e=sqrt(mix(CN[k],CD[k],day));
    float3 v=b+0.5*f*(d-a+f*(2*a-5*b+4*d-e+f*(3*(b-d)+e-a))); return v*v; }
// what the shells make of the sun behind them: cream, honey, rose, and cool lilac away from it
inline float3 glow(float2 q, thread const T& s){
    float2 v=(q-s.sun)*float2(1.0,0.94)/TILE; float d=length(v), hot=exp(-pow(d/(R0+0.060),2.6)), ro=exp(-d*d/0.110);
    float3 c=mix(mix(float3(0.150,0.095,0.375),float3(0.088,0.053,0.300),ss(0.15,-0.62,q.y)),float3(0.64,0.60,0.90),s.day)*mix(mix(0.62,0.90,s.day),1.0,s.rise);
    c+=mix(float3(0.68,0.38,0.70),float3(0.18,0.12,0.11),s.day)*0.62*exp(-d*d/0.22)*s.amp; c*=1-0.75*hot*s.amp*(1-0.7*s.day);
    return c+(mix(float3(1.06,0.60,0.36),float3(0.46,0.29,0.13),s.day)*0.68*ro*(1-0.5*hot)+mix(mix(float3(1.00,0.60,0.44),float3(1.06,0.86,0.52),s.rise),float3(0.70,0.57,0.32),s.day)*1.55*hot)*s.amp;
}
struct Shell { float3 tr; float film, relief; };
inline Shell shell(float2 d, float2 id, float e){                                             // d = place from the point the shell grew from, in tiles
    float2 h=float2(hs(id+3.7),hs(id*1.37+19.1)); float r=length(d), a=atan2(d.y,-d.x), fine=ss(0.0030,0.0010,e);
    float wob=0.034*(vn(float2(a*1.9+h.y*20,r*2.0))-0.5)+0.012*(vn(float2(a*6+h.x*20,r*7))-0.5);
    float g=(r+wob)*(13.0+3.0*h.y); g+=1.2*vn(float2(g*0.7,h.x*31)); float gi=floor(g), gf=g-gi, w=max(0.035,e*18), a0=0.25+0.75*hs(float2(gi,id.y*5+id.x*3+3)), a1=0.25+0.75*hs(float2(gi+1,id.y*5+id.x*3+3));
    float lip=a0*ss(0.0,w,gf)*exp(-gf*15.0), dark=a1*ss(1.0-5*w,1.0,gf)*(1-0.5*ss(1.0-w*0.6,1.0,gf)), stp=a0*(0.5-gf);
    float micro=(vn(float2((r+wob)*96,a*2.0))-0.5)*(0.5+0.8*h.x), silk=0.45*(vn(float2(a*44,r*5+h.x*9))-0.5)+0.55*fine*(vn(float2(a*130,r*8))-0.5); silk*=ss(0.03,0.18,r);
    float cloud=vn(float2(a*2.2,r*6)+id*2.0+5)-0.5;
    Shell o; o.tr=mix(float3(0.90,0.94,1.02),float3(1.02,0.95,0.91),saturate(0.5+0.7*cloud+0.15*stp+0.3*silk))*(1+0.20*cloud+0.24*(0.45*stp+0.95*lip-0.35*dark)+0.15*micro+0.17*silk)*(0.90+0.20*h.y);
    o.film=0.25*h.x+2.6*r+0.3*cloud; o.relief=lip-0.8*dark+0.5*micro; return o;
}
inline float3 wood(thread const T& s){ return mix(float3(0.040,0.0235,0.128),float3(0.560,0.490,0.770),s.day)*mix(mix(0.80,0.93,s.day),1.0,s.rise); }
// THE GLITTER. The water is laid out in rows that grow with nearness (row height = a fixed part of the distance to the horizon) and slide slowly towards us.
// Every cell of a row holds one wave facet at a time: a thin level lens that opens, flashes and closes in 0.1 to 0.4 s, then another one opens elsewhere in the cell.
inline float b8(uint h, uint k){ return float((h>>k)&255u)/255.0; }
inline float swell(float ly, float X, float t){ return 0.50*sin(ly*13.0-t*1.25+X*1.1)+0.30*sin(ly*24.0-t*1.7-X*2.3+1.0)+0.20*sin(ly*7.0-t*0.6+X*3.1+4.0); }     // three slow swells
inline float path(float x, float k){ float a=x/(0.130*(0.46+0.44*min(k,2.0))); return 0.80*exp(-a*a)+0.20*exp(-a*a*0.13); }
constant float Y0=0.020;
__attribute__((noinline)) float2 glint(float x, float ly, float y, float b, float asp, float run, uint s, float t, float px){          // → brightness, whiteness.  ly = log(y)
    float l=ly*b-run*t, j=floor(l), f=l-j, yr=exp((j+0.5+run*t)/b), hh=yr/b, w=hh*asp; int J=int(j); uint hr=uh(J,11,3,s);
    float u=x/w+b8(hr,0)*31.0+t*(b8(hr,8)-0.5)*0.5, i=floor(u), c=u-i, xc=x+(0.5-c)*w; int I=int(i); uint h0=uh(I,J,1,s);
    float ph=t*mix(1.35,2.9,b8(h0,0)*b8(h0,0))+b8(h0,8)*7.0, n=floor(ph), e=ph-n; uint h=uh(I,J,int(n)+17,s), h2=uh(I,J,int(n)+91,s+5u);
    float k=max(yr-Y0,0.0)/0.140, den=path(xc,k)*(0.74+0.42*swell(log(yr),xc/(yr+0.07),t))*mix(0.55,1.0,ss(0.0,0.45,k)); if(b8(h,0)>den*1.25) return 0;
    float on=mix(0.33,0.58,b8(h,8)), v=ss(0.0,0.22*on,e)*ss(on,0.45*on,e); if(v<=0) return 0;
    float cr=saturate(den*1.15-0.15), L=mix(0.13,0.48,b8(h,16)*mix(b8(h,16),1.0,cr))*mix(0.5,1.0,v), th=mix(0.055,0.23,b8(h,24)*mix(b8(h,24),1.0,cr*0.7))*mix(0.45,1.0,v)*hh; L=min(max(L,max(1.6*px,2.5*th)/w),0.48); float dx=(c-mix(L,1-L,b8(h2,0)))/L; if(abs(dx)>=1) return 0;
    float yc=mix(0.34,0.66,b8(h2,8))+(b8(h2,16)-0.5)*0.11*dx*dx, dy=abs(f-yc)*hh, pr=1-dx*dx, tt=max(th,0.5*px)*pr*mix(1.0,sqrt(pr),0.5);
    float cov=saturate((tt-dy)/px+0.5)*min(1.0,th*2.0/px), halo=0.30*pr*pr*exp(-dy*dy/(hh*hh*0.030))*ss(0.40,0.20,abs(f-0.5)); return ss(0.45,1.1,hh/px)*max(cov,halo)*float2(mix(0.55,1.0,b8(h2,24))*min(1.0,v*1.3),cov*saturate(0.25+den*1.3));
}
constant float4 LAY[9]={float4(8.6,5.0,0.35,0.80),float4(11.0,6.0,0.45,0.90),float4(13.6,6.0,0.55,0.95),float4(17.0,5.5,0.70,1.00),float4(20.0,5.5,0.80,1.05),float4(23.0,5.0,0.90,1.10),float4(28.0,4.8,1.00,1.10),float4(34.0,4.5,1.10,1.15),float4(45.0,4.2,1.30,1.20)};   // rows per e-fold of nearness, width to height of a cell, drift, pace
__attribute__((noinline)) float3 sea(float2 q, thread const T& s){
    float zs=1+0.45*(s.zoom-1), x=(q.x-s.sun.x)/zs, y=q.y/zs, k=y/0.140, px=s.e/zs, Y=y+Y0, ly=log(Y), t=s.t+20.0, sw=swell(ly,x/(Y+0.07),t);
    float a1=ss(1.6,0.5,px*26/Y), fl=vn(float2(x/(Y+0.02)*2.0+t*0.12,ly*15.0-t*0.5))-0.5, f2=(vn(float2(x/(Y+0.012)*4.2-t*0.22,ly*37.0-t*1.0))-0.5)*a1, f3=(vn(float2(x/(Y+0.012)*7.5+t*0.3,ly*88.0-t*1.9))-0.5)*ss(1.6,0.5,px*62/Y);       // the calm face of the water: long soft undulations
    float wv=(0.42*sw+0.80*fl+1.15*f2+1.0*f3)*min(k*5,1.0), H=-s.sun.y/zs, d=max(length(float2(x*0.95,H+0.55*y))/TILE-R0+0.11*k+0.10*wv,0.0); float3 S=sky(d,s.day)*mix(float3(1),float3(1.0,0.66,0.92),ss(0.0,0.45,k)*(1-s.day));
    float3 c=mix(S*mix(0.70,0.16,ss(0.0,0.75,k))*(1-0.30*wv)+float3(0.005,0.022,0.082)*ss(0.0,0.7,k),S*mix(0.86,0.50,ss(0.0,0.8,k))*(1-0.20*wv)+float3(0.015,0.085,0.170)*ss(0.0,0.6,k),s.day);
    float pa=path(x,k), I=mix(pa*0.62,ss(0.06,0.50,pa)*ss(-0.04,0.56,wv+0.62*pa-0.36),ss(0.0,0.40,k)); c*=1-0.55*I*(1-s.day); c+=mix(mix(float3(0.85,0.20,0.26),float3(1.26,0.66,0.215)*(1+1.10*f3+0.75*f2),ss(0.10,0.62,I)),float3(0.62,0.40,0.11),s.day)*I*0.92;      // the sun drawn out on the wave faces: gold where it is strong, rose where it thins
    float lyw=ly+0.018*sw; float2 g=0; float3 hot=mix(float3(3.3,2.9,2.1),float3(2.4,2.2,1.7),s.day), warm=mix(float3(1.55,0.80,0.33),float3(1.30,0.92,0.52),s.day);
    for(int i=0;i<9;i++){ const float4 l=LAY[i]; g=glint(x,lyw,Y,l.x,l.y,l.z,uint(i)+1u,t*l.w,px); c=mix(c,mix(warm,hot,g.y),g.x); }
    return c+mix(float3(0.26,0.13,0.06),float3(0.10,0.07,0.03),s.day)*exp(-k*30.0)*exp(-x*x/0.09);
}
// the world outside, on the picture: morning sky, sun, sea
inline float3 outside(float2 q, thread const T& s){
    float2 v=(q-s.sun)/(TILE*s.zoom); float d=length(v), px=s.e/(TILE*s.zoom);
    float up=saturate(-q.y/0.62), rim=max(d-R0,0.0);
    float3 a0=sky(max(length(v*float2(0.90,1.0))-R0,0.0)*(1+0.25*up),s.day)+mix(float3(0.62,0.46,0.22),float3(0.10,0.08,0.04),s.day)*exp(-rim/0.022)*0.8;
    float w=max(px*0.7,0.11*s.soft); a0=mix(a0,mix(float3(2.9,2.65,2.15),float3(2.30,1.68,0.82),ss(0.60,1.0,d/R0)),mix(ss(R0+w,R0-w,d),exp(-d*d/(R0*R0*0.80)),s.soft)); if(q.y<0.0||s.soft>=1) return a0;
    return mix(sea(q,s),a0*mix(float3(1),float3(1.0,0.62,0.74),(1-s.day)*2.8*s.soft*(1-s.soft)*ss(0.0,0.10,q.y)),s.soft);         // the sea dissolves into the light through rose
}
// the shimmer the water throws back on wood: soft level bars of light that wander and part
inline float ripple(float2 p, float t){ float a=vn(float2(p.x+0.6*sin(p.y*0.35+t*0.8),p.y-t*1.1)), b=vn(float2(p.x*1.7-t*0.35+5.0,p.y*1.6+t*0.9+9.0)); float r=1-abs(a+b-1.0)*3.2; return r>0?r*r*(3-2*r):0.0; }
// a sash. edge = its meeting side, dir = -1 it grows to the left, +1 to the right; dist = its distance from the eye
inline float3 sash(float2 q, float edge, float hold, float dir, float dist, float hd, float id0, thread const T& s){
    float e=s.e*dist; float2 X=float2(s.c.x+(q.x-s.c.x)*dist,q.y*dist); float a=(X.x-edge)*dir, b=s.h-RAIL-X.y;
    float2 c=float2((a-STILE+BAR*0.5)/P,(b+BAR*0.5)/P), id=max(floor(c),0.0), p=(c-id-0.5)*P; const float hf=(P-BAR)*0.5; float d=box(p,float2(hf),0.0075);
    float3 G=glow(q,s), wd=wood(s), col=0;
    // lacquered wood: calm face, one fine lit edge above, the glow of the shells creeping round the opening
    if(d>-e){ float gr=(a<STILE||(abs(p.x)>hf&&abs(p.y)<hf)?vn(float2(a*150,X.y*7)):vn(float2(a*7,b*150)))-0.5;
    col=wd*(1.0+mix(0.10,0.045,s.day)*gr+0.22*ss(0.35,-0.65,q.y)*ss(0.6,-0.9,q.x)-0.10*s.day);
    float bev=exp(-pow((d-0.0016)/max(0.0016,e*0.8),2.0)); bool ho=abs(p.y)-hf>abs(p.x)-hf; float lit=ho?(p.y<0?1.0:-0.55):((p.x*dir<0)?0.35:-0.25);
    col+=wd*bev*lit*mix(1.3,0.32,s.day)+G*0.09*exp(-max(d,0.0)/0.010)*(1-0.6*s.day); }
    if(d<e){
        const float rec=0.045; float2 X2=float2(s.c.x+(q.x-s.c.x)*(dist+rec),q.y*(dist+rec)); float a2=(X2.x-edge)*dir, b2=s.h-RAIL-X2.y; float2 p2=(float2((a2-STILE+BAR*0.5)/P,(b2+BAR*0.5)/P)-id-0.5)*P; float d2=box(p2,float2(hf),0.004);
        // the shell grew from a point towards the sun (as the window stands while it waits), so rings and fibres run out from the light
        float2 mid=float2((id.x+0.5)*P+STILE-BAR*0.5,s.h-RAIL+BAR*0.5-(id.y+0.5)*P), so=float2((0.30*(1-hd)-hold)*dir,-0.200*hd+s.h-0.165); float2 to=so-mid; float l=length(to); to*=min(l,0.300+0.05*hs(id+id0))/max(l,1e-3);
        float2 g=(float2(a2,X2.y)-mid-to-0.040*(float2(hs(id+id0+1.3),hs(id*1.7+id0))-0.5))/TILE; g.x=-g.x; Shell S=shell(float2(g.x,-g.y),id+id0,e/TILE); S.tr=mix(S.tr,float3(0.98,0.96,0.98),0.42*s.day);
        float vg=ss(0.004,-0.024,d2); float3 pc=G*S.tr*mix(0.50,1.0,vg)*mix(float3(0.93,0.97,1.08),float3(1.09,0.97,0.95),0.5+0.5*cos(6.2832*S.film));
        float sh=exp(-pow((p2.x*0.75+p2.y*0.55*dir+q.x*0.35+0.10+0.03*sin(s.t*0.31+id0)+0.05*S.relief)/0.085,2.0));                                      // the room's window, reflected in the pearl
        pc+=mix(float3(0.040,0.032,0.066),float3(0.05,0.05,0.06),s.day)*sh*(0.6+0.8*(0.5+0.5*cos(6.2832*(S.film*float3(1,1.18,1.36)+float3(0.1,0.45,0.7)))));
        float top=saturate(p2.y/hf*0.5+0.5); float3 wall=wd*mix(0.85,0.30,top)+G*mix(0.10,0.03,saturate(d2/0.012));
        float3 o=mix(wall,pc,ss(e*0.7,-e*0.7,d2)); o*=1-0.35*exp(min(d,0.0)/0.0045);
        col=mix(o,col,ss(-e*0.6,e*0.6,d));
    }
    return col*mix(0.62,1.0,ss(-0.004,0.050,s.h-X.y));                                        // darker towards the ledge
}
// the free edge of a sash, seen from the side: the light of the opening lies on it, brightest at the far corner
inline float3 jamb(float dep, float y, thread const T& s){
    float near=exp(-pow((y-s.sun.y)/0.30,2.0)); float3 c=mix(float3(0.60,0.13,0.25),float3(1.30,0.82,0.30),near*(0.15+0.85*saturate(dep)))*0.90;
    float3 n=c*mix(1.0,pow(saturate(dep),1.3),mix(0.74,1.0,ss(0.25,0.70,s.un)))*mix(1.0,pow(saturate(dep),2.0),ss(0.35,0.80,s.un))*(0.16+1.15*near)*(1-0.5*exp(-pow((dep-0.42)/0.045,2.0)))*(0.92+0.24*ripple(float2(dep*0.14,y*24),s.t)*(1-ss(0.05,0.35,s.un)));
    return wood(s)*mix(0.45,0.80,s.day)+mix(n,n*float3(0.58,0.44,0.30)+0.04,s.day)*s.lt;
}
// gold does not fade to brown: while the light thins it cools, gold to rose to violet
inline float3 dusk(float x){ return mix(mix(float3(1.00,0.62,0.34),float3(1.00,0.31,0.40),ss(0.03,0.32,x)),float3(0.36,0.20,0.95),ss(0.22,0.70,x)); }          // x = how far the light has thinned
inline float name(float2 p, float t, thread float& lit){                                       // CAPIZ in monoline capitals, cap height 100, y down, centred
    const float trk=104, sw=4.6; p.x+=349; p.y+=50; float d,n=0,dd,x0; float2 q=p-50; const float a=0.86;
    { float an=abs(atan2(q.y,q.x)); d=an>a?abs(length(q)-50):length(float2(q.x,abs(q.y))-50*float2(cos(a),sin(a))); } x0=80+trk;
    q=p-float2(x0,0); dd=min(min(seg(q,float2(0,100),float2(38,0)),seg(q,float2(38,0),float2(76,100))),seg(q,float2(13,66),float2(63,66))); if(dd<d){d=dd;n=1;} x0+=76+trk;
    q=p-float2(x0,0); dd=min(min(seg(q,float2(0,0),float2(0,100)),seg(q,float2(0,0),float2(31,0))),seg(q,float2(0,58),float2(31,58))); { float2 b=q-float2(31,29); if(b.x>0) dd=min(dd,abs(length(b)-29)); } if(dd<d){d=dd;n=2;} x0+=60+trk;
    q=p-float2(x0,0); dd=seg(q,float2(0,0),float2(0,100)); if(dd<d){d=dd;n=3;} x0+=trk;
    q=p-float2(x0,0); dd=min(min(seg(q,float2(0,0),float2(66,0)),seg(q,float2(66,0),float2(0,100))),seg(q,float2(0,100),float2(66,100))); if(dd<d){d=dd;n=4;}
    lit=ss(0.0,1.0,(t-0.34-0.070*n)/0.42); return d-sw;
}

float4 shade(float2 px, constant U& u, thread uint& rng){
    T s; s.t=u.time; float p0=u.p[0]>0?u.p[0]:1.1; s.day=u.p[1]; s.un=max((s.t-p0)/0.8,0.0); float un=s.un, t=s.t; if(un>=1) return 0;
    float W=u.res.x, H=u.res.y, Un=min(H,W*0.95); s.e=1/Un; float2 q=(px-float2(0.5*W,0.60*H))/Un; float wx=0.5*W/Un, wy=0.40*H/Un;
    // the sun climbs behind the shells; while we wait it breathes a little, never in a loop
    float w=max(t-0.95,0.0); s.rise=1-pow(1-saturate(t/0.95),2.6); s.amp=mix(0.38,1.0,s.rise)*(1+0.045*(1-exp(-w))*(sin(w*0.83)+sin(w*0.51+1.0)-0.84));
    { float k=saturate((t+0.05)/1.0); s.sun=float2(0.125*(1-ease(k,1.5,2.2)),mix(0.030,-0.200,1-pow(1-k,2.6))); }
    // act one: the front sash glides aside and settles
    s.xr0=0.310; s.xl0=-0.064; float o=ease((t-0.08)/0.92,2.1,2.8), set=saturate((t-0.80)/0.34); s.xl=mix(s.xr0+0.052,s.xl0,o)-0.0065*sin(PI*set)*sin(PI*set)*(1-set)*2; s.xr=s.xr0;
    // act two: a breath, then both run apart, the front one first; we step up to the opening and lean out over the ledge
    float br=ss(0.0,0.07,un)*(1-ss(0.07,0.18,un)), gl=ease((un-0.05)/0.93,2.1,1.35), grr=ease((un-0.115)/0.90,2.1,1.35);
    s.D=0.44*ease((un-0.06)/1.10,1.9,1.5); s.h=0.165+0.36*ease((un-0.10)/0.95,1.9,1.6); s.c=float2(mix(0.30,0.06,ss(0.05,0.8,un)),0);
    float far=(wx+0.10)*(1-0.44+TH)+0.10; s.xl+=0.0050*br-(far+s.xl0)*gl; s.xr+=-0.0035*br+(far*1.10-s.xr0)*grr;
    s.zoom=1+1.5*ease((un-0.08)/1.0,1.8,1.3); s.sun.y*=1-0.25*ss(0.1,0.8,un); s.lt=ss(0.30,0.85,t)*(1-0.55*ss(0.35,0.85,un)); s.soft=ss(0.26,0.62,un);
    float df=1-s.D, dr=1+TH+0.02-s.D, dn=ZN-s.D, db=1+2*TH+0.06-s.D;
    // outside. The far evening goes first, it has the colour of the app; the light draws in towards the sun, and the sun is the last to go
    float gL=s.c.x+(s.xl-s.c.x)/(df+TH), al=1, thin=1, k=1; float3 col=0;
    if(un>0){ float2 v=(q-s.sun)/(TILE*s.zoom); float x=length(v*float2(0.86,1.0)), f=mix(0.95,-0.10,ss(0.22,0.88,un)); thin=1-ss(f-0.16,f+0.30,x); k=1-ss(0.52,0.90,un); }
    float aL,aR; { float X=s.c.x+(q.x-s.c.x)*df, Y=q.y*df; aL=ss(s.e*df*0.6,-s.e*df*0.6,X-s.xl)*ss(s.e*df*0.6,-s.e*df*0.6,Y-s.h); X=s.c.x+(q.x-s.c.x)*dr; Y=q.y*dr; aR=ss(-s.e*dr*0.6,s.e*dr*0.6,X-s.xr)*ss(s.e*dr*0.6,-s.e*dr*0.6,Y-s.h); }
    if(aL<1&&aR<1&&thin>0){ float3 c=outside(q,s); float hi=max(c.x,max(c.y,c.z)), m=(1-thin)*1.15+0.95*ss(0.56,0.86,un)+0.7*saturate((c.z-c.y)/max(hi,1e-3)*1.5-0.15)*ss(0.25,0.5,un), cool=ss(0.24,0.42,un)*(1-s.day)*ss(0.02,0.42,m); float3 du=hi*mix(1.0,0.62,ss(0.52,0.76,un))*dusk(m); du.z=max(du.z,c.z*saturate((c.z-c.y)/max(hi,1e-3)*3.0)); c=mix(c,du,cool);
        col=tone(c*mix(thin*k,1.0,s.day),s.day); float lum=max(col.x,max(col.y,col.z)); al=mix(mix(1.0,saturate(lum*1.12),ss(0.18,0.55,un)),thin*(1-ss(0.60,0.95,un)),s.day); col*=mix(1.0,al,s.day); } else if(un>0) al=0;
    // the ledge
    if(q.y>0){ float dfl=s.h/q.y; if(dfl<db+0.01){ float3 fl; float on=ss(-s.e,s.e,q.y-s.h/db)*(1-ss(0.42,0.66,un)); float3 wd=wood(s);
        if(dfl>dn){ float X=s.c.x+(q.x-s.c.x)*dfl, yf=s.h/(df+TH), k=max(q.y-yf,0.0);
            float xs=s.sun.x+(q.x-s.sun.x)*yf/max(q.y,yf), pen=0.004+0.30*k, fan=ss(gL-pen,gL+pen,xs)*ss(s.c.x+(s.xr-s.c.x)/dr+pen,s.c.x+(s.xr-s.c.x)/dr-pen,xs);
            float v=(q.x-s.sun.x)/(TILE*s.zoom), g=exp(-v*v/0.045), gr=vn(float2(X*9,dfl*190))-0.5; float2 mq=float2(q.x,2*yf-q.y-0.03); float mw=0.012+0.55*k, ml=ss(-mw,mw,gL-q.x)+ss(-mw,mw,q.x-s.c.x-(s.xr-s.c.x)/dr);
            fl=wd*(mix(0.62,0.80,s.day)+mix(0.25,0.10,s.day)*gr)+glow(mq,s)*float3(0.15,0.105,0.165)*saturate(ml)*(1-0.85*fan*s.lt)*mix(1.0,0.5,s.day)*exp(-k/0.10);
            float3 mi=mix(float3(0.42,0.108,0.145)*(0.18+0.82*exp(-v*v/0.090))+float3(0.86,0.58*pow(g,0.22),0.12)*g,float3(0.42,0.26,0.06)*(0.4+0.6*g)+0.10*g,s.day); fl*=mix(float3(1),mix(float3(0.45),float3(1.0,0.94,0.66),s.day),fan*g*s.lt); fl+=mi*fan*(1+mix(0.20,0.10,s.day)*gr)*(0.90+0.34*ripple(float2(X*11,dfl*46),s.t)*exp(-v*v/0.12))*s.lt*(1-0.35*ss(0.0,0.10,k));
            fl*=1-0.55*(1-fan)*exp(-k/0.012);
        } else { float X=s.c.x+(q.x-s.c.x)*dn, Y=q.y*dn-s.h; float v=q.x/0.30;                    // its front: the name is inlaid in pearl
            fl=wd*(0.92+0.06*(vn(float2(X*7,Y*170))-0.5)-1.3*Y)+wd*1.4*exp(-pow((Y-0.003)/0.0034,2.0))+mix(float3(0.30,0.135,0.045),float3(0.10,0.06,0.01),s.day)*exp(-pow((Y-0.002)/0.0036,2.0))*exp(-v*v)*s.lt;
            float pt=max(u.p[2],1.0), cap=clamp(0.0265*sqrt(W*H)/pt,18.0,46.0)*pt/Un*ZN, yc=0.5*(wy*ZN-0.165)+0.004, sc=100/cap; float2 np=float2(X-s.c.x*(1-ZN),Y-yc); float lit;
            if(abs(np.y)<cap&&abs(np.x)<cap*4.2){ float dn_=name(np*sc,t,lit)/sc, a=s.e*dn, m1=ss(a*0.65,-a*0.65,dn_), out=1-ss(0.10,0.36,un);
                float gw=exp(-pow(np.x/(cap*2.6),2.0)); float3 pearl=mix(mix(float3(0.80,0.74,0.96),float3(1.00,0.88,0.72),0.55*gw*s.lt),float3(0.130,0.072,0.340),s.day)*(0.86+0.16*vn(np*sc*0.045+float2(t*0.10,0)));
                fl=mix(fl,pearl,m1*lit*out); fl*=1-0.25*(1-s.day)*lit*out*ss(a*2.2,0.0,abs(dn_-a*1.0))*(1-m1); }
        }
        col=mix(col,tone(fl,s.day),on); al=mix(al,1.0,on); } }
    // the sashes, rear then front, each with its free edge
    float rx=q.x-s.c.x;
    if(aR<1&&aL<1){ float d=(s.xr-s.c.x)/(abs(rx)<1e-5?1e-5:rx); if(rx>0){ d=clamp(d,dr,dr+TH); float qa=s.c.x+(s.xr-s.c.x)/(dr+TH), qb=s.c.x+(s.xr-s.c.x)/dr; float in=ss(qa-0.6*s.e,qa+0.6*s.e,q.x)*ss(qb+3*s.e,qb+2*s.e,q.x)*ss(s.e*0.7,-s.e*0.7,q.y-s.h/max(d,1e-3)); if(in>0){ col=mix(col,tone(jamb((d-dr)/TH,q.y*d,s),s.day),in); al=mix(al,1.0,in); } } }
    if(aR>0&&aL<1){ float3 c=sash(q,s.xr,s.xr0,1,dr,1+TH+0.02,40,s)*0.90; float X=s.c.x+rx*df; c*=mix(0.45,1.0,ss(0.0,0.060,X-s.xl)); col=mix(col,tone(c,s.day),aR); al=mix(al,1.0,aR); }
    if(aL<1&&rx<0){ float d=(s.xl-s.c.x)/(abs(rx)<1e-5?-1e-5:rx); d=clamp(d,df,df+TH); float qa=s.c.x+(s.xl-s.c.x)/df, qb=s.c.x+(s.xl-s.c.x)/(df+TH); float in=ss(qa-3*s.e,qa-2*s.e,q.x)*ss(qb+0.6*s.e,qb-0.6*s.e,q.x)*ss(s.e*0.7,-s.e*0.7,q.y-s.h/max(d,1e-3)); if(in>0){ col=mix(col,tone(jamb((d-df)/TH,q.y*d,s),s.day),in); al=mix(al,1.0,in); } }
    if(aL>0){ float3 c=sash(q,s.xl,s.xl0,-1,df,1,0,s); col=mix(col,tone(c,s.day),aL); al=mix(al,1.0,aL); }
    if(al>0) col+=(fract(52.9829189*fract(dot(floor(px),float2(0.06711056,0.00583715))))-0.5)/255.0*2.0*sqrt(max(col,0.0));                                 // half a step of still grain: no bands in the long dark gradients
    return float4(max(col,0.0),al);
}

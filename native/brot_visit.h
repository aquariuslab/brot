/* A resident N2 child of Brot's live 68-word port. All offsets are word
   indices inside the parent. A signed clock step has no overlay. The third
   bank of the existing 204-word register port holds the immutable origin.
   Use this visit or the legacy ss_v12_transition on one port, never both. */
#ifndef AQ_VISIT_H
#define AQ_VISIT_H
#include <stdint.h>
#ifndef SS_EXPORT
#define SS_EXPORT __attribute__((visibility("default")))
#endif
typedef uint32_t BWord;
enum { B_USED, B_HEAD, B_REDO, B_TIP, B_END, B_START, B_EDGES, B_PIN, B_PINS, B_RESERVED=12 };
enum { B_PARENT, B_FORWARD, B_STEP, B_MASK, B_DATA=B_MASK+3 };
enum { B_OLDER, B_SAVED_HEAD, B_SAVED_END, B_SAVED_START, B_TICKET_SIZE };
enum { B_CLOCK=67, B_WORDS=68, B_MAX_EDGE=B_DATA+B_CLOCK,
       B_MAX_NEW=2*79+B_TICKET_SIZE };

SS_EXPORT void br_visit_init(BWord *v,BWord *r){
    for(unsigned i=0;i<B_RESERVED;i++)v[i]=0;
    v[B_USED]=B_RESERVED;
    v[B_END]=v[B_START]=r[B_CLOCK];
    for(unsigned i=0;i<B_WORDS;i++)r[2*B_WORDS+i]=r[i];
}
/* A deterministic phase interval keeps the exact seed and endpoint.
   Its logical coordinate is (seed,n), hence n -> n+1 has an inverse even
   though the observed binary64 projection includes rounded additions. */
enum { B_SEED=B_DATA, B_STOP=B_DATA+3, B_RUN_SIZE=B_DATA+5 };
#define BR_RUN 0x80000000u
typedef union { double d; BWord w[2]; } BrPhase;
/* A straight dive is one continuous input. Keep its first ordered
   binary64 velocity, time, drive and exact logical endpoints. The last
   two scalars are scratch for constant-work extension at the live head. */
#define BR_FLIGHT 0x40000000u
enum { B_T0=B_RUN_SIZE, B_V0=B_T0+2, B_DRIVE=B_V0+2, B_T1=B_DRIVE+2,
       B_V1=B_T1+2, B_FLIGHT_SIZE=B_V1+2, B_ITER=B_MASK+1 };
#define BR_GLIDE 0x60000000u
enum { B_X=B_FLIGHT_SIZE, B_Y=B_X+2, B_BASE=B_Y+2, B_ANCHOR=B_BASE+2,
       B_CORR=B_ANCHOR+50, B_NFIX=B_CORR+1, B_GLIDE_SIZE=B_NFIX+1 };
_Static_assert(B_MAX_NEW>=2*B_GLIDE_SIZE+B_TICKET_SIZE && B_GLIDE_SIZE>=B_MAX_EDGE,"Brot reservation");
static inline int br_glide(const BWord *e){return e[B_MASK+2]==BR_GLIDE;}
static inline int br_flight(const BWord *e){return e[B_MASK+2]==BR_FLIGHT || br_glide(e);}
static inline int br_run(const BWord *e){return e[B_MASK+2]==BR_RUN || br_flight(e);}
static inline double br_read(const BWord *p){
    BrPhase x={.w={p[0],p[1]}};
    return x.d;
}
static inline void br_write(BWord *p,double d){
    BrPhase x={.d=d};
    p[0]=x.w[0];p[1]=x.w[1];
}
static inline double br_velocity(double t,double v,double drive){
    double target=drive*(t<0.75?t/0.75:1.);
    return v+(target-v)*0.18;
}
static inline BWord br_budget(double z,BWord iter){
    BWord b=(BWord)__builtin_ceil((512.+(z>0.?z:0.)*80.)/256.)*256u;
    if(b>100000)b=100000;
    return b>iter?b:iter;
}
/* Exact first-return map of ((phase+.025) % (2*Math.PI)) in binary64.
   After each wrap x=phase*2^50 is integral in [0,D). The return subtracts
   R modulo D, taking 251 steps at x>=R and 252 below it. The one exception
   is x=0, which subtracts one more lattice unit. Derivation and complete
   binade partition accompany the patch. No fast-math or contraction. */
#define BR_D UINT64_C(28147497671066)
#define BR_R UINT64_C(9215836590949)
#define BR_INV UINT64_C(1404212428951)
static inline uint64_t br_zero_hit(uint64_t x){
    /* x*R^-1 mod D without a wide product. Three 15-bit limbs. */
    uint64_t a=((x>>30)*BR_INV)%BR_D;
    a=(a*32768+((x>>15)&32767)*BR_INV)%BR_D;
    return (a*32768+(x&32767)*BR_INV)%BR_D;
}
static inline uint64_t br_turns(uint64_t x,uint64_t hit,uint64_t k,uint64_t *out){
    /* k*R = hi*(171658*D+9379375621884) + lo*R. Split at 19 bits.
       After landing on zero a second such event needs 26743285242115
       turns, beyond every unsigned 32-bit interval. */
    uint64_t hi=k>>19,lo=k&524287;
    uint64_t t=lo*BR_R+hi*UINT64_C(9379375621884)+(hit<k)+(BR_D-1-x);
    uint64_t q=t/BR_D;
    *out=BR_D-1-(t-q*BR_D);
    return 251*k+hi*171658+q;
}
static inline double br_rotor(double phase,BWord n){
    const double turn=0x1.921fb54442d18p+2;
    /* One partial revolution admits an arbitrary valid binary64 seed. */
    while(n){
        phase+=0.025;n--;
        if(phase>=turn){phase-=turn;break;}
    }
    if(n>=251){
        const uint64_t x=(uint64_t)(phase*0x1p50),hit=br_zero_hit(x);
        /* The discrepancy of the rotation count is strictly below one
           step. A neighbouring integer check resolves the rounded estimate. */
        uint64_t k=(uint64_t)((double)n/(251.0+(double)BR_R/(double)BR_D)),y;
        uint64_t used=br_turns(x,hit,k,&y);
        if(used>n)used=br_turns(x,hit,k-1,&y);
        else if(n-used>=251){
            uint64_t z,next=br_turns(x,hit,k+1,&z);
            if(next<=n){used=next;y=z;}
        }
        phase=(double)y*0x1p-50;
        n-=(BWord)used;
    }
    while(n--){phase+=0.025;if(phase>=turn)phase-=turn;}
    return phase;
}
static inline void br_phase(BWord *state,BWord n){
    BrPhase p={.w={state[64],state[65]}};
    p.d=br_rotor(p.d,n);
    state[64]=p.w[0];state[65]=p.w[1];state[66]+=n;state[67]+=n;
}
/* Projection in signed Q32.736. A binary64 scale witness from the live
   pixel aperture certifies each accepted sample before it joins the run.
   Wide Horner for 2^f on [0,1). Coefficients are split ln(2)^i/i!,
   i=1..18, each residual rounded separately. The analytical remainder
   is below 2*ln(2)^19/19!. Actual rounding is witnessed, never assumed. */
typedef union { double d; uint64_t u; } BrBits;
static inline double br_fraction(double f,int correction){
    BrBits fh={.d=f};fh.u&=UINT64_C(0xfffffffff8000000);
    double fl=f-fh.d,h=0x1.f7176bdb43696p-63,l=-0x1.4668963b45e1bp-118;
#define BR_TERM(U,V) do { \
        BrBits a={.d=h};a.u&=UINT64_C(0xfffffffff8000000); \
        double b=h-a.d,p=f*h; \
        double low=(((fh.d*a.d-p)+fl*a.d)+fh.d*b)+fl*b+f*l; \
        double s=(U)+p,d=((U)-s)+p+(V)+low; \
        h=s+d;l=(s-h)+d; \
    } while(0)
    BR_TERM(0x1.98444b41c25a8p-58,-0x1.54f13bff8403fp-113);
    BR_TERM(0x1.38e89ae79f8b4p-53,-0x1.b71c06c4d9c88p-107);
    BR_TERM(0x1.c36e843b04022p-49,-0x1.984ea80e5635bp-105);
    BR_TERM(0x1.314964d5878a9p-44,0x1.cfc50d89572bbp-98);
    BR_TERM(0x1.816193166d0f9p-40,0x1.8a06b0c03dc6cp-94);
    BR_TERM(0x1.c3bd650fc2986p-36,-0x1.d4a9781e85d12p-92);
    BR_TERM(0x1.e8cac7351bb25p-32,-0x1.f8543350dc6f6p-87);
    BR_TERM(0x1.e4cf5158b8ecap-28,-0x1.204bc4d5a312dp-85);
    BR_TERM(0x1.b5253d395e7c4p-24,-0x1.2dac78d2d8038p-79);
    BR_TERM(0x1.62c0223a5c824p-20,-0x1.3800cfc92c41ep-79);
    BR_TERM(0x1.ffcbfc588b0c7p-17,-0x1.e53ab8cde09c6p-71);
    BR_TERM(0x1.430912f86c787p-13,0x1.bd2c2a261ac8dp-67);
    BR_TERM(0x1.5d87fe78a6731p-10,0x1.0717f69a514bfp-66);
    BR_TERM(0x1.3b2ab6fba4e77p-7,0x1.4e65df05a9f75p-62);
    BR_TERM(0x1.c6b08d704a0c0p-5,-0x1.d331627513351p-59);
    BR_TERM(0x1.ebfbdff82c58fp-3,-0x1.5e43a53e44da3p-57);
    BR_TERM(0x1.62e42fefa39efp-1,0x1.abc9e3b39803fp-56);
    BR_TERM(1.,0.);
#undef BR_TERM
    BrBits result={.d=h};result.u+=(uint64_t)(int64_t)correction;
    return result.d;
}
/* Only a nonzero, observed one-ulp residual occupies an extra word.
   Record its signed direction at this ordinal, in increasing order.
   Prefix tickets share the sealed tail by relative word displacement. */
static inline const BWord *br_fixes(const BWord *e){
    return e+(int32_t)e[B_CORR];
}
static inline int br_correction(const BWord *e,BWord n){
    BWord lo=0,hi=e[B_NFIX];
    if(!hi)return 0;
    const BWord *p=br_fixes(e);
    while(lo<hi){
        BWord mid=lo+(hi-lo)/2,k=p[mid]>>1;
        if(k<n)lo=mid+1;
        else if(k>n)hi=mid;
        else return p[mid]&1?1:-1;
    }
    return 0;
}
enum { BR_WRITE=0, BR_COMPARE=1, BR_XOR=2 };
static inline BWord br_limb(uint64_t m,int shift,int index){
    int k=(24-index)*32-shift;
    return k>=64||k<=-32?0:(BWord)(k>=0?m>>k:m<<(-k));
}
/* Exact signed Q32.736 addition, including near-zero half-up rounding
   of the scaled displacement. Work one limb at a time, MSW at index 1. */
static inline int br_axis(BWord *out,const BWord *a,double val,int exponent,int mode){
    BrBits b={.d=val};
    int raw=(int)((b.u>>52)&2047);
    uint64_t m=b.u&UINT64_C(0xfffffffffffff);
    if(raw)m|=UINT64_C(1)<<52;
    int shift=736+(raw?raw-1075:-1074)+exponent;
    if(shift<0){
        int k=-shift;
        m=k>60?0:(m+(UINT64_C(1)<<(k-1)))>>k;
        shift=0;
    }
    if(m && shift>715)return 0;
    BWord neg=(BWord)(b.u>>63),minus=a[0]^neg,flip=0;
    if(minus){
        for(int i=1;i<=24;i++){
            BWord d=br_limb(m,shift,i);
            if(d!=a[i]){flip=d>a[i];break;}
        }
    }
    BWord any=0,carry=0;
    for(int i=24;i>0;i--){
        uint64_t u=a[i],d=br_limb(m,shift,i);
        uint64_t v=minus?(flip?d-u-carry:u-d-carry):u+d+carry;
        carry=(BWord)(v>>(minus?63:32));
        BWord lo=(BWord)v;
        any|=lo;
        if(mode==BR_WRITE)out[i]=lo;
        else if(mode==BR_XOR)out[i]^=lo;
        else if(out[i]!=lo)return 0;
    }
    if(carry)return 0;
    BWord sign=any?(a[0]^flip):0;
    if(mode==BR_WRITE)out[0]=sign;
    else if(mode==BR_XOR)out[0]^=sign;
    else if(out[0]!=sign)return 0;
    return 1;
}
static inline int br_project(BWord *out,const BWord *a,const BWord *e,double log,int mode,int correction){
    double z=br_read(e+B_BASE)-log*0x1.71547652b82fep+0*0x1.26bb1bbb55516p+1;
    int exp=(int)__builtin_floor(z);
    double scale=-br_fraction(z-exp,correction);
    return br_axis(out,a,br_read(e+B_X)*scale,exp,mode) &&
           br_axis(out+25,a+25,br_read(e+B_Y)*scale,exp,mode);
}
static inline BWord br_first(const BWord *e){return e[B_MASK];}
static inline void br_position(BWord *r,const BWord *e,BWord at){
    if(br_flight(e)){
        double t=br_read(e+B_T0),v=br_read(e+B_V0),drive=br_read(e+B_DRIVE);
        double log=br_read(e+B_SEED);
        BWord iter=e[B_SEED+2],n=at-br_first(e);
        for(BWord i=0;i<n;i++){
            if(i){t+=1./60.;v=br_velocity(t,v,drive);}
            log+=v/60.;
            iter=br_budget(log,iter);
        }
        if(br_glide(e))br_project(r,e+B_ANCHOR,e,log,BR_WRITE,br_correction(e,n));
        br_write(r+50,log);r[52]=iter;r[B_CLOCK]=at;
        return;
    }
    for(unsigned i=0;i<3;i++)r[64+i]=e[B_SEED+i];
    r[B_CLOCK]=br_first(e);
    br_phase(r,at-br_first(e));
}
static inline int br_interior(const BWord *e,BWord at){
    return br_run(e) && at-br_first(e)>0 && at-br_first(e)<e[B_STEP]-br_first(e);
}
static inline void br_end(BWord *e,const BWord *r){
    unsigned j=br_flight(e)?50:64;
    e[B_STEP]=r[B_CLOCK];e[B_STOP]=r[j];e[B_STOP+1]=r[j+1];
    if(j==50)e[B_ITER]=r[52];
}
static inline BWord br_prefix(BWord *v,const BWord *r){
    BWord next=v[B_REDO];
    if(!next || !br_interior(v+next,r[B_CLOCK]))return v[B_HEAD];
    /* A bookmark on an unfinished run already owns this exact prefix.
       Reuse it on a second pin or a fork. Ignore active redo scratch. */
    const BWord *src=v+next;
    for(BWord q=v[B_PIN];q;q=v[q+B_OLDER]){
        if(v[q+B_SAVED_END]!=r[B_CLOCK] || v[q+B_SAVED_START]!=v[B_START])continue;
        BWord saved=v[q+B_SAVED_HEAD];
        if(!saved)continue;
        const BWord *old=v+saved;
        if(old[B_MASK+2]!=src[B_MASK+2])continue;
        unsigned j=br_flight(src)?50:64;
        if(j==50){
            if(old[B_ITER]!=r[52])continue;
            unsigned k=B_T0;
            while(k<B_T1 && old[k]==src[k])k++;
            if(k<B_T1)continue;
            if(br_glide(src)){
                k=B_X;
                while(k<B_CORR && old[k]==src[k])k++;
                if(k<B_CORR)continue;
                if((old[B_NFIX] || src[B_NFIX]) && br_fixes(old)!=br_fixes(src))continue;
            }
        }
        if(old[B_STEP]==r[B_CLOCK] && old[B_PARENT]==src[B_PARENT] &&
           br_first(old)==br_first(src) && old[B_SEED]==src[B_SEED] &&
           old[B_SEED+1]==src[B_SEED+1] && old[B_SEED+2]==src[B_SEED+2] &&
           old[B_STOP]==r[j] && old[B_STOP+1]==r[j+1])return saved;
    }
    BWord off=v[B_USED],*e=v+off;
    unsigned size=br_glide(src)?B_GLIDE_SIZE:br_flight(src)?B_FLIGHT_SIZE:B_RUN_SIZE;
    for(unsigned i=0;i<size;i++)e[i]=src[i];
    if(br_glide(src)){
        e[B_CORR]=(BWord)(br_fixes(src)-e);
        while(e[B_NFIX] && (br_fixes(e)[e[B_NFIX]-1]>>1)>r[B_CLOCK]-br_first(e))e[B_NFIX]--;
    }
    if(br_flight(src))br_write(e+B_T1,-1.); /* sealed prefix */
    e[B_FORWARD]=0;br_end(e,r);
    v[B_USED]+=size;v[B_EDGES]++;
    return off;
}
static inline void br_xor(BWord *r,const BWord *edge){
    if(br_flight(edge)){
        if(br_glide(edge)){
            br_project(r,edge+B_ANCHOR,edge,br_read(edge+B_SEED),BR_XOR,0);
            br_project(r,edge+B_ANCHOR,edge,br_read(edge+B_STOP),BR_XOR,
                       br_correction(edge,edge[B_STEP]-br_first(edge)));
        }
        r[50]^=edge[B_SEED]^edge[B_STOP];
        r[51]^=edge[B_SEED+1]^edge[B_STOP+1];
        r[52]^=edge[B_SEED+2]^edge[B_ITER];
        return;
    }
    if(br_run(edge)){
        r[64]^=edge[B_SEED]^edge[B_STOP];
        r[65]^=edge[B_SEED+1]^edge[B_STOP+1];
        BWord t=edge[B_SEED+2];
        r[66]^=t^(t+(edge[B_STEP]-br_first(edge)));
        return;
    }
    unsigned pos=B_DATA;
    for(unsigned k=0;k<3;k++){
        BWord mask=edge[B_MASK+k];
        while(mask){
            unsigned j=32*k+(unsigned)__builtin_ctz(mask);
            r[j]^=edge[pos++];
            mask&=mask-1;
        }
    }
}
/* Only actual differences occupy a child slot. No clock or image history. */
static inline unsigned br_edge(BWord *v,const BWord *before,const BWord *after){
    BWord off=v[B_USED],*e=v+off;
    unsigned n=B_DATA;
    e[B_MASK]=e[B_MASK+1]=e[B_MASK+2]=0;
    for(unsigned j=0;j<B_CLOCK;j++){
        BWord x=before[j]^after[j];
        if(x){
            e[B_MASK+j/32]|=1u<<(j%32);
            e[n++]=x;
        }
    }
    if(n==B_DATA)return 0;
    e[B_STEP]=after[B_CLOCK];e[B_PARENT]=v[B_HEAD];e[B_FORWARD]=0;
    v[B_HEAD]=off;v[B_USED]+=n;v[B_EDGES]++;
    return off;
}
static inline BWord br_save(BWord *v,BWord tip,BWord end,BWord start){
    /* Returning to a named future is allocation-free. */
    for(BWord q=v[B_PIN];q;q=v[q+B_OLDER]){
        const BWord *t=v+q;
        if(t[B_SAVED_HEAD]==tip && t[B_SAVED_END]==end && t[B_SAVED_START]==start)return q;
    }
    BWord off=v[B_USED],*p=v+off;
    p[B_OLDER]=v[B_PIN];p[B_SAVED_HEAD]=tip;
    p[B_SAVED_END]=end;p[B_SAVED_START]=start;
    v[B_PIN]=off;v[B_PINS]++;v[B_USED]+=B_TICKET_SIZE;
    return off;
}
/* A checked capacity preflight happens before any mutation. */
SS_EXPORT BWord br_visit_need(const BWord *v){return v[B_USED]+B_MAX_NEW;}
SS_EXPORT BWord br_visit_pin(BWord *v,const BWord *r,BWord capacity){
    if(capacity<br_visit_need(v)||(int32_t)r[B_CLOCK]<(int32_t)v[B_START])return 0;
    return br_save(v,br_prefix(v,r),r[B_CLOCK],v[B_START]);
}
SS_EXPORT int br_visit_commit(BWord *v,BWord *r,BWord capacity){
    if(capacity<br_visit_need(v))return -1;
    if(r[B_WORDS+B_CLOCK]!=r[B_CLOCK]+1u)return -2;
    const int prior=(int32_t)r[B_CLOCK]<(int32_t)v[B_START];
    if(prior||r[B_CLOCK]!=v[B_END]||v[B_REDO])
        br_save(v,v[B_TIP],v[B_END],v[B_START]);
    if(prior){
        v[B_HEAD]=0;
        /* Bridge the analytic pre-arrival coordinate to the same origin. */
        br_edge(v,r+2*B_WORDS,r);
        v[B_START]=r[B_CLOCK];
    }
    if(!prior)v[B_HEAD]=br_prefix(v,r);
    unsigned delta=br_edge(v,r,r+B_WORDS);
    if(delta)br_xor(r,v+delta);
    r[B_CLOCK]++;
    v[B_TIP]=v[B_HEAD];v[B_END]=r[B_CLOCK];v[B_REDO]=0;
    return delta!=0;
}
/* Called only for an unchanged exact centre and a live one-finger
   Mandelbrot dive. Check the original log10(pow10(...)) result bitwise.
   Clamps or a different rounding route to the ordinary reversible edit.
   A zero return leaves every byte of the parent and child untouched. */
SS_EXPORT int br_visit_flight(BWord *v,BWord *r,BWord capacity,
                               double t,double speed,double drive,double observed){
    if(capacity<br_visit_need(v) || v[B_REDO] || r[B_CLOCK]!=v[B_END] ||
       r[B_CLOCK]==0x7fffffffu || r[53]!=0 || !(t>0.) ||
       !(drive>=-9. && drive<=9.) || !(speed>=-9. && speed<=9.) ||
       !(observed>=-1. && observed<=256.))return 0;
    BrPhase x={.d=br_read(r+50)+speed/60.},y={.d=observed};
    if(x.w[0]!=y.w[0] || x.w[1]!=y.w[1] || x.d==br_read(r+50))return 0;
    BWord off=v[B_HEAD],*e=v+off;
    if(!off || e[B_MASK+2]!=BR_FLIGHT || off+B_FLIGHT_SIZE!=v[B_USED] ||
       e[B_STEP]!=r[B_CLOCK] || br_read(e+B_DRIVE)!=drive ||
       br_read(e+B_T1)+1./60.!=t || br_velocity(t,br_read(e+B_V1),drive)!=speed){
        off=v[B_USED];e=v+off;
        e[B_PARENT]=v[B_HEAD];e[B_FORWARD]=0;
        e[B_MASK]=r[B_CLOCK];e[B_MASK+2]=BR_FLIGHT;
        for(unsigned i=0;i<3;i++)e[B_SEED+i]=r[50+i];
        br_write(e+B_T0,t);br_write(e+B_V0,speed);br_write(e+B_DRIVE,drive);
        v[B_USED]+=B_FLIGHT_SIZE;v[B_EDGES]++;
    }
    br_write(e+B_T1,t);br_write(e+B_V1,speed);
    r[50]=x.w[0];r[51]=x.w[1];r[52]=br_budget(x.d,r[52]);r[B_CLOCK]++;
    br_end(e,r);
    v[B_TIP]=v[B_HEAD]=off;v[B_END]=r[B_CLOCK];
    return 1;
}
/* Reuse the existing proposal bank as the immutable anchor for this
   gesture. A sample supplies steering and an exact scale witness. All 50
   Q words are produced in the parent. No camera-state packet is needed.
   A declined sample leaves the live cursor and its records intact. */
SS_EXPORT int br_visit_steer(BWord *v,BWord *r,BWord capacity,
        double t,double speed,double drive,double x,double y,double base,
        double observed,double mant,int exponent){
    if(capacity<br_visit_need(v) || v[B_REDO] || r[B_CLOCK]!=v[B_END] ||
       r[B_CLOCK]==0x7fffffffu || r[53]!=0 || !(t>0.) ||
       !(drive>=-9. && drive<=9.) || !(speed>=-9. && speed<=9.) ||
       !(base>=-64. && base<=32.) || !(x>=-65536. && x<=65536.) ||
       !(y>=-65536. && y<=65536.) || !(observed>=-1. && observed<=256.))return 0;
    double old=br_read(r+50);
    BrBits z={.d=old+speed/60.},want={.d=observed};
    if(!(old>=-1. && old<=256.) || z.u!=want.u || z.d==old)return 0;
    double power=base-z.d*0x1.71547652b82fep+0*0x1.26bb1bbb55516p+1;
    if(__builtin_floor(power)!=(double)exponent)return 0;
    BrBits bend={.d=br_fraction(power-exponent,0)},exact={.d=mant};
    int correction=0;
    if(bend.u!=exact.u){
        if(bend.u+1==exact.u)correction=1;
        else if(bend.u-1==exact.u)correction=-1;
        else return 0;
    }
    BWord off=v[B_HEAD],*e=v+off;
    const BWord *origin=r+B_WORDS;
    int extend=off && br_glide(e) && off+B_GLIDE_SIZE+e[B_NFIX]==v[B_USED] &&
       e[B_STEP]==r[B_CLOCK] && br_read(e+B_DRIVE)==drive &&
       br_read(e+B_T1)+1./60.==t && br_velocity(t,br_read(e+B_V1),drive)==speed &&
       br_read(e+B_X)==x && br_read(e+B_Y)==y && br_read(e+B_BASE)==base;
    if(extend){
        if(r[B_CLOCK]-br_first(e)>=0x7fffffffu)return 0;
        for(unsigned j=0;j<50;j++)if(origin[j]!=e[B_ANCHOR+j])return 0;
    }else{
        off=v[B_USED];e=v+off;
        br_write(e+B_BASE,base);br_write(e+B_X,x);br_write(e+B_Y,y);
        if(!br_project(r,origin,e,old,BR_COMPARE,0))return 0;
    }
    /* Use spare capacity only until both signed coordinates have passed. */
    BWord *next=v+v[B_USED]+B_GLIDE_SIZE;
    if(!br_axis(next,origin,-x*mant,exponent,BR_WRITE) ||
       !br_axis(next+25,origin+25,-y*mant,exponent,BR_WRITE))return 0;
    if(!extend){
        e[B_PARENT]=v[B_HEAD];e[B_FORWARD]=0;
        e[B_MASK]=r[B_CLOCK];e[B_MASK+2]=BR_GLIDE;
        e[B_CORR]=B_GLIDE_SIZE;e[B_NFIX]=0;
        for(unsigned i=0;i<3;i++)e[B_SEED+i]=r[50+i];
        for(unsigned i=0;i<50;i++)e[B_ANCHOR+i]=origin[i];
        br_write(e+B_T0,t);br_write(e+B_V0,speed);br_write(e+B_DRIVE,drive);
        v[B_USED]+=B_GLIDE_SIZE;v[B_EDGES]++;
    }
    br_write(e+B_T1,t);br_write(e+B_V1,speed);
    for(unsigned j=0;j<50;j++)r[j]=next[j];
    br_write(r+50,z.d);r[52]=br_budget(z.d,r[52]);r[B_CLOCK]++;
    if(correction){
        BWord ordinal=r[B_CLOCK]-br_first(e);
        v[v[B_USED]++]=(ordinal<<1)|(correction>0);
        e[B_NFIX]++;
    }
    br_end(e,r);
    v[B_TIP]=v[B_HEAD]=off;v[B_END]=r[B_CLOCK];
    return 1;
}
/* Compose a quiet interval in one integer operation at its exact deadline. */
SS_EXPORT int br_visit_span(BWord *v,BWord *r,BWord n){
    if(v[B_REDO]||r[B_CLOCK]!=v[B_END]||n>0x7fffffffu-r[B_CLOCK])return 0;
    r[B_CLOCK]+=n;v[B_END]=r[B_CLOCK];
    return 1;
}
SS_EXPORT int br_visit_phase(BWord *v,BWord *r,BWord n,BWord capacity){
    if(!n||v[B_REDO]||r[B_CLOCK]!=v[B_END]||capacity<br_visit_need(v)||
       n>0x7fffffffu-r[B_CLOCK])return 0;
    BWord off=v[B_HEAD],*e=v+off;
    /* A ticket, intervening edit or gap seals the old run. */
    if(!off || e[B_MASK+2]!=BR_RUN || off+B_RUN_SIZE!=v[B_USED] || e[B_STEP]!=r[B_CLOCK]){
        off=v[B_USED];e=v+off;
        e[B_PARENT]=v[B_HEAD];e[B_FORWARD]=0;
        e[B_MASK]=r[B_CLOCK];e[B_MASK+1]=0;e[B_MASK+2]=BR_RUN;
        for(unsigned i=0;i<3;i++)e[B_SEED+i]=r[64+i];
        v[B_USED]+=B_RUN_SIZE;v[B_EDGES]++;
    }
    br_phase(r,n);br_end(e,r);
    v[B_TIP]=v[B_HEAD]=off;v[B_END]=r[B_CLOCK];
    return 1;
}
static inline void br_back(BWord *v,BWord off){
    v[off+B_FORWARD]=v[B_REDO];v[B_REDO]=off;v[B_HEAD]=v[off+B_PARENT];
}
static inline void br_forward(BWord *v,BWord off){
    v[B_HEAD]=off;v[B_REDO]=v[off+B_FORWARD];
}
/* Jump over quiet clock spans. Touch only the records intersecting
   the requested interval. The forward link is active-path scratch. */
SS_EXPORT int br_visit_walk(BWord *v,BWord *r,int dir,BWord n){
    if(dir!=1&&dir!=-1)return -1;
    const int back=dir<0;
    if(n>(back?r[B_CLOCK]-v[B_START]:v[B_END]-r[B_CLOCK]))return -1;
    int changed=0;
    while(n){
        BWord at=r[B_CLOCK],off=v[back?B_HEAD:B_REDO],*e=v+off;
        if(back&&v[B_REDO]&&br_interior(v+v[B_REDO],at)){
            e=v+v[B_REDO];
            BWord k=at-br_first(e);if(k>n)k=n;
            br_position(r,e,at-k);n-=k;changed=1;
            continue;
        }
        if(!off){r[B_CLOCK]+=(BWord)dir*n;break;}
        BWord edge=back?e[B_STEP]:(br_run(e)?br_first(e):e[B_STEP]-1);
        BWord gap=back?at-edge:edge-at;
        if(!back && br_interior(e,at))gap=0;
        if(gap){
            BWord k=n<gap?n:gap;
            r[B_CLOCK]+=(BWord)dir*k;n-=k;
            continue;
        }
        changed=1;
        if(br_run(e)){
            BWord k=back?at-br_first(e):e[B_STEP]-at;
            if(k>n)k=n;
            if(back){br_back(v,off);br_position(r,e,at-k);}
            else{
                if(br_flight(e)){
                    if(at+k==e[B_STEP]){
                        if(br_glide(e))br_project(r,e+B_ANCHOR,e,br_read(e+B_STOP),BR_WRITE,
                                                   br_correction(e,e[B_STEP]-br_first(e)));
                        r[50]=e[B_STOP];r[51]=e[B_STOP+1];r[52]=e[B_ITER];r[B_CLOCK]=at+k;
                    }else br_position(r,e,at+k);
                }else br_phase(r,k);
                if(r[B_CLOCK]==e[B_STEP])br_forward(v,off);
            }
            n-=k;
        }else{
            br_xor(r,e);
            if(back)br_back(v,off);else br_forward(v,off);
            r[B_CLOCK]+=(BWord)dir;n--;
        }
    }
    return changed;
}
SS_EXPORT int br_visit_cross(BWord *v,BWord *r,int dir){
    return br_visit_walk(v,r,dir,1);
}
SS_EXPORT BWord br_visit_ticket(const BWord *v,BWord index){
    BWord off=v[B_PIN];
    while(off && index){off=v[off+B_OLDER];index--;}
    return off;
}
SS_EXPORT int br_visit_open(BWord *v,BWord *r,BWord ticket,BWord capacity){
    if(!ticket || capacity<br_visit_need(v))return 0;
    BWord q=v[B_PIN];
    while(q&&q!=ticket)q=v[q+B_OLDER];
    if(!q)return 0;
    const BWord *p=v+q;
    if(v[B_TIP]!=p[B_SAVED_HEAD]||v[B_END]!=p[B_SAVED_END]||v[B_START]!=p[B_SAVED_START])
        br_save(v,v[B_TIP],v[B_END],v[B_START]);
    v[B_HEAD]=v[B_TIP]=p[B_SAVED_HEAD];v[B_REDO]=0;
    v[B_START]=p[B_SAVED_START];v[B_END]=p[B_SAVED_END];
    for(unsigned j=0;j<B_CLOCK;j++)r[j]=r[2*B_WORDS+j];
    for(BWord at=v[B_HEAD];at;at=v[at+B_PARENT])br_xor(r,v+at);
    r[B_CLOCK]=v[B_END];
    return 1;
}
#endif

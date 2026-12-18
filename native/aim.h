/* The camera follows the potential of this orbit. Use fractional raster
 * displacements throughout, even when a pixel is smaller than 1e-200.
 * No pixel reads, global attractor or additional reference image. */
static EvalResult aim_pixel(double x,double y){
    double *u=g_uniforms, m=u[U_PSCALE_MANT];
    int exp=(int)u[U_PSCALE_EXP],limit=(int)u[U_MAX_ITER];
    if(u[U_USE_PERTURB])return eval_mandelbrot_perturb(x,y,m,exp,limit,u[U_LOG10_ZOOM]>115);
    double s=ss_ldexp(m,exp);
    return eval_mandelbrot_double(u[U_CENTER_RE]+x*s,u[U_CENTER_IM]+y*s,s,limit);
}
BROT_EXPORT int br_aim(double x,double y) {
    if((int)g_uniforms[U_FAMILY]!=BROT_FAM_MANDELBROT)return 0;
    double w=g_uniforms[U_WIDTH]*.5,h=g_uniforms[U_HEIGHT]*.5;
    double px=x,py=y;
    EvalResult e=aim_pixel(px,py);
    if(!e.escaped){
        /* Inside a component the gradient vanishes. Bracket an outside
         * orbit on a growing ring, then bisect that local crossing. */
        static const double axes[8][2]={{1,0},{-1,0},{0,1},{0,-1},
            {.707107,.707107},{-.707107,.707107},{.707107,-.707107},{-.707107,-.707107}};
        double near=1.e30;
        for(double r=.5;r<2*(w+h) && !e.escaped;r*=2){
            for(int k=0;k<8;k++){
                double a=x+r*axes[k][0],b=y+r*axes[k][1];
                if(a<=-w||a>=w||b<=-h||b>=h)continue;
                EvalResult c=aim_pixel(a,b);
                if(c.escaped && c.d_px<near){e=c;near=c.d_px;px=a;py=b;}
            }
        }
        if(!e.escaped)return 0;
        double ax=x,ay=y;
        for(int k=0;k<22;k++){
            double a=(px+ax)*.5,b=(py+ay)*.5;
            EvalResult c=aim_pixel(a,b);
            if(c.escaped){px=a;py=b;e=c;}else{ax=a;ay=b;}
        }
    }
    /* z / dz supplies the outward normal. Only accept a step which
     * reduces the distance to the set. Rejected trials leave no motion. */
    double step=.82;
    for(int i=0;i<38 && e.d_px>1.e-5;i++){
        double a=px-step*e.nx*e.d_px,b=py-step*e.ny*e.d_px;
        if(a<=-w||a>=w||b<=-h||b>=h){step*=.5;continue;}
        EvalResult next=aim_pixel(a,b);
        if(next.escaped && next.d_px<e.d_px){
            px=a;py=b;e=next;step=.82;
        }else{
            step*=.5;
            if(step<1.e-6)break;
        }
    }
    g_probe_out[5]=px;g_probe_out[6]=py;g_probe_out[7]=e.d_px;
    return e.d_px<1.;
}

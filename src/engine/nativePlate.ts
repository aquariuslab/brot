/// <reference types="vite/client" />
import embeddedPlate from "../../native/plate.frag?raw";
/** Present a native optical command at its exact raster extent. */
export interface PlateMachine {
  memory: WebAssembly.Memory;
  ss_plate_source(): number;
  ss_plate_prepare(): number;
}

export class NativePlate {
  private surface!: HTMLCanvasElement;
  private cpu: CanvasRenderingContext2D | null = null;
  private upload: WebGLTexture | null = null;
  private fbo: WebGLFramebuffer | null = null;
  private copied = -1;
  private lost = false;
  private linking: WebGLProgram | null = null;
  private revision = 0;
  get generation() { return this.revision; }

  attach(surface: HTMLCanvasElement): this {
    this.surface = surface;
    this.gl = surface.getContext("webgl2", {
      alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false
    });
    if (!this.gl) {
      this.cpu=surface.getContext("2d",{alpha:false});
      if (!this.cpu) throw Error("No native display surface");
      this.unavailable=true;
    } else {
      // Start the link alongside the WASM fetch, startup and the first
      // lattice step. Defer the synchronizing status query until the draw.
      try { this.linking = this.link(embeddedPlate); } catch { this.linking = null; }
      surface.addEventListener("webglcontextlost", e=>{e.preventDefault();this.lost=true;});
      surface.addEventListener("webglcontextrestored", ()=>{
        this.textures=[];this.layout=[];this.program=null;this.linking=null;this.upload=null;this.fbo=null;
        this.lost=false;this.copied=-1;this.revision++;
      });
    }
    return this;
  }

  // CPU optics share the same on-screen aperture. Transfer only a new
  // completed frame, at identical extents, with no filter or fit operation.
  copy(source: HTMLCanvasElement, id: number): boolean {
    const {width:w,height:h}=source;
    if(w!==this.surface.width || h!==this.surface.height || this.lost) return false;
    if(this.copied===id) return true;
    if(this.cpu) this.cpu.drawImage(source,0,0);
    else {
      const gl=this.gl!;
      this.upload ??= gl.createTexture();
      this.fbo ??= gl.createFramebuffer();
      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(gl.TEXTURE_2D,this.upload);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,gl.RGBA,gl.UNSIGNED_BYTE,source);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER,this.fbo);
      gl.framebufferTexture2D(gl.READ_FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,this.upload,0);
      gl.blitFramebuffer(0,0,w,h,0,h,w,0,gl.COLOR_BUFFER_BIT,gl.NEAREST);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER,null);
    }
    this.copied=id;
    return true;
  }

  read(): Uint8ClampedArray {
    const {width,height}=this.surface;
    if(this.cpu) return this.cpu.getImageData(0,0,width,height).data;
    const gl=this.gl!,line=width*4;
    const raw=new Uint8Array(line*height);
    gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,raw);
    const out=new Uint8ClampedArray(raw.length);
    for(let row=0;row<height;row++)out.set(raw.subarray(row*line,(row+1)*line),(height-row-1)*line);
    return out;
  }
  private gl: WebGL2RenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private params: WebGLUniformLocation | null = null;
  private textures: WebGLTexture[] = [];
  private layout: string[] = [];
  private unavailable = false;
  private linear = false;
  submitted = 0;
  get available() { return !this.unavailable; }

  private link(source: string): WebGLProgram {
    const gl=this.gl!;
    gl.getExtension("KHR_parallel_shader_compile");
    const program = gl.createProgram()!;
    const attach = (type: number, source: string) => {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
      return shader;
    };
    attach(gl.VERTEX_SHADER,"#version 300 es\nvoid main(){gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);}");
    attach(gl.FRAGMENT_SHADER,source);
    gl.linkProgram(program);
    gl.flush();
    return program;
  }

  private init(ex: PlateMachine): void {
    const gl=this.gl!;
    this.linear=!!gl.getExtension("OES_texture_float_linear");
    const bytes=new Uint8Array(ex.memory.buffer,ex.ss_plate_source());
    const source=new TextDecoder().decode(bytes.subarray(0,bytes.indexOf(0)));
    // A cached module from another release must use its own optical ABI.
    if(this.linking && source!==embeddedPlate){
      gl.deleteProgram(this.linking);
      this.linking=null;
    }
    const program=this.linking ?? this.link(source);
    this.linking=null;
    if(!gl.getProgramParameter(program,gl.LINK_STATUS)){
      const error=gl.getProgramInfoLog(program);
      gl.deleteProgram(program);
      throw Error(error || "optical program link failed");
    }
    gl.useProgram(program);
    this.program = program;
    this.params = gl.getUniformLocation(program,"u[0]");
    gl.disable(gl.DITHER);
    gl.disable(gl.DEPTH_TEST);
    for(let i=0;i<4;i++) gl.uniform1i(gl.getUniformLocation(program,"plane"+i),i);
  }

  draw(ex: PlateMachine, w: number, h: number): boolean {
    if (this.unavailable || this.lost) return false;
    try {
      if (!this.program) this.init(ex);
      const gl = this.gl!;
      if (gl.isContextLost()) return false;
      if(gl.drawingBufferWidth!==w || gl.drawingBufferHeight!==h) throw Error("native raster unavailable");
      gl.viewport(0,0,w,h);
      const offset = ex.ss_plate_prepare();
      if (!offset) return false;
      const buf = ex.memory.buffer;
      const cmd = new Uint32Array(buf,offset+512,25);
      gl.uniform4fv(this.params,new Float32Array(buf,offset,128));
      for(let i=0;i<cmd[0];i++){
        const o=1+6*i,ptr=cmd[o],nx=cmd[o+1],ny=cmd[o+2],nz=cmd[o+3],ch=cmd[o+4];
        const target=nz>1?gl.TEXTURE_3D:gl.TEXTURE_2D;
        const internal=ch===4?gl.RGBA32F:ch===2?gl.RG32F:gl.R32F;
        const format=ch===4?gl.RGBA:ch===2?gl.RG:gl.RED;
        const linear=cmd[o+5]!==0;
        if(linear && !this.linear) throw Error("optical field requires linear float sampling");
        gl.activeTexture(gl.TEXTURE0+i);
        const key=[nx,ny,nz,ch,linear].join("/");
        if(this.layout[i]!==key){
          if(this.textures[i])gl.deleteTexture(this.textures[i]);
          const tex=gl.createTexture()!;
          this.textures[i]=tex;this.layout[i]=key;
          gl.bindTexture(target,tex);
          gl.texParameteri(target,gl.TEXTURE_MIN_FILTER,linear?gl.LINEAR:gl.NEAREST);
          gl.texParameteri(target,gl.TEXTURE_MAG_FILTER,linear?gl.LINEAR:gl.NEAREST);
          gl.texParameteri(target,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
          gl.texParameteri(target,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
          if(nz>1){
            gl.texParameteri(target,gl.TEXTURE_WRAP_R,gl.CLAMP_TO_EDGE);
            gl.texStorage3D(target,1,internal,nx,ny,nz);
          }else gl.texStorage2D(target,1,internal,nx,ny);
        } else gl.bindTexture(target,this.textures[i]);
        const data=new Float32Array(buf,ptr,nx*ny*nz*ch);
        if(nz>1)gl.texSubImage3D(target,0,0,0,0,nx,ny,nz,format,gl.FLOAT,data);
        else gl.texSubImage2D(target,0,0,0,nx,ny,format,gl.FLOAT,data);
      }
      gl.drawArrays(gl.TRIANGLES,0,3);
      if (!this.submitted && gl.getError()!==gl.NO_ERROR) throw Error("native optical dispatch failed");
      this.copied=-1;
      this.submitted++;
      return true;
    } catch (e) {
      console.warn("Using native CPU optics",e);
      this.unavailable=true;
      return false;
    }
  }

  dispose(): void {
    for(const t of this.textures)this.gl?.deleteTexture(t);
    if(this.program)this.gl?.deleteProgram(this.program);
    if(this.linking)this.gl?.deleteProgram(this.linking);
    this.gl?.deleteFramebuffer(this.fbo);
    this.gl?.deleteTexture(this.upload);
    this.gl?.getExtension("WEBGL_lose_context")?.loseContext();
    this.gl=null;
    this.unavailable=true;
  }
}

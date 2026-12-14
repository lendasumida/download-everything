"use strict";
const Waves=(()=>{

// Uma resposta local por ação. Em repouso, o relógio permanece parado.
const lines=new Set();
const pulseMs=580;
let frame=0;
const pi=Math.PI,clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
function draw(time){
 frame=0;
 if(document.hidden)return;
 let again=false;
 for(const l of lines){
  if(!l.visible || !l.canvas.isConnected || (!l.dirty&&!l.alive))continue;
  l.dirty=false;
  l.alive=l.paint(time);
  again=again||l.alive;
 }
 if(again)next();
}
function next(){
 if(!frame&&!document.hidden)frame=requestAnimationFrame(draw);
}
document.addEventListener('visibilitychange',()=>{
 if(document.hidden){cancelAnimationFrame(frame);frame=0;}
 else{for(const l of lines){l.dirty=true;l.last=0;}next()}
});
function splash(element,clientX,force=1){
 if(!element)return;
 const canvas=element.matches('canvas')?element:element.querySelector('canvas');
 if(!canvas?.water)return;
 const line=canvas.water;
 if(line.props.still)return;
 const box=canvas.getBoundingClientRect();
 if(!box.width)return;
 const point=Number.isFinite(clientX)&&clientX!==0?clamp((clientX-box.left)/box.width,0,1):.33;
 line.impulse={u:point,t:performance.now(),power:force};
 line.dirty=true;next();
}
function makeLine(canvas){
 const ctx=canvas.getContext('2d');
 const l={canvas,props:{},impulse:null,last:0,w:0,h:0,c:0,span:0,v:0,amp:0,dirty:true,alive:false,
  measure(){
   const rect=canvas.getBoundingClientRect();
   l.w=rect.width;l.h=rect.height;
   const dpr=Math.min(2.5,window.devicePixelRatio||1);
   const width=Math.round(l.w*dpr),height=Math.round(l.h*dpr);
   if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height}
   if(!width||!height)return;
   ctx.setTransform(width/l.w,0,0,height/l.h,0,0);
   const css=getComputedStyle(canvas);
   l.base=css.getPropertyValue('--rule').trim();
   l.accent=css.getPropertyValue('--wave').trim();
   l.swell=css.getPropertyValue('--swell').trim();
   l.track=css.getPropertyValue('--track').trim();
   l.fg=css.getPropertyValue('--dim').trim();
   l.center=l.w*.5;l.len=0;
   if(l.props.kind==='nav'){
    const anchor=canvas.parentElement.querySelector('[aria-current="page"] .nav-label');
    if(anchor){
     const a=anchor.getBoundingClientRect();
     l.center=a.x-rect.x+a.width*.5;
     l.len=a.width+6;
    }
    if(!l.span||Math.abs(l.c-l.center)>l.w*.52||l.props.still){l.span=l.len;l.c=l.center;l.v=0}
   }
   l.dirty=true;next();
  },
  paint(time){
   const {kind,active=false,part=0,still}=l.props;
   const {w,h}=l;
   if(!w||!h)return false;
   const y=h*.5, dt=l.last?clamp((time-l.last)/1000,0,.05):.016;
   l.last=time;
   const nav=kind==='nav',progress=kind==='progress',scan=kind==='scan';
   const on=active&&!still&&(progress||scan);
   const desired=on?1:0;
   l.amp=still?0:l.amp+(desired-l.amp)*(1-Math.exp(-dt*14));
   if(Math.abs(desired-l.amp)<.002)l.amp=desired;
   const t=time*.001;
   if(still||l.impulse&&time-l.impulse.t>=pulseMs)l.impulse=null;
   let moving=false;
   if(nav){
    // Solução analítica de uma mola criticamente amortecida. Retorna do ponto atual ao inverter o gesto.
    const omega=22, d=l.c-l.center, r=l.v+omega*d, decay=Math.exp(-omega*dt);
    l.c=l.center+(d+r*dt)*decay;l.v=(l.v-omega*r*dt)*decay;
    l.span+=(l.len-l.span)*(1-Math.exp(-dt*22));
    moving=Math.abs(l.c-l.center)>.08||Math.abs(l.v)>.8||Math.abs(l.len-l.span)>.08;
    if(!moving||still){l.c=l.center;l.v=0;l.span=l.len}
   }
   const pulse=l.impulse;
   const age=pulse?Math.max(0,time-pulse.t)/1000:0;
   const source=pulse?pulse.u*w:0,front=(w*.83+120)*age;
   const strength=pulse?pulse.power*5*(1-Math.exp(-50*age))*Math.pow(1-age*1000/pulseMs,1.64):0;
   const waveAt=x=>{
    if(!pulse)return 0;
    const d=Math.abs(x-source)-front;
    const a=d/Math.max(40,Math.min(125,w*.24));
    return a*a<10?strength*Math.exp(-a*a)*Math.cos(.082*d-age*4):0;
   };
   ctx.clearRect(0,0,w,h);
   ctx.lineCap='round';ctx.lineJoin='round';
   function line(x1,x2,color,weight,fn){
    if(x1>=x2)return;
    ctx.beginPath();ctx.moveTo(x1,y+(fn?fn(x1):0));
    if(fn)for(let x=x1+1.5;x<x2;x+=1.5)ctx.lineTo(x,y+fn(x));
    ctx.lineTo(x2,y+(fn?fn(x2):0));
    ctx.strokeStyle=color;ctx.lineWidth=weight;ctx.stroke();
   }
   if(progress && part==null){
    // Indeterminate transfer. Never imply a known fraction or endpoint.
    line(1,w-1,l.track,2);
    if(l.amp>0){
     const span=Math.min(w*.25,80),center=w*(.5+.42*Math.sin(t*2));
     line(Math.max(1,center-span),Math.min(w-1,center+span),l.accent,2.2,x=>
       Math.sin((x-center)*.12-t*4.5)*3.5*l.amp*Math.pow(Math.cos((x-center)/span*pi*.5),2));
    }
   }else if(progress){
    if(l.displayPart==null||still||!active||part<l.displayPart)l.displayPart=part;
    l.displayPart+=(part-l.displayPart)*(1-Math.exp(-dt*18));
    if(Math.abs(part-l.displayPart)<.00012)l.displayPart=part;
    const end=clamp((w-6)*l.displayPart+3,3,w-3);
    line(end+6,w-2,l.track,2);
    const profile=x=>{
     const f=clamp((end-x)/24,0,1)*clamp(x/15,0,1);
     const tail=.28+.72*Math.exp(-Math.pow((end-x-31)/100,2));
     const height=4.2*l.amp*f*tail;
     return height*(Math.sin(x*.145-t*5.2)+.17*Math.sin(x*.29-t*10.4))+.3*f*waveAt(x);
    };
    line(2,end,active?l.accent:l.fg,2.7,profile);
    ctx.fillStyle=active?l.accent:l.fg;ctx.beginPath();ctx.arc(end,y,3.45,0,2*pi);ctx.fill();
   }else{
    const amplitude=nav?1:.76;
    const mid=x=>waveAt(x)*amplitude;
    const radius=Math.max(10,l.span/2+Math.min(13,Math.abs(l.v)*.013));
    const from=l.c-radius,to=l.c+radius;
    // Recorte transparente que acompanha a aba inclusive ao inverter o movimento.
    if(nav){
     ctx.save();ctx.beginPath();
     ctx.rect(0,0,Math.max(0,from),h);
     ctx.rect(to,0,Math.max(0,w-to),h);
     ctx.clip();
    }
    line(0,w,l.base,1,pulse?mid:null);
    if(pulse)for(const dir of [-1,1]){
     const center=source+front*dir;
     ctx.globalAlpha=Math.min(.75,strength/9);
     line(Math.max(0,center-62),Math.min(w,center+62),l.swell,1.45,mid);
     ctx.globalAlpha=1;
    }
    if(nav){
     ctx.restore();
     const magnitude=still?0:3.05+Math.min(2,Math.abs(l.v)*.008);
     const phi=moving?clamp(l.v*.003,-1,1):0;
     line(from,to,l.accent,2.35,x=>{
      const u=(x-from)/(to-from), taper=Math.pow(Math.sin(pi*u),2);
      return mid(x)*.48+magnitude*taper*Math.sin(u*4*pi-phi);
     });
    }
    if(scan&&l.amp>0){
     const center=still?w*.5:w*(.5+.43*Math.sin(t*3.4));
     const span=Math.min(w*.5,139);
     ctx.globalAlpha=l.amp;
     line(Math.max(0,center-span),Math.min(w,center+span),l.accent,2.1,x=>{
      const u=(x-center)/span;
      return Math.sin((x-center)*.094-t*7)*5.9*Math.pow(Math.cos(u*pi*.5),2)
     });ctx.globalAlpha=1;
    }
   }
   return moving||!!pulse||on||l.amp!==desired;
  }
 };
 return l;
}

// The same pair of observers serves all dividers and active transfers.
// Detach canvases before replacing rows so inactive jobs keep no running clocks.
const resize=new ResizeObserver(entries=>{
 for(const {target} of entries)target.water?.measure();
});
const viewport=new IntersectionObserver(entries=>{
 for(const {target,isIntersecting} of entries){
  const l=target.water;
  if(!l)continue;
  l.visible=isIntersecting;
  if(l.visible){l.last=0;l.measure()}
  else l.alive=false;
 }
});
let reduced=false;
function mount(canvas,kind='rule'){
 const l=makeLine(canvas);
 canvas.water=l;
 l.props={kind,still:reduced,active:false,part:null};
 canvas.classList.add('water',kind);canvas.setAttribute('aria-hidden','true');
 lines.add(l);resize.observe(canvas);viewport.observe(canvas);
 return canvas;
}
function create(kind){return mount(document.createElement('canvas'),kind)}
function release(container){
 for(const c of container.querySelectorAll('canvas.water')){
  resize.unobserve(c);viewport.unobserve(c);lines.delete(c.water);delete c.water;
 }
}
function update(canvas,active,part=null){
 const l=canvas.water;
 if(l.props.part===part&&l.props.active===active)return;
 if(part==null)l.displayPart=undefined;
 l.props.part=part;l.props.active=active;
 l.dirty=true;
 if(l.visible)next();
}
function refresh(still=reduced){
 reduced=still;
 for(const l of lines){
  l.props.still=still;
  if(still)l.impulse=null;
  if(l.visible)l.measure();
 }
}
window.addEventListener('resize',()=>refresh(),{passive:true});
document.fonts.ready.then(()=>refresh());
return {create,mount,update,refresh,splash,release};
})();

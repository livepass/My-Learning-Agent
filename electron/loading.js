'use strict';
(()=>{
const pi=Math.PI, tau=2*pi, {sin,cos,pow}=Math;
const clamp=n=>Math.max(0,Math.min(1,n));
function smooth(a,b,t){let u=clamp((t-a)/(b-a)); return u*u*(3-2*u)}
function out(a,b,t){return 1-pow(1-clamp((t-a)/(b-a)),4)}
let seed=387;
function rand(){seed=seed*16807%2147483647;return seed/2147483647}
const list=(n,fn)=>Array.from({length:n},(_,i)=>fn(i));
function grad(c,x,y,x1,y1,...stops){
  const g=c.createLinearGradient(x,y,x1,y1);
  stops.forEach((color,i)=>g.addColorStop(i/(stops.length-1),color));return g
}
function glow(c,x,y,r,color){
  const g=c.createRadialGradient(x,y,0,x,y,r);
  // Canvas interpolates RGB as well as alpha. Transparent black made the
  // sunrise look grey at the edges, so keep the same hue all the way out.
  const clear=color.startsWith('#')?color.slice(0,7)+'00':color.replace(/,[^,]*\)$/,',0)');
  g.addColorStop(0,color);g.addColorStop(1,clear);
  c.fillStyle=g;c.fillRect(x-r,y-r,2*r,2*r)
}
function circle(c,x,y,r,color){
  c.fillStyle=color;c.beginPath();c.arc(x,y,r,0,tau);c.fill()
}
function path(c,shape,fill,stroke,width=1){
  const p=typeof shape==='string'?new Path2D(shape):shape;
  if(fill){c.fillStyle=fill;c.fill(p)}
  if(stroke){c.lineWidth=width;c.strokeStyle=stroke;c.stroke(p)}
}
function layer(c,alpha,f){
  if(alpha<=0)return;
  c.save();c.globalAlpha*=clamp(alpha);f();c.restore()
}
function surface(w,h,scale){
  const el=document.createElement('canvas');
  el.width=w*scale;el.height=h*scale;
  const c=el.getContext('2d');c.scale(scale,scale);return c
}
const mark=["M10 2v15","M7 22a4 4 0 0 1-4-4 1 1 0 0 1 1-1h16a1 1 0 0 1 1 1 4 4 0 0 1-4 4z","M9.159 2.46a1 1 0 0 1 1.521-.193l9.977 8.98A1 1 0 0 1 20 13H4a1 1 0 0 1-.824-1.567z"].map(d=>new Path2D(d));
function boatMark(c,x,y,width){
  c.save();c.translate(x,y);c.scale(width/24,width/24);c.translate(-12,-12);
  c.lineJoin=c.lineCap='round';
  path(c,mark[0],null,'white',1.6);
  path(c,mark[1],'#adf2ff','#adf2ff',1.6);
  path(c,mark[2],'#ffffff42','white',1.6);
  c.restore()
}
function lettering(c,t,y,title,sub,delay=0){
  c.save();c.textAlign='center';c.textBaseline='middle';
  c.font='bold 32px Georgia,"Songti SC",SimSun,serif';
  ['知','屿'].forEach((letter,i)=>{
    const f=out(delay+.28+.1*i,delay+1.35+.1*i,t);
    layer(c,f,()=>{c.fillStyle=title;c.fillText(letter,181+i*38,y+10*(1-f))})
  });
  layer(c,smooth(delay+.55,delay+1.5,t),()=>{
    c.fillStyle=sub;c.font='13px "Microsoft YaHei UI","PingFang SC",sans-serif';
    c.fillText('让每一次学习，都有方向。',200,y+34+5*(1-out(delay+.6,delay+1.6,t)))
  });
  c.restore()
}
seed=731;
const mask=surface(80,80,1);
boatMark(mask,40,40,76);
const pixels=mask.getImageData(0,0,80,80).data;
const sparks=[];
for(let y=0;y<80;y+=1.5)for(let x=0;x<80;x+=1.5){
  if(pixels[4*(Math.floor(y)*80+Math.floor(x))+3]<130||rand()<.21)continue;
  sparks.push([x-40,y-40,rand()*tau,54+rand()*172,rand()*.65,rand()])
}
const stars=list(165,()=>[rand()*400,rand()*280,rand(),rand()*tau]);
function cosmos(c,t){
  c.fillStyle=grad(c,0,0,330,280,'#0c112c','#12173b','#080f29');c.fillRect(0,0,400,280);
  glow(c,200,94,135,'#4753cd73');
  glow(c,364,275,161,'#6531b94d');
  glow(c,30,281,161,'#2153c852');
  for(let i=0;i<26;i++){
    const h=i*2.2;
    c.beginPath();c.moveTo(-12,159+h+10*sin(t+i*.08));
    c.bezierCurveTo(120,188+h+24*sin(t*.8),206,340-h,414,158+h+20*cos(t*.9));
    c.strokeStyle=i%5===0?'#87aeff35':'#9387ff1a';c.lineWidth=.65;c.stroke()
  }
  for(const [x,y,r,phase] of stars){
    layer(c,.48+.35*sin(t*1.6+phase),()=>circle(c,x+cos(t+phase)*2,y-t*1.1,r*.78,'#c9dbff'))
  }
  c.save();c.translate(200,91+sin(t*2)*1.6);
  c.globalCompositeOperation='lighter';
  const f=smooth(.15,2.1,t);
  glow(c,0,0,66,'#344d9b6e');
  for(let i=0;i<3;i++){
    layer(c,.33-.19*f,()=>{
      c.rotate(-.35+i*.23+.11*t);c.beginPath();
      c.ellipse(0,0,88+i*9-14*f,32+i*5,0,0,tau);c.lineWidth=.7;c.strokeStyle='#9ea6ff';c.stroke();
      circle(c,(88+i*9-14*f)*cos(t+i*2),(32+i*5)*sin(t+i*2),1.45,'#96cdff')
    })
  }
  sparks.forEach(([x,y,angle,r,delay,p])=>{
    const u=1-smooth(delay,delay+1.75,t),a=angle+u*2.1;
    const dx=x+cos(a)*r*u,dy=y+sin(a)*r*.69*u;
    c.fillStyle=y>14?'#6cf1ff':p<.65?'#b3caff':'#b398ff';
    c.globalAlpha=.55+.35*sin(t*3+angle);
    const size=.8+p*1.25;
    c.fillRect(dx-size/2,dy-size/2,size,size);
    if(u>.05&&u<.96&&p>.65){
      c.beginPath();c.moveTo(dx,dy);c.lineTo(dx+cos(a+.7)*5,dy+sin(a+.7)*4);
      c.strokeStyle='#a5ccff88';c.lineWidth=.55;c.stroke()
    }
  });
  c.globalAlpha=1;
  layer(c,smooth(1.3,2.6,t)*.46,()=>{
    c.shadowColor='#679fff';c.shadowBlur=18;boatMark(c,0,0,76)
  });
  const peak=Math.exp(-pow((t-2.2)*4,2));
  glow(c,0,0,61,`rgba(185,213,255,${peak*.58})`);
  c.restore();
  lettering(c,t,166,'#f2f6ff','#bcc9ed',.63)
}
// The main process closes this window on service readiness, never on a timer.
const canvas = document.querySelector("canvas");
const ctx = canvas.getContext("2d");
const motion = matchMedia("(prefers-reduced-motion: reduce)");
const start = performance.now();
function tick(now) {
  const t = motion.matches ? 3 : Math.min(3, (now - start) / 1000);
  ctx.setTransform(2, 0, 0, 2, 0, 0);
  ctx.save();
  cosmos(ctx, t);
  ctx.restore();
  if (t < 3) requestAnimationFrame(tick);
}
tick(start);
})();

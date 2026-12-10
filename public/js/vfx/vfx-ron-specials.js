/* NEXUS MAHJONG — RON special effects (Canvas 2D, dependency-free) */
(function () {
  'use strict';
  const IDS = ['ron_issen', 'ron_meteor', 'ron_sakura', 'ron_wave', 'ron_eclipse', 'tsumo_moon', 'tsumo_nexus', 'tsumo_rainbow', 'tsumo_flame', 'tsumo_star', 'tsumo_snow', 'tsumo_gold', 'tsumo_forest', 'ron_aurora', 'tsumo_galaxy'];
  const DURATION = 4500, MAX_DPR = 1.5;
  let active = null;

  function rng(seed) {
    let s = seed >>> 0 || 1;
    return () => { s = (s + 0x6D2B79F5) >>> 0; let t=s; t=Math.imul(t^(t>>>15),t|1); t^=t+Math.imul(t^(t>>>7),t|61); return ((t^(t>>>14))>>>0)/4294967296; };
  }
  function hash(s) { let h=2166136261; for (const c of String(s || 'nexus-ron')) h=Math.imul(h^c.charCodeAt(0),16777619); return h>>>0 || 1; }
  function palette(id) {
    return ({
      ron_issen:['#ff4d35','#ff9b38','#ffe28a'],
      ron_meteor:['#ffb45c','#ff6b35','#fff4d6'],
      ron_sakura:['#ff9fc8','#ffd2e4','#fff7fb'],
      ron_wave:['#49d9ff','#258bc9','#d9fbff'],
      ron_eclipse:['#9da9df','#d8c4ff','#ffe7a8'],
      tsumo_moon:['#a9c9ff','#e4edff','#fff5d6'],
      tsumo_nexus:['#45e6d0','#4a9dff','#c9fff7'],
      tsumo_rainbow:['#ff6b8a','#ffd166','#75e0b5'],
      tsumo_flame:['#ff4b24','#ff9b32','#fff0a6'],
      tsumo_star:['#8fc8ff','#d9e9ff','#ffffff'],
      tsumo_snow:['#a8e8ff','#e6fbff','#ffffff'],
      tsumo_gold:['#c98a22','#ffd45c','#fff2b0'],
      tsumo_forest:['#4bb879','#a5df78','#e6ffd0'],
      ron_aurora:['#5effc3','#4ad8ff','#c39bff'],
      tsumo_galaxy:['#7a5cff','#ff6bd5','#a8ecff']
    })[id];
  }
  function setupCanvas(overlay) {
    const c=document.createElement('canvas'); c.className='nexusRonCanvas'; c.setAttribute('aria-hidden','true');
    overlay.insertBefore(c,overlay.firstChild);
    const ctx=c.getContext('2d',{alpha:true,desynchronized:true});
    if (!ctx) { c.remove(); return null; }
    return {canvas:c,ctx};
  }
  function resize(s) {
    s.w=Math.max(1,innerWidth||document.documentElement.clientWidth);
    s.h=Math.max(1,innerHeight||document.documentElement.clientHeight);
    s.dpr=Math.min(MAX_DPR,(devicePixelRatio||1),Math.sqrt(1600000/Math.max(1,s.w*s.h)));
    s.canvas.width=Math.round(s.w*s.dpr); s.canvas.height=Math.round(s.h*s.dpr);
    s.canvas.style.width=s.w+'px'; s.canvas.style.height=s.h+'px';
    s.ctx.setTransform(s.dpr,0,0,s.dpr,0,0);
  }
  const glowSprites={};
  function glow(ctx,x,y,r,color,a) {
    if(!(a>0)||!(r>0))return;
    let sp=glowSprites[color];
    if(!sp){
      sp=document.createElement('canvas'); sp.width=sp.height=128;
      const g=sp.getContext('2d');
      const grad=g.createRadialGradient(64,64,0,64,64,64);
      grad.addColorStop(0,color.replace(')',',1)').replace('rgb','rgba'));
      grad.addColorStop(1,'rgba(255,255,255,0)');
      g.fillStyle=grad; g.fillRect(0,0,128,128);
      glowSprites[color]=sp;
    }
    ctx.save(); ctx.globalAlpha*=Math.min(1,a);
    ctx.drawImage(sp,x-r,y-r,r*2,r*2);
    ctx.restore();
  }
  const dotSprites={};
  function dotSprite(color) {
    let sp=dotSprites[color];
    if(!sp){
      sp=document.createElement('canvas'); sp.width=sp.height=64;
      const g=sp.getContext('2d');
      const grad=g.createRadialGradient(32,32,0,32,32,32);
      grad.addColorStop(0,'#ffffff'); grad.addColorStop(.25,color); grad.addColorStop(1,'rgba(255,255,255,0)');
      g.fillStyle=grad; g.fillRect(0,0,64,64);
      dotSprites[color]=sp;
    }
    return sp;
  }
  function measureHandTarget(overlay,el) {
    if(!overlay||!el)return null;
    const o=overlay.getBoundingClientRect();
    const tiles=Array.from(el.querySelectorAll('.tile')).map(element=>{
      const r=element.getBoundingClientRect();
      return r.width>0&&r.height>0?{
        element,left:r.left-o.left,right:r.right-o.left,top:r.top-o.top,bottom:r.bottom-o.top,
        x:r.left-o.left+r.width*.5,y:r.top-o.top+r.height*.5,w:r.width,h:r.height
      }:null;
    }).filter(Boolean).sort((a,b)=>a.left-b.left);
    const r=tiles.length?{
      left:Math.min(...tiles.map(x=>x.left)),right:Math.max(...tiles.map(x=>x.right)),
      top:Math.min(...tiles.map(x=>x.top)),bottom:Math.max(...tiles.map(x=>x.bottom))
    }:(()=>{
      const box=el.getBoundingClientRect();
      return {left:box.left-o.left,right:box.right-o.left,top:box.top-o.top,bottom:box.bottom-o.top};
    })();
    const {left,right,top,bottom}=r;
    return {left,right,top,bottom,x:(left+right)*.5,y:(top+bottom)*.5,w:right-left,h:bottom-top,tiles};
  }
  function refreshHandTarget(s) {
    if(s.handEl)s.handTarget=measureHandTarget(s.overlay,s.handEl);
  }
function getRonSlashPaths(hand,width,height) {
  const left=hand.left,right=hand.right,top=hand.top,bottom=hand.bottom;
  const boxW=right-left,boxH=bottom-top;
  const span=Math.hypot(width,height)*.76;
  const make=(name,px,py,dx,dy,at,power,trail)=>{
    const length=Math.hypot(dx,dy)||1;
    dx/=length;dy/=length;
    return {
      name,
      start:[px-dx*span,py-dy*span],
      end:[px+dx*span,py+dy*span],
      impact:[px,py],
      dx,dy,at,duration:82,hit:at+82,power,trail
    };
  };
  // Six different vectors, deliberately distributed across the glass surface.
  return [
    make("diagonal-up",left+boxW*.22,top+boxH*.70,1,-1,560,.76,118),
    make("horizontal-left",left+boxW*.78,top+boxH*.38,-1,.08,700,.82,120),
    make("vertical-up",left+boxW*.49,top+boxH*.72,0,-1,840,.88,125),
    make("diagonal-down",left+boxW*.76,top+boxH*.28,1,1,980,.94,130),
    make("horizontal-right",left+boxW*.25,top+boxH*.68,1,-.14,1120,1.02,145),
    make("diagonal-cross",left+boxW*.61,top+boxH*.30,-1,1,1260,1.2,190)
  ];
}

function drawHandRevealMask(state,time,ctx,width,height) {
  const hand=state.handTarget;
  if(!hand||!hand.w||!hand.h)return;
  const left=hand.left-2,right=hand.right+2,top=hand.top-2,bottom=hand.bottom+2;
  const paneW=right-left,paneH=bottom-top;
  const clamp=v=>Math.max(0,Math.min(1,v));
  const burstAt=1440,burstDuration=620;

  if(time<burstAt){
    // A dark frosted glass veil keeps every uncut tile unreadable.
    ctx.save();
    ctx.globalCompositeOperation="source-over";
    ctx.beginPath();
    const radius=Math.min(5,paneH*.12);
    ctx.moveTo(left+radius,top);
    ctx.lineTo(right-radius,top);ctx.quadraticCurveTo(right,top,right,top+radius);
    ctx.lineTo(right,bottom-radius);ctx.quadraticCurveTo(right,bottom,right-radius,bottom);
    ctx.lineTo(left+radius,bottom);ctx.quadraticCurveTo(left,bottom,left,bottom-radius);
    ctx.lineTo(left,top+radius);ctx.quadraticCurveTo(left,top,left+radius,top);
    ctx.closePath();ctx.clip();
    const glass=ctx.createLinearGradient(left,top,right,bottom);
    glass.addColorStop(0,"rgba(11,25,38,.93)");
    glass.addColorStop(.48,"rgba(7,18,30,.92)");
    glass.addColorStop(1,"rgba(11,25,38,.93)");
    ctx.globalAlpha=1;ctx.fillStyle=glass;ctx.fillRect(left,top,paneW,paneH);
    const sheen=ctx.createLinearGradient(left,top,left,bottom);
    sheen.addColorStop(0,"rgba(225,242,248,.10)");
    sheen.addColorStop(.18,"rgba(225,242,248,.025)");
    sheen.addColorStop(.82,"rgba(225,242,248,0)");
    sheen.addColorStop(1,"rgba(225,242,248,.065)");
    ctx.fillStyle=sheen;ctx.fillRect(left,top,paneW,paneH);
    ctx.restore();

    // Only the blade's narrow track is erased. All completed tracks remain open.
    const cuts=getRonSlashPaths(hand,width,height);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(left+radius,top);ctx.lineTo(right-radius,top);
    ctx.quadraticCurveTo(right,top,right,top+radius);
    ctx.lineTo(right,bottom-radius);ctx.quadraticCurveTo(right,bottom,right-radius,bottom);
    ctx.lineTo(left+radius,bottom);ctx.quadraticCurveTo(left,bottom,left,bottom-radius);
    ctx.lineTo(left,top+radius);ctx.quadraticCurveTo(left,top,left+radius,top);
    ctx.closePath();ctx.clip();
    ctx.globalCompositeOperation="destination-out";
    ctx.globalAlpha=1;ctx.strokeStyle="rgba(0,0,0,1)";
    ctx.lineCap="round";ctx.lineJoin="round";
    for(const cut of cuts){
      const progress=clamp((time-cut.at)/cut.duration);
      if(progress<=0)continue;
      const x=cut.start[0]+(cut.end[0]-cut.start[0])*progress;
      const y=cut.start[1]+(cut.end[1]-cut.start[1])*progress;
      const hitAge=time-cut.hit;
      const revealWidth=hitAge<0?3.2:Math.min(10,3.2+hitAge*.012);
      ctx.lineWidth=revealWidth;
      ctx.beginPath();ctx.moveTo(cut.start[0],cut.start[1]);ctx.lineTo(x,y);ctx.stroke();
    }
    ctx.restore();
    return;
  }

  // The sixth cut breaks the single pane into connected glass facets.
  const q=clamp((time-burstAt)/burstDuration);
  const perimeter=[
    [left,top],[left+paneW*.24,top],[left+paneW*.51,top],[left+paneW*.77,top],[right,top],
    [right,top+paneH*.5],[right,bottom],[left+paneW*.73,bottom],[left+paneW*.48,bottom],
    [left+paneW*.23,bottom],[left,bottom],[left,top+paneH*.5]
  ];
  const center=[left+paneW*.5,top+paneH*.5];
  for(let i=0;i<perimeter.length;i++){
    const p1=perimeter[i],p2=perimeter[(i+1)%perimeter.length];
    const mx=(center[0]+p1[0]+p2[0])/3,my=(center[1]+p1[1]+p2[1])/3;
    const vx=mx-center[0],vy=my-center[1],length=Math.hypot(vx,vy)||1;
    const push=q*(24+(i%3)*9);
    const tx=vx/length*push,ty=vy/length*push-q*3;
    ctx.save();ctx.translate(mx+tx,my+ty);
    ctx.rotate((i%2?1:-1)*q*(.08+(i%4)*.035));
    ctx.globalCompositeOperation="source-over";
    ctx.globalAlpha=.88*(1-clamp((q-.62)/.38));
    ctx.fillStyle=i%2?"rgba(7,18,28,.9)":"rgba(4,13,21,.91)";
    ctx.strokeStyle="rgba(241,246,241,.92)";ctx.lineWidth=1;
    ctx.shadowBlur=0;
    ctx.beginPath();ctx.moveTo(center[0]-mx,center[1]-my);
    ctx.lineTo(p1[0]-mx,p1[1]-my);ctx.lineTo(p2[0]-mx,p2[1]-my);
    ctx.closePath();ctx.fill();ctx.stroke();ctx.restore();
  }
}

function drawRonMultiSlash(state,time,fade,ctx,width,height) {
  const hand=state.handTarget||{left:width*.08,right:width*.92,top:height*.5-20,bottom:height*.5+20,w:width*.84,h:40,x:width*.5,y:height*.5};
  const {left,right,top,bottom,x:cx,y:cy}=hand;
  const boxW=right-left,boxH=bottom-top;
  const clamp=v=>Math.max(0,Math.min(1,v));
  const cuts=getRonSlashPaths(hand,width,height);

  // Six blade sweeps. Each one has its own approach, direction and short afterimage.
  for(let n=0;n<cuts.length;n++){
    const cut=cuts[n];
    const q=clamp((time-cut.at)/cut.duration);
    if(q>0){
      const progress=1-Math.pow(1-q,3);
      const x=cut.start[0]+(cut.end[0]-cut.start[0])*progress;
      const y=cut.start[1]+(cut.end[1]-cut.start[1])*progress;
      const tail=clamp(1-(time-cut.at-cut.duration)/cut.trail);
      const alpha=fade*tail*cut.power;
      const gradient=ctx.createLinearGradient(cut.start[0],cut.start[1],cut.end[0],cut.end[1]);
      gradient.addColorStop(0,"rgba(255,174,67,0)");
      gradient.addColorStop(.18,"rgba(255,192,88,.94)");
      gradient.addColorStop(.48,"rgba(255,255,248,1)");
      gradient.addColorStop(.84,"rgba(255,190,79,.94)");
      gradient.addColorStop(1,"rgba(255,174,67,0)");
      const layers=[[30,gradient,.22,0],[10,"#ffbd57",.58,0],[3.8,"#fff0c5",1,0],[1.35,"#ffffff",.96,0]];
      for(const [lineWidth,color,opacity,blur] of layers){
        ctx.save();ctx.globalCompositeOperation="lighter";ctx.globalAlpha=alpha*opacity;
        ctx.lineWidth=lineWidth;ctx.lineCap="round";ctx.strokeStyle=color;
        ctx.shadowColor="#fff0c8";ctx.shadowBlur=blur;
        ctx.beginPath();ctx.moveTo(cut.start[0],cut.start[1]);ctx.lineTo(x,y);ctx.stroke();ctx.restore();
      }
    }

    // Small local flash at the hand intersection, stronger toward the finisher.
    const flash=clamp(1-Math.abs(time-cut.hit)/46);
    if(flash>0){
      const hitX=cut.impact[0],hitY=cut.impact[1];
      ctx.save();ctx.globalCompositeOperation="screen";
      const radius=20+flash*25*cut.power;
      const glow=ctx.createRadialGradient(hitX,hitY,0,hitX,hitY,radius);
      glow.addColorStop(0,"rgba(255,255,247,.9)");
      glow.addColorStop(.28,"rgba(255,213,130,.35)");
      glow.addColorStop(1,"rgba(255,255,255,0)");
      ctx.globalAlpha=fade*flash*.72;ctx.fillStyle=glow;
      ctx.fillRect(hitX-radius,hitY-radius,radius*2,radius*2);ctx.restore();
    }
  }

  // Six persistent fractures on one continuous hand-wide glass pane.
  if(time<1440){
    const cracks=cuts.map((cut,index)=>({cut,hit:cut.hit,index,power:cut.power}));
    ctx.save();
    ctx.beginPath();ctx.rect(left-3,top-4,boxW+6,boxH+8);ctx.clip();
    for(const crack of cracks){
      const age=time-crack.hit;
      if(age<0)continue;
      const appear=clamp(age/42);
      const alpha=fade*appear*crack.power;
      if(alpha<.004)continue;
      const x0=crack.cut.start[0],y0=crack.cut.start[1];
      const x1=crack.cut.end[0],y1=crack.cut.end[1];

      // A dark hairline under the bright cut makes the fracture feel embedded in glass.
      ctx.save();ctx.globalCompositeOperation="multiply";ctx.globalAlpha=alpha*.58;
      ctx.strokeStyle="rgba(18,22,28,.9)";ctx.lineWidth=2.6;
      ctx.lineCap="round";ctx.lineJoin="round";
      ctx.beginPath();ctx.moveTo(x0,y0);ctx.lineTo(x1,y1);ctx.stroke();
      ctx.globalCompositeOperation="screen";ctx.globalAlpha=alpha*.88;
      ctx.strokeStyle="#fff9e9";ctx.lineWidth=crack.index===5?1.7:1.25;
      ctx.shadowBlur=0;
      ctx.beginPath();ctx.moveTo(x0,y0);ctx.lineTo(x1,y1);ctx.stroke();

      // Two restrained branch cracks per strike, placed at the actual hand intersections.
      const impactX=crack.cut.impact[0],impactY=crack.cut.impact[1];
      const branchPoints=[
        [impactX-boxW*.055,impactY-boxH*.08],
        [impactX+boxW*.055,impactY+boxH*.08]
      ];
      ctx.globalAlpha=alpha*.66;ctx.lineWidth=.75;ctx.shadowBlur=0;
      for(let j=0;j<branchPoints.length;j++){
        const [bx,by]=branchPoints[j],dir=(crack.index+j)%2?1:-1;
        ctx.beginPath();ctx.moveTo(bx,by);
        ctx.lineTo(bx+dir*boxH*(.11+(crack.index%2)*.035),by-boxH*.13);
        ctx.lineTo(bx+dir*boxH*.19,by-boxH*.2);
        ctx.stroke();
      }
      ctx.restore();
    }
    ctx.restore();
  }
}


function issenCenter(s) {
  const hand = s.handTarget;
  return hand && hand.w ? [hand.x, hand.y] : [s.w * .5, s.h * .53];
}
function spawnSparks(s, x, y, n, power) {
  if (!s.sparks) s.sparks = [];
  const p = palette(s.id), r = s.random;
  for (let i = 0; i < n; i++) {
    const a = r() * Math.PI * 2, sp = (0.6 + r() * 2.6) * (power || 1);
    s.sparks.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 0.7, life: 1, decay: 0.008 + r() * 0.016, size: 1 + r() * 2.6, c: p[Math.floor(r() * 3) % 3] });
  }
  if (s.sparks.length > 260) s.sparks.splice(0, s.sparks.length - 260);
}
function drawIssenBackdrop(s, t, fade, ctx, w, h) {
  const [hx, hy] = issenCenter(s);
  const clamp = v => Math.max(0, Math.min(1, v));
  // Persistent warm aura behind the hand.
  glow(ctx, hx, hy, Math.min(w, h) * .34, 'rgb(255,150,60)', .10 * fade);
  if (t < 580) {
    // Iaido charge: light converges, wind streaks sweep the whole screen.
    const q = clamp(t / 580);
    glow(ctx, hx, hy, Math.min(w, h) * (.30 - .16 * q), 'rgb(255,190,90)', .16 + .30 * q);
    ctx.save();
    ctx.globalAlpha = fade * .35 * (0.4 + 0.6 * q);
    ctx.strokeStyle = '#ffd9a0'; ctx.lineCap = 'round';
    for (let i = 0; i < 7; i++) {
      const yy = hy + ((i * 53) % 160) - 80, off = ((t * 1.4 + i * 211) % (w * 1.3)) - w * .15;
      ctx.lineWidth = 1 + (i % 3);
      ctx.beginPath(); ctx.moveTo(off, yy); ctx.lineTo(off + 90 + q * 130, yy); ctx.stroke();
    }
    ctx.restore();
    // Thin horizontal blade-line gathers at hand height.
    ctx.save(); ctx.globalCompositeOperation = 'screen';
    const lg = ctx.createLinearGradient(0, 0, w, 0);
    lg.addColorStop(0, 'rgba(255,180,80,0)'); lg.addColorStop(.5, 'rgba(255,240,200,' + (0.55 * q) + ')'); lg.addColorStop(1, 'rgba(255,180,80,0)');
    ctx.fillStyle = lg; ctx.fillRect(0, hy - 1, w, 2);
    ctx.restore();
  }
  // Brief warm wash on the last three impacts.
  if (s.handTarget) {
    const cuts = getRonSlashPaths(s.handTarget, w, h);
    for (let i = 3; i < cuts.length; i++) {
      const a = clamp(1 - Math.abs(t - cuts[i].hit) / 90);
      if (a > 0) { ctx.save(); ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = a * .14 * fade; ctx.fillStyle = '#ffdf9e'; ctx.fillRect(0, 0, w, h); ctx.restore(); }
    }
  }
}
function drawIssenAftermath(s, t, fade, ctx, w, h) {
  const [hx, hy] = issenCenter(s);
  const clamp = v => Math.max(0, Math.min(1, v));
  const p = palette(s.id);
  // Shatter flash + twin shockwaves sweeping the whole screen.
  if (t >= 1440 && t < 1780) {
    ctx.save(); ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = clamp(1 - (t - 1440) / 340) * .5 * fade;
    ctx.fillStyle = '#fff3d0'; ctx.fillRect(0, 0, w, h); ctx.restore();
  }
  if (t >= 1440 && t < 2600) {
    const q = (t - 1440) / 1160;
    for (let ring = 0; ring < 2; ring++) {
      const qq = q - ring * .16; if (qq <= 0 || qq >= 1) continue;
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = fade * (1 - qq) * .55;
      ctx.strokeStyle = ring ? '#ffb45c' : '#fff0c5';
      ctx.beginPath(); ctx.arc(hx, hy, 24 + qq * Math.max(w, h) * .72, 0, Math.PI * 2);
      ctx.globalAlpha *= .28; ctx.lineWidth = 3.5 * (1 - qq) + 8; ctx.stroke();
      ctx.globalAlpha = fade * (1 - qq) * .55; ctx.lineWidth = 3.5 * (1 - qq) + .6; ctx.stroke(); ctx.restore();
    }
  }
  // Diagonal afterglow bands (the cross the blades left in the air).
  if (t >= 1500 && t < 3300) {
    const a = clamp((t - 1500) / 260) * clamp((3300 - t) / 700);
    ctx.save(); ctx.translate(hx, hy); ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = a * .16 * fade;
    for (const ang of [-0.62, 0.62]) {
      ctx.save(); ctx.rotate(ang);
      const bg = ctx.createLinearGradient(-w, 0, w, 0);
      bg.addColorStop(0, 'rgba(255,170,70,0)'); bg.addColorStop(.5, 'rgba(255,230,170,.9)'); bg.addColorStop(1, 'rgba(255,170,70,0)');
      ctx.fillStyle = bg; ctx.fillRect(-w, -13, w * 2, 26); ctx.restore();
    }
    ctx.restore();
  }
  // Ember rain: warm sparks drifting down across the screen after the burst.
  if (t > 1560) {
    const n = s.lowPower ? 20 : 42;
    for (let i = 0; i < n; i++) {
      const seed = i * 31.7, x = ((i * 67) % 100) / 100 * w + Math.sin(t * .0011 + seed) * 22;
      const y = ((seed * 13 + t * (0.028 + (i % 4) * 0.008)) % (h + 30)) - 15;
      const tw = .45 + .55 * Math.abs(Math.sin(t * .003 + seed));
      const sz = (1.1 + (i % 3) * .8 + 7) * 2;
      ctx.globalAlpha = fade * tw * .8;
      ctx.drawImage(dotSprite(p[i % 3]), x - sz / 2, y - sz / 2, sz, sz);
    }
  }
  // Impact sparks (physics, spawned from frame()).
  if (s.sparks && s.sparks.length) {
    const dt = Math.min(50, Math.max(1, t - (s.lastT || t)));
    const next = [];
    for (const sp of s.sparks) {
      sp.x += sp.vx * dt * .06; sp.y += sp.vy * dt * .06; sp.vy += .0035 * dt; sp.vx *= .992; sp.life -= sp.decay * dt * .06;
      if (sp.life <= 0) continue;
      const sz = (sp.size * sp.life + .3 + 8) * 2;
      ctx.globalAlpha = Math.max(0, sp.life) * fade;
      ctx.drawImage(dotSprite(sp.c), sp.x - sz / 2, sp.y - sz / 2, sz, sz);
      next.push(sp);
    }
    s.sparks = next;
  }
  s.lastT = t;
}

function drawLimitedOverlay(s,t,fade,c,w,h,p) {
    const cx=w*.5, cy=h*.53, minWH=Math.min(w,h);
    // Prismatic edge frame with cycling hues.
    c.save();
    const hue=(t*.04)%360;
    c.globalAlpha=fade*.9;
    const inset=10, r=18, x0=inset, y0=inset, x1=w-inset, y1=h-inset;
    c.beginPath();
    c.moveTo(x0+r,y0); c.lineTo(x1-r,y0); c.quadraticCurveTo(x1,y0,x1,y0+r); c.lineTo(x1,y1-r); c.quadraticCurveTo(x1,y1,x1-r,y1);
    c.lineTo(x0+r,y1); c.quadraticCurveTo(x0,y1,x0,y1-r); c.lineTo(x0,y0+r); c.quadraticCurveTo(x0,y0,x0+r,y0); c.closePath();
    c.strokeStyle='hsla('+hue+',95%,68%,.32)'; c.lineWidth=10; c.stroke();
    c.strokeStyle='hsl('+hue+',95%,68%)'; c.lineWidth=3; c.stroke();
    c.strokeStyle='hsla('+((hue+120)%360)+',95%,75%,.5)'; c.lineWidth=1.2; c.shadowBlur=0;
    c.beginPath(); c.moveTo(x0+7,y0+7); c.lineTo(x1-7,y0+7); c.lineTo(x1-7,y1-7); c.lineTo(x0+7,y1-7); c.closePath(); c.stroke();
    c.restore();
    // Rainbow diamond sparkles.
    for(let i=0;i<16;i++){const sx=((i*67)%100)/100*w, sy=((i*41)%100)/100*h, tw=Math.abs(Math.sin(t*.002+i*1.93));
      if(tw<.25)continue; const sz=(3+(i%4)*1.6)*tw;
      c.save(); c.translate(sx,sy); c.fillStyle='hsl('+((t*.05+i*24)%360)+',95%,72%)'; c.globalAlpha=fade*tw*.35;
      const sz2=sz*1.9;
      c.beginPath(); c.moveTo(0,-sz2*2); c.quadraticCurveTo(sz2*.5,-sz2*.5,sz2*2,0); c.quadraticCurveTo(sz2*.5,sz2*.5,0,sz2*2); c.quadraticCurveTo(-sz2*.5,sz2*.5,-sz2*2,0); c.quadraticCurveTo(-sz2*.5,-sz2*.5,0,-sz2*2); c.fill();
      c.globalAlpha=fade*tw;
      c.beginPath(); c.moveTo(0,-sz*2); c.quadraticCurveTo(sz*.5,-sz*.5,sz*2,0); c.quadraticCurveTo(sz*.5,sz*.5,0,sz*2); c.quadraticCurveTo(-sz*.5,sz*.5,-sz*2,0); c.quadraticCurveTo(-sz*.5,-sz*.5,0,-sz*2); c.fill(); c.restore();}
    // LIMITED emblem: slams in mid-show, holds, then dissolves.
    const inQ=Math.max(0,Math.min(1,(t-1050)/320)), outQ=t>2650?Math.max(0,1-(t-2650)/650):1;
    if(inQ>0&&outQ>0){
      const ease=1-Math.pow(1-inQ,3), overshoot=1+Math.sin(Math.min(1,inQ)*Math.PI)*0.06;
      const scale=(.6+.4*ease)*overshoot, alpha=fade*inQ*outQ;
      const ey=h*.13;
      c.save(); c.translate(cx,ey); c.scale(scale,scale); c.globalAlpha=alpha; c.textAlign='center'; c.textBaseline='middle';
      c.font='700 '+Math.round(minWH*.036)+'px sans-serif'; c.fillStyle='rgba(255,240,200,.92)';
      c.shadowColor='rgba(255,190,60,.9)'; c.shadowBlur=8;
      c.fillText('期 間 限 定',0,-minWH*.04);
      const fs=minWH*.07;
      const grad=c.createLinearGradient(0,-fs*.6,0,fs*.6);
      grad.addColorStop(0,'#fff7cf'); grad.addColorStop(.45,'#ffd94d'); grad.addColorStop(.55,'#ffb52e'); grad.addColorStop(1,'#fff0a6');
      c.font='900 '+Math.round(fs)+'px sans-serif'; c.fillStyle=grad;
      c.shadowColor='rgba(255,170,30,.95)'; c.shadowBlur=14;
      c.fillText('L I M I T E D',0,fs*.18);
      c.shadowBlur=0; c.strokeStyle='rgba(120,60,0,.55)'; c.lineWidth=1.4;
      c.strokeText('L I M I T E D',0,fs*.18);
      // Ribbon lines flanking the emblem.
      c.strokeStyle='rgba(255,215,90,.8)'; c.lineWidth=2;
      const rw=minWH*.34;
      c.beginPath(); c.moveTo(-rw,fs*.62); c.lineTo(rw,fs*.62); c.stroke();
      c.restore();
      // Spark burst at the slam moment.
      if(t>1050&&t<1500){const bq=1-(t-1050)/450;
        for(let i=0;i<12;i++){const a=i/12*Math.PI*2+t*.001, d=(1-bq)*minWH*.22;
          c.fillStyle=p[i%3]; c.globalAlpha=fade*bq; c.beginPath(); c.arc(cx+Math.cos(a)*d,h*.13+Math.sin(a)*d*.6,2.4,0,Math.PI*2); c.fill();}
        c.globalAlpha=1;}
    }
  }
  function draw(s,t) {
    const {ctx:c,w,h,id,random:r}=s, p=palette(id), cx=w*.5, cy=h*.53;
    c.clearRect(0,0,w,h);
    const fade=Math.min(1,t/250)*Math.min(1,(DURATION-t)/650);
    if(id==='ron_issen'){drawIssenBackdrop(s,t,fade,c,w,h);drawHandRevealMask(s,t,c,w,h);}
    c.save(); c.globalCompositeOperation='lighter';
    if (id==='ron_issen') {
      drawRonMultiSlash(s,t,fade,c,w,h);
      drawIssenAftermath(s,t,fade,c,w,h);
    } else if (id==='ron_meteor') {
      for(let i=0;i<4;i++){const start=500+i*430, q=Math.max(0,Math.min(1,(t-start)/620)); if(q<=0||q>=1)continue;
        const x=w*(.18+i*.21)+(i%2?1:-1)*q*w*.25, y=-40+q*(h*.62);
        c.save(); c.translate(x,y); c.rotate(.72);
        const g=c.createLinearGradient(0,-130,0,20); g.addColorStop(0,'rgba(255,110,40,0)');g.addColorStop(1,p[i%3]);
        c.fillStyle=g;c.beginPath();c.ellipse(0,-48,13,90,0,0,Math.PI*2);c.fill();
        c.fillStyle='#fff2cf';c.shadowColor=p[0];c.shadowBlur=24;c.beginPath();c.arc(0,0,13,0,Math.PI*2);c.fill();c.restore();
        if(q>.82){const a=(q-.82)/.18; c.beginPath();c.arc(x,y,18+a*90,0,Math.PI*2);c.strokeStyle=p[1];c.globalAlpha=fade*(1-a);c.lineWidth=5;c.stroke();}
      }
    } else if (id==='ron_sakura') {
      for(let i=0;i<34;i++){const seed=i*17.31, delay=(i%9)*180, age=Math.max(0,t-delay), x=((i*73)%100)/100*w+Math.sin(age*.001+seed)*28, y=((i*47)%100)/100*h+age*.035;
        if(y>h+30)continue; c.save();c.translate(x,y);c.rotate(age*.002+(i%2));c.globalAlpha=fade*(.45+.45*Math.sin(age*.004));c.fillStyle=p[i%3];c.beginPath();c.ellipse(0,0,5+(i%3),11,0,0,Math.PI*2);c.fill();c.restore();}
      const pulse=.5+.5*Math.sin(t*.003); glow(c,cx,cy,Math.min(w,h)*(.18+pulse*.1),'rgb(255,180,215)',.18*fade);
    } else if (id==='ron_wave') {
      for(let i=0;i<5;i++){const age=t-i*310;if(age<0)continue;const q=(age%1900)/1900; c.beginPath();c.ellipse(cx,cy,20+q*w*.58,12+q*h*.42,0,0,Math.PI*2);c.strokeStyle=p[i%3];c.globalAlpha=fade*(1-q)*.8;c.lineWidth=7*(1-q)+1;c.shadowColor=p[0];c.shadowBlur=20;c.stroke();}
      for(let i=0;i<26;i++){const a=i/26*Math.PI*2, d=(t*.16+i*31)%Math.min(w,h)*.48;c.fillStyle=p[i%3];c.globalAlpha=fade*.65;c.beginPath();c.arc(cx+Math.cos(a)*d,cy+Math.sin(a)*d,2+(i%3),0,Math.PI*2);c.fill();}
    } else if (id==='ron_eclipse') {
      const q=Math.min(1,t/900), radius=Math.min(w,h)*(.09+q*.12);
      c.globalAlpha=fade*.85;c.fillStyle='#080b20';c.beginPath();c.arc(cx,cy,radius,0,Math.PI*2);c.fill();
      c.strokeStyle=p[1];c.lineWidth=8;c.shadowColor=p[2];c.shadowBlur=28;c.beginPath();c.arc(cx,cy,radius+10+Math.sin(t*.002)*3,0,Math.PI*2);c.stroke();
      c.strokeStyle=p[0];c.lineWidth=2;c.globalAlpha=fade*.6;c.beginPath();c.arc(cx,cy,radius+30,0,Math.PI*2);c.stroke();
      for(let i=0;i<48;i++){const a=i/48*Math.PI*2, rr=radius+35+(i%4)*12;c.fillStyle=p[i%3];c.globalAlpha=fade*.8;c.fillRect(cx+Math.cos(a)*rr,cy+Math.sin(a)*rr,2,2);}

    } else if (id==='ron_aurora') {
      const minWH=Math.min(w,h), low=s.lowPower;
      // Starfield: more stars, a few with cross sparkles.
      const starN=low?56:84;
      for(let i=0;i<starN;i++){const sx=((i*89)%100)/100*w, sy=((i*57)%64)/100*h, tw=.3+.7*Math.abs(Math.sin(t*.0012+i*1.7));
        c.fillStyle=i%5?'#eafff7':'#cfe4ff'; c.globalAlpha=fade*tw*.9; c.beginPath(); c.arc(sx,sy,i%7===0?1.9:1.1,0,Math.PI*2); c.fill();
        if(i%29===0){c.strokeStyle='rgba(234,255,247,.7)'; c.lineWidth=1; c.beginPath(); c.moveTo(sx-6,sy); c.lineTo(sx+6,sy); c.moveTo(sx,sy-6); c.lineTo(sx,sy+6); c.stroke();}}
      // Climax swell: curtains brighten as the corona builds.
      const coronaQ=Math.max(0,Math.min(1,(t-2250)/650))*(t>3450?Math.max(0,1-(t-3450)/800):1);
      const swell=1+coronaQ*.55;
      // Aurora curtains: five finer bands with triple harmonics.
      const bands=[
        {base:.03,amp:15,hgt:.36,col:'94,255,195',sp:.0009,ph:0},
        {base:.10,amp:23,hgt:.44,col:'74,216,255',sp:.0007,ph:2.1},
        {base:.17,amp:13,hgt:.32,col:'195,155,255',sp:.0011,ph:4.2},
        {base:.24,amp:27,hgt:.38,col:'94,255,195',sp:.0006,ph:1.2},
        {base:.31,amp:18,hgt:.30,col:'255,140,220',sp:.0008,ph:5.3}
      ];
      for(let bi=0;bi<bands.length;bi++){const B=bands[bi], shimmer=(.7+.3*Math.sin(t*.0016+bi*1.9))*swell;
        const topY=x=>h*B.base+Math.sin(x*.006+t*B.sp+B.ph)*B.amp+Math.sin(x*.017-t*B.sp*1.7)*B.amp*.35+Math.sin(x*.041+t*B.sp*2.3)*B.amp*.14;
        c.beginPath();
        for(let x=0;x<=w;x+=22){const y=topY(x); if(x===0)c.moveTo(x,y); else c.lineTo(x,y);}
        for(let x=w;x>=0;x-=22){const y=topY(x)+h*B.hgt; c.lineTo(x,y);}
        c.closePath();
        const g=c.createLinearGradient(0,h*B.base,0,h*(B.base+B.hgt));
        g.addColorStop(0,'rgba('+B.col+','+Math.min(1,.5*shimmer)+')'); g.addColorStop(.5,'rgba('+B.col+','+(.22*shimmer)+')'); g.addColorStop(1,'rgba('+B.col+',0)');
        c.fillStyle=g; c.globalAlpha=fade; c.fill();
        // Ray striations: thin vertical light pillars inside the band.
        c.fillStyle='rgba(235,255,248,'+(.10*shimmer)+')';
        for(let x=(bi*7)%26;x<w;x+=26){const a=.4+.6*Math.abs(Math.sin(x*.021+t*.0013+bi*2.4)); if(a<.55)continue;
          const y0=topY(x); c.globalAlpha=fade*a*.65; c.fillRect(x,y0,3.4,h*B.hgt*(.55+.35*Math.sin(x*.05+bi)));}
        c.globalAlpha=fade;}
      // Sweeping light columns from the horizon.
      for(let i=0;i<3;i++){const bx=cx+Math.sin(t*.00021+i*2.1)*w*.3, bw2=minWH*(.16+.05*Math.sin(t*.0009+i));
        const g3=c.createLinearGradient(bx-bw2,0,bx+bw2,0);
        g3.addColorStop(0,'rgba(140,255,215,0)'); g3.addColorStop(.5,'rgba(140,255,215,.10)'); g3.addColorStop(1,'rgba(140,255,215,0)');
        c.fillStyle=g3; c.globalAlpha=fade*(0.7+0.3*Math.sin(t*.0011+i*1.3)); c.fillRect(bx-bw2,0,bw2*2,h*.72);}
      // Corona burst at the climax.
      if(coronaQ>0){const cxTop=cx, cyTop=h*.1;
        for(let i=0;i<26;i++){const a=i/26*Math.PI*2, L=minWH*(.16+.3*coronaQ)*(.7+.3*Math.sin(i*3.7));
          c.strokeStyle=i%2?'rgba(160,255,220,.8)':'rgba(190,170,255,.8)'; c.lineWidth=2; c.globalAlpha=fade*coronaQ*(1-Math.abs(a-Math.PI)/Math.PI*.4);
          c.beginPath(); c.moveTo(cxTop+Math.cos(a)*minWH*.03,cyTop+Math.sin(a)*minWH*.03); c.lineTo(cxTop+Math.cos(a)*L,cyTop+Math.sin(a)*L*.7); c.stroke();}
        glow(c,cxTop,cyTop,minWH*.3,'rgb(190,255,225)',.3*coronaQ*fade);}
      // Horizon glow + its shimmering reflection below.
      const pulse=.5+.5*Math.sin(t*.0022);
      glow(c,cx,h*.64,minWH*(.36+pulse*.1),'rgb(94,255,195)',.17*fade*swell);
      glow(c,cx,h*.64,minWH*.17,'rgb(234,255,247)',.24*fade);
      const rg=c.createLinearGradient(0,h*.78,0,h*.99);
      rg.addColorStop(0,'rgba(94,255,195,'+(.10*fade)+')'); rg.addColorStop(.5,'rgba(74,216,255,'+(.06*fade)+')'); rg.addColorStop(1,'rgba(94,255,195,0)');
      c.fillStyle=rg; c.globalAlpha=1; c.fillRect(0,h*.78,w,h*.21);
      for(let i=0;i<7;i++){const a=-Math.PI*.78+i*.11+Math.sin(t*.0006)*0.03, len=minWH*(.42+.08*Math.sin(t*.0013+i));
        c.save(); c.translate(cx,h*.64); c.rotate(a); const g2=c.createLinearGradient(0,0,len,0);
        g2.addColorStop(0,'rgba(234,255,247,.22)'); g2.addColorStop(1,'rgba(234,255,247,0)');
        c.fillStyle=g2; c.globalAlpha=fade; c.fillRect(0,-2.5,len,5); c.restore();}
      // Rising ion sparkles.
      const ionN=low?22:36;
      for(let i=0;i<ionN;i++){const rise=((i*53)%100)/100, yy=h*.85-((t*.02*(0.6+(i%5)*.13)+i*47)%(h*.8)), xx=((i*71)%100)/100*w+Math.sin(t*.001+i*2.2)*14;
        c.fillStyle=['#a8ffd9','#a8dcff','#e3c8ff'][i%3]; c.globalAlpha=fade*(.25+.55*Math.abs(Math.sin(t*.002+i)))*(0.4+rise*.6);
        c.beginPath(); c.arc(xx,yy,1.4+(i%3)*.7,0,Math.PI*2); c.fill();}
    } else if (id==='tsumo_moon') {
      const radius=Math.min(w,h)*.19, phase=t*.0007;
      c.save();c.translate(cx,cy);c.rotate(-.35+Math.sin(phase)*.08);
      c.fillStyle=p[1];c.shadowColor=p[0];c.shadowBlur=34;c.beginPath();c.arc(0,0,radius,0,Math.PI*2);c.fill();
      c.globalCompositeOperation='destination-out';c.beginPath();c.arc(radius*.42,-radius*.16,radius*.86,0,Math.PI*2);c.fill();c.restore();
      c.globalCompositeOperation='lighter';c.strokeStyle=p[2];c.lineWidth=2;c.globalAlpha=fade*.8;c.beginPath();c.arc(cx,cy,radius+22,0,Math.PI*2);c.stroke();
    } else if (id==='tsumo_nexus') {
      for(let ring=0;ring<4;ring++){const rr=Math.min(w,h)*(.09+ring*.085),rot=t*.00025*(ring%2?1:-1);c.save();c.translate(cx,cy);c.rotate(rot);c.strokeStyle=p[ring%3];c.lineWidth=2+ring;c.globalAlpha=fade*(.8-ring*.12);c.shadowColor=p[0];c.shadowBlur=18;c.beginPath();c.arc(0,0,rr,ring%2?Math.PI*.15:0,ring%2?Math.PI*1.8:Math.PI*2);c.stroke();for(let j=0;j<8;j++){const a=j*Math.PI/4;c.fillStyle=p[(j+ring)%3];c.fillRect(Math.cos(a)*rr-3,Math.sin(a)*rr-3,6,6);}c.restore();}
      glow(c,cx,cy,Math.min(w,h)*.2,'rgb(65,230,208)',.2*fade);
    } else if (id==='tsumo_rainbow') {
      for(let k=0;k<6;k++){c.beginPath();c.arc(cx,cy,Math.min(w,h)*(.12+k*.045),Math.PI*1.08,Math.PI*1.92);c.strokeStyle=p[k%3];c.globalAlpha=fade*.8;c.lineWidth=10;c.shadowColor=p[k%3];c.shadowBlur=18;c.stroke();}
      for(let i=0;i<18;i++){const a=i/18*Math.PI*2+t*.0004,rr=Math.min(w,h)*(.2+(i%4)*.045);c.fillStyle=p[i%3];c.globalAlpha=fade;c.beginPath();c.arc(cx+Math.cos(a)*rr,cy+Math.sin(a)*rr,3,0,Math.PI*2);c.fill();}
    } else if (id==='tsumo_flame') {
      for(let i=0;i<13;i++){const x=cx+(i-6)*Math.min(w,h)*.035, sway=Math.sin(t*.004+i)*14, height=Math.min(w,h)*(.16+(i%4)*.035);c.beginPath();c.moveTo(x-10,cy+height*.48);c.quadraticCurveTo(x-28+sway,cy-height*.15,x+sway,cy-height);c.quadraticCurveTo(x+28+sway,cy-height*.12,x+10,cy+height*.48);c.closePath();c.fillStyle=p[i%3];c.globalAlpha=fade*(.35+(i%3)*.12);c.shadowColor=p[0];c.shadowBlur=20;c.fill();}
    } else if (id==='tsumo_star') {
      for(let i=0;i<12;i++){const a=i*Math.PI/6+t*.00018, inner=Math.min(w,h)*.08,outer=Math.min(w,h)*(.25+(i%3)*.035);c.beginPath();c.moveTo(cx+Math.cos(a)*inner,cy+Math.sin(a)*inner);c.lineTo(cx+Math.cos(a)*outer,cy+Math.sin(a)*outer);c.strokeStyle=p[i%3];c.globalAlpha=fade*.85;c.lineWidth=2+(i%3);c.shadowColor=p[1];c.shadowBlur=16;c.stroke();}
      for(let i=0;i<24;i++){const a=i*2.4+t*.0005,rr=Math.min(w,h)*(.12+(i%5)*.055);c.fillStyle=p[i%3];c.globalAlpha=fade;c.beginPath();c.arc(cx+Math.cos(a)*rr,cy+Math.sin(a)*rr,2+(i%3),0,Math.PI*2);c.fill();}
    } else if (id==='tsumo_snow') {
      for(let i=0;i<28;i++){const x=(i*97%100)/100*w+Math.sin(t*.0008+i)*18,y=((i*61+t*.025)% (h+40))-20,r=3+(i%4);c.save();c.translate(x,y);c.rotate(t*.0004+i);c.strokeStyle=p[i%3];c.globalAlpha=fade*.8;c.lineWidth=1.6;c.beginPath();for(let arm=0;arm<6;arm++){const a=arm*Math.PI/3;c.moveTo(0,0);c.lineTo(Math.cos(a)*r*2.5,Math.sin(a)*r*2.5);}c.stroke();c.restore();}
      glow(c,cx,cy,Math.min(w,h)*.28,'rgb(170,232,255)',.12*fade);
    } else if (id==='tsumo_gold') {
      for(let i=0;i<9;i++){const a=t*.0008+i*Math.PI*2/9,rr=Math.min(w,h)*(.07+i*.028),x=cx+Math.cos(a)*rr,y=cy+Math.sin(a)*rr*.7;c.save();c.translate(x,y);c.rotate(a+t*.0005);c.fillStyle=p[1];c.strokeStyle=p[0];c.lineWidth=3;c.shadowColor=p[1];c.shadowBlur=18;c.beginPath();c.ellipse(0,0,12,17,0,0,Math.PI*2);c.fill();c.stroke();c.restore();}
      glow(c,cx,cy,Math.min(w,h)*.2,'rgb(255,212,92)',.16*fade);
    } else if (id==='tsumo_forest') {
      for(let i=0;i<30;i++){const a=i*2.399+t*.00025,rr=Math.min(w,h)*(.1+(i%7)*.045),x=cx+Math.cos(a)*rr,y=cy+Math.sin(a)*rr*.72;c.save();c.translate(x,y);c.rotate(a+t*.0005);c.fillStyle=p[i%3];c.globalAlpha=fade*.75;c.beginPath();c.ellipse(0,0,5+(i%3),14,0,0,Math.PI*2);c.fill();c.restore();}
      for(let i=0;i<5;i++){const rr=Math.min(w,h)*(.12+i*.07);c.strokeStyle=p[i%3];c.globalAlpha=fade*.35;c.lineWidth=2;c.beginPath();c.arc(cx,cy,rr,t*.0002+i, t*.0002+i+Math.PI*.9);c.stroke();}} else if (id==='tsumo_galaxy') {
      const minWH=Math.min(w,h), low=s.lowPower;
      // Background starfield.
      for(let i=0;i<90;i++){const sx=((i*83)%100)/100*w, sy=((i*41)%100)/100*h, tw=.25+.75*Math.abs(Math.sin(t*.0009+i*2.9));
        c.fillStyle=i%6?'#dfe9ff':'#ffe9f6'; c.globalAlpha=fade*tw*.7; c.beginPath(); c.arc(sx,sy,i%9===0?1.6:1,0,Math.PI*2); c.fill();}
      // Nebula clouds drifting slowly around the core.
      const nebPulse=.5+.5*Math.sin(t*.0011), orb=t*.00006;
      const nebs=[
        [-.22,-.14,.44,'122,92,255',.13], [.25,.11,.4,'255,107,213',.11], [.06,-.25,.32,'94,180,255',.09],
        [-.27,.16,.3,'64,224,208',.07], [.28,-.2,.28,'255,183,92',.06], [0,.26,.34,'150,110,255',.08]
      ];
      for(let i=0;i<nebs.length;i++){const N=nebs[i], nx=cx+Math.cos(orb+i*1.7)*minWH*.03+minWH*N[0], ny=cy+Math.sin(orb*1.3+i)*minWH*.03+minWH*N[1];
        glow(c,nx,ny,minWH*N[2],'rgb('+N[3]+')',(N[4]+.03*Math.sin(t*.0013+i*2.1))*fade);}
      // Spiral arms: four arms, differential rotation, colour by radius.
      const maxR=minWH*.47, rot=t*.00038, starN=low?180:320;
      for(let i=0;i<starN;i++){const f=(i+0.5)/starN, arm=(i%4)*(Math.PI/2), ang=arm+f*4.9+rot*(1.3-f*.6)+((i*37)%11)*.012, rr=Math.pow(f,.76)*maxR;
        const x=cx+Math.cos(ang)*rr, y=cy+Math.sin(ang)*rr*.82, tw=.4+.6*Math.abs(Math.sin(t*.0016+i*2.3));
        c.fillStyle=f<.22?'#fff3d6':(f<.6?p[i%3]:'#9db8ff'); c.globalAlpha=fade*tw*(1-f*.4);
        c.beginPath(); c.arc(x,y,2.5*(1-f)+.7,0,Math.PI*2); c.fill();
        if(i%37===0) glow(c,x,y,9+6*(1-f),'rgb(255,240,210)',.12*fade);}
      // Gas wisps riding the arms.
      const wispN=low?14:26;
      for(let i=0;i<wispN;i++){const f=.18+((i*29)%70)/100, arm=(i%4)*(Math.PI/2), ang=arm+f*4.9+rot*(1.3-f*.6)+.24, rr=Math.pow(f,.76)*maxR;
        glow(c,cx+Math.cos(ang)*rr,cy+Math.sin(ang)*rr*.82,minWH*(.05+f*.05),i%2?'rgb(255,140,220)':'rgb(120,180,255)',.07*fade);}
      // Photon ring + pulsing core + rotating diffraction spikes.
      const corePulse=.5+.5*Math.sin(t*.003), coreR=minWH*(.028+corePulse*.008);
      glow(c,cx,cy,minWH*(.22+corePulse*.05),'rgb(196,168,255)',.32*fade);
      c.save(); c.translate(cx,cy);
      c.strokeStyle='rgba(255,246,220,.95)'; c.lineWidth=2.4; c.shadowColor='#ffd9a0'; c.shadowBlur=18;
      c.beginPath(); c.arc(0,0,coreR*1.9,0,Math.PI*2); c.stroke();
      c.strokeStyle='rgba(170,200,255,.5)'; c.lineWidth=1.2; c.beginPath(); c.arc(0,0,coreR*2.7,0,Math.PI*2); c.stroke(); c.shadowBlur=0;
      c.fillStyle='#ffffff'; c.globalAlpha=fade; c.shadowColor=p[0]; c.shadowBlur=32;
      c.beginPath(); c.arc(0,0,coreR,0,Math.PI*2); c.fill(); c.shadowBlur=0;
      const spikeL=minWH*(.3+.05*Math.sin(t*.0017));
      c.rotate(t*.00012);
      c.strokeStyle='rgba(255,255,255,.8)'; c.lineWidth=2;
      c.beginPath(); c.moveTo(-spikeL,0); c.lineTo(spikeL,0); c.moveTo(0,-spikeL*.6); c.lineTo(0,spikeL*.6); c.stroke();
      c.rotate(.78); c.strokeStyle='rgba(210,225,255,.5)';
      c.beginPath(); c.moveTo(-spikeL*.55,0); c.lineTo(spikeL*.55,0); c.stroke();
      c.restore();
      // Orbiting comets with gradient tails.
      for(let i=0;i<3;i++){const oa=t*.00024*(i%2?1:-1)+i*2.2, orr=minWH*(.3+i*.07), x=cx+Math.cos(oa)*orr, y=cy+Math.sin(oa)*orr*.82;
        const va=oa+(i%2?Math.PI/2:-Math.PI/2);
        c.save(); c.translate(x,y); c.rotate(Math.atan2(Math.sin(va)*.82,Math.cos(va)));
        const g=c.createLinearGradient(0,0,-64,0); g.addColorStop(0,'rgba(220,245,255,.85)'); g.addColorStop(1,'rgba(220,245,255,0)');
        c.fillStyle=g; c.beginPath(); c.ellipse(-32,0,32,3.6,0,0,Math.PI*2); c.fill();
        c.fillStyle='#ffffff'; c.shadowColor=p[2]; c.shadowBlur=14; c.beginPath(); c.arc(0,0,3.2,0,Math.PI*2); c.fill(); c.restore();}
      // Supernova climax: double shockwave + spark burst.
      const snQ=Math.max(0,Math.min(1,(t-2350)/500))*(t>3400?Math.max(0,1-(t-3400)/900):1);
      if(snQ>0){for(let ring=0;ring<2;ring++){const rq=Math.max(0,snQ-ring*.18); if(rq<=0)continue;
          c.strokeStyle=ring?'rgba(170,200,255,.7)':'rgba(255,240,200,.9)'; c.lineWidth=3.5-ring; c.globalAlpha=fade*rq;
          c.beginPath(); c.ellipse(cx,cy,rq*maxR*1.15,rq*maxR*.94,0,0,Math.PI*2); c.stroke();}
        for(let i=0;i<40;i++){const a=i/40*Math.PI*2+((i*13)%7)*.05, d=snQ*maxR*(0.35+((i*29)%50)/100);
          c.fillStyle=p[i%3]; c.globalAlpha=fade*(1-snQ*.5); c.beginPath(); c.arc(cx+Math.cos(a)*d,cy+Math.sin(a)*d*.82,1.6+(i%3),0,Math.PI*2); c.fill();}
        glow(c,cx,cy,minWH*.4,'rgb(255,244,214)',.28*snQ*fade);}
      // Shooting stars.
      for(let i=0;i<3;i++){const start=600+i*1350, q=Math.max(0,Math.min(1,(t-start)/650)); if(q<=0||q>=1)continue;
        const x=w*(.12+i*.3)+q*w*.34, y=h*.08+q*h*.3;
        c.save(); c.translate(x,y); c.rotate(.62);
        const g=c.createLinearGradient(0,-110,0,14); g.addColorStop(0,'rgba(168,236,255,0)'); g.addColorStop(1,'#eaf7ff');
        c.fillStyle=g; c.beginPath(); c.ellipse(0,-42,5,58,0,0,Math.PI*2); c.fill();
        c.fillStyle='#ffffff'; c.shadowColor=p[2]; c.shadowBlur=16; c.beginPath(); c.arc(0,0,4.4,0,Math.PI*2); c.fill(); c.restore();}
    }
    if (id==='ron_aurora' || id==='tsumo_galaxy') drawLimitedOverlay(s,t,fade,c,w,h,p);
    // Shared restrained particles, capped for mobile GPUs.
    const count=id==='ron_issen'?0:(s.lowPower?24:54);
    for(let i=0;i<count;i++){const a=i*2.399+t*.00015, dist=(i*37+t*.035)%(Math.min(w,h)*.48), x=cx+Math.cos(a)*dist, y=cy+Math.sin(a)*dist*.72;
      c.globalAlpha=fade*(.18+.42*(1-dist/(Math.min(w,h)*.48)));c.fillStyle=p[i%3];c.beginPath();c.arc(x,y,1.2+(i%3),0,Math.PI*2);c.fill();}
    c.restore();
  }
  function stop() {
    if(!active)return; const s=active;active=null;
    if(s.raf)cancelAnimationFrame(s.raf);
    if(s.timer)clearTimeout(s.timer);
    if(s.shakeTimer)clearTimeout(s.shakeTimer);
    if(document.body)document.body.classList.remove('nexusSlashHit');
    if(s.handEl)s.handEl.classList.remove('nexusHandObscured','nexusHandRevealed','nexusHandHit','nexusHandShatter');
    removeEventListener('resize',s.resize);
    document.removeEventListener('visibilitychange',s.visibility);
    const overlay=s.overlay||document.getElementById('winOverlay');
    if(overlay)overlay.classList.remove('hasNexusCanvasVFX','nexusSlashImpact','nexusSlashFinalHit','nexusTileBreak');
    s.canvas.width=0;s.canvas.height=0;
    if(s.canvas.parentNode)s.canvas.remove();
  }
  function triggerImpactShake(s,finalHit){
    if(s.reduced)return;
    const body=document.body,overlay=document.getElementById('winOverlay');
    if(s.shakeTimer)clearTimeout(s.shakeTimer);
    if(body){body.classList.remove('nexusSlashHit');void body.offsetWidth;body.classList.add('nexusSlashHit');}
    if(overlay){overlay.classList.remove('nexusSlashImpact');void overlay.offsetWidth;overlay.classList.add('nexusSlashImpact');}
    if(finalHit&&overlay){overlay.classList.remove('nexusSlashFinalHit');void overlay.offsetWidth;overlay.classList.add('nexusSlashFinalHit');}
    s.shakeTimer=setTimeout(()=>{
      if(body)body.classList.remove('nexusSlashHit');
      if(overlay)overlay.classList.remove('nexusSlashImpact','nexusSlashFinalHit');
      s.shakeTimer=0;
    },finalHit?360:118);
  }
  function frame(now){
    if(!active)return;
    const s=active;
    if(document.hidden){s.hiddenAt=s.hiddenAt||performance.now();s.raf=0;return;}
    const elapsed=now-s.startedAt;
    if(s.id==='ron_issen')refreshHandTarget(s);
    const cuts=s.id==='ron_issen'&&s.handTarget ? getRonSlashPaths(s.handTarget,s.w,s.h) : [];
    const hitTimes=cuts.map(cut=>cut.hit);
    while(s.id==='ron_issen'&&s.nextImpact<hitTimes.length&&elapsed>=hitTimes[s.nextImpact]){
      const last=s.nextImpact===hitTimes.length-1, cut=cuts[s.nextImpact];
      triggerImpactShake(s,last);
      if(cut)spawnSparks(s,cut.impact[0],cut.impact[1],last?44:14+Math.round(cut.power*10),cut.power);
      s.nextImpact++;
    }
    if(s.id==='ron_issen'&&!s.burstDone&&elapsed>=1440){
      s.burstDone=true;
      const [bx,by]=issenCenter(s);
      spawnSparks(s,bx,by,s.lowPower?40:85,1.5);
    }
    draw(s,elapsed);s.frames++;
    if(now-s.fpsAt>=1200){const fps=s.frames*1000/(now-s.fpsAt);s.lowPower=fps<48;s.frames=0;s.fpsAt=now;}
    if(elapsed>=DURATION){stop();return;}
    s.raf=requestAnimationFrame(frame);
  }
  function play(id,options){
    if(!IDS.includes(id))return false;
    stop();
    const overlay=document.getElementById('winOverlay');
    if(!overlay||overlay.classList.contains('woHidden'))return false;
    const made=setupCanvas(overlay);if(!made)return false;
    const reduced=!!(window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const now=performance.now();
    const handEl=id==='ron_issen'?overlay.querySelector('.woHand'):null;
    const s={...made,id,overlay,handEl,handTarget:null,random:rng(hash(options&&options.eventId)),startedAt:now,raf:0,lowPower:false,sparks:[],burstDone:false,lastT:0,frames:0,fpsAt:now,reduced,nextImpact:0,shakeTimer:0};
    resize(s);refreshHandTarget(s);
    const staticFrame=id==='ron_issen'?2200:1400;
    s.resize=()=>{resize(s);refreshHandTarget(s);if(reduced)draw(s,staticFrame);};
    s.visibility=()=>{
      if(document.hidden){if(s.raf)cancelAnimationFrame(s.raf);s.raf=0;s.hiddenAt=s.hiddenAt||performance.now();}
      else if(s.hiddenAt){s.startedAt+=performance.now()-s.hiddenAt;s.hiddenAt=0;if(!reduced&&!s.raf)s.raf=requestAnimationFrame(frame);}
    };
    addEventListener('resize',s.resize,{passive:true});
    document.addEventListener('visibilitychange',s.visibility);
    active=s;overlay.classList.add('hasNexusCanvasVFX');
    if(id==='ron_issen'&&handEl)overlay.classList.add('nexusTileBreak');
    if(reduced){draw(s,staticFrame);s.timer=setTimeout(stop,DURATION);}
    else s.raf=requestAnimationFrame(frame);
    return true;
  }
  function getState(){if(!active)return null;const now=performance.now();const hidden=active.hiddenAt?now-active.hiddenAt:0;return{effectId:active.id,elapsed:Math.max(0,now-active.startedAt-hidden)};}
  window.NexusRonVFX=Object.freeze({play,stop,skip:stop,getState});
})();

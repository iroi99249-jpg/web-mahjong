/* NEXUS MAHJONG — RON special effects (Canvas 2D, dependency-free) */
(function () {
  'use strict';
  const IDS = ['ron_dragon', 'ron_meteor', 'ron_sakura', 'ron_wave', 'ron_eclipse', 'tsumo_moon', 'tsumo_nexus', 'tsumo_rainbow', 'tsumo_flame', 'tsumo_star', 'tsumo_snow', 'tsumo_gold', 'tsumo_forest'];
  const DURATION = 4500, MAX_DPR = 1.5;
  let active = null;

  function rng(seed) {
    let s = seed >>> 0 || 1;
    return () => { s = (s + 0x6D2B79F5) >>> 0; let t=s; t=Math.imul(t^(t>>>15),t|1); t^=t+Math.imul(t^(t>>>7),t|61); return ((t^(t>>>14))>>>0)/4294967296; };
  }
  function hash(s) { let h=2166136261; for (const c of String(s || 'nexus-ron')) h=Math.imul(h^c.charCodeAt(0),16777619); return h>>>0 || 1; }
  function palette(id) {
    return ({
      ron_dragon:['#ff4d35','#ff9b38','#ffe28a'],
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
      tsumo_forest:['#4bb879','#a5df78','#e6ffd0']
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
    s.dpr=Math.min(MAX_DPR,Math.max(1,devicePixelRatio||1));
    s.canvas.width=Math.round(s.w*s.dpr); s.canvas.height=Math.round(s.h*s.dpr);
    s.canvas.style.width=s.w+'px'; s.canvas.style.height=s.h+'px';
    s.ctx.setTransform(s.dpr,0,0,s.dpr,0,0);
  }
  function glow(ctx,x,y,r,color,a) {
    const g=ctx.createRadialGradient(x,y,0,x,y,r);
    g.addColorStop(0,color.replace(')',','+a+')').replace('rgb','rgba'));
    g.addColorStop(1,'rgba(255,255,255,0)');
    ctx.fillStyle=g; ctx.beginPath(); ctx.arc(x,y,r,0,Math.PI*2); ctx.fill();
  }
  function measureHandTarget(overlay,el) {
    if(!overlay||!el)return null;
    const o=overlay.getBoundingClientRect();
    const tiles=Array.from(el.querySelectorAll('.tile'));
    const rects=tiles.map(tile=>tile.getBoundingClientRect()).filter(r=>r.width>0&&r.height>0);
    const r=rects.length?{
      left:Math.min(...rects.map(x=>x.left)),right:Math.max(...rects.map(x=>x.right)),
      top:Math.min(...rects.map(x=>x.top)),bottom:Math.max(...rects.map(x=>x.bottom))
    }:el.getBoundingClientRect();
    const left=r.left-o.left,right=r.right-o.left,top=r.top-o.top,bottom=r.bottom-o.top;
    return {left,right,top,bottom,x:(left+right)*.5,y:(top+bottom)*.5,w:right-left,h:bottom-top};
  }
  function refreshHandTarget(s) {
    if(s.handEl)s.handTarget=measureHandTarget(s.overlay,s.handEl);
  }
  function revealHand(s) {
    if(!s||s.handRevealDone)return;
    s.handRevealDone=true;
    if(s.handEl){
      s.handEl.classList.remove('nexusHandObscured');
      s.handEl.classList.add('nexusHandRevealed');
    }
  }

  function draw(s,t) {
    const {ctx:c,w,h,id,random:r}=s, p=palette(id), cx=w*.5, cy=h*.53;
    c.clearRect(0,0,w,h); c.save(); c.globalCompositeOperation='lighter';
    const fade=Math.min(1,t/250)*Math.min(1,(DURATION-t)/650);
    if (id==='ron_dragon') {
      // NEXUS SLASH: the cut and the fractures live on the winning tiles themselves.
      const clamp=(v,min=0,max=1)=>Math.max(min,Math.min(max,v));
      const easeOut=q=>1-Math.pow(1-q,3);
      const impactAt=430,cutStart=280,cutEnd=400,trailEnd=760;
      const target=s.handTarget||{left:w*.08,right:w*.92,top:h*.51-17,bottom:h*.51+17,x:w*.5,y:h*.51,w:w*.84,h:34};
      const {left,right,top,bottom,x:hitX,y:hitY}=target;
      const p0={x:left-7,y:bottom+4},p1={x:right+7,y:top-4};
      const dx=p1.x-p0.x,dy=p1.y-p0.y,len=Math.hypot(dx,dy)||1;
      const nx=-dy/len,ny=dx/len;
      const progress=easeOut(clamp((t-cutStart)/(cutEnd-cutStart)));
      const tail=clamp(1-(t-cutEnd)/(trailEnd-cutEnd));
      const bladeAlpha=fade*clamp((t-cutStart)/18)*tail;
      const point=q=>{const z=1-q;return{x:z*z*p0.x+2*z*q*hitX+q*q*p1.x,y:z*z*p0.y+2*z*q*hitY+q*q*p1.y};};
      const stroke=(width,color,alpha,blur)=>{
        if(alpha<=.001||progress<=0)return;
        const end=point(progress);
        const partialControl={x:p0.x+(hitX-p0.x)*progress,y:p0.y+(hitY-p0.y)*progress};
        c.save();c.globalCompositeOperation='lighter';c.globalAlpha=alpha;
        c.lineCap='round';c.lineJoin='round';c.lineWidth=width;
        c.strokeStyle=color;c.shadowColor='#fff0c8';c.shadowBlur=blur;
        c.beginPath();c.moveTo(p0.x,p0.y);c.quadraticCurveTo(partialControl.x,partialControl.y,end.x,end.y);c.stroke();c.restore();
      };

      // Very short anticipation; the hand stays visible underneath.
      const anticipation=clamp((t-90)/150)*(1-clamp((t-390)/130));
      if(anticipation>0){
        c.save();c.globalAlpha=fade*anticipation*.14;
        const glow=c.createRadialGradient(hitX,hitY,0,hitX,hitY,Math.max(target.w*.62,75));
        glow.addColorStop(0,'rgba(255,226,166,.22)');
        glow.addColorStop(1,'rgba(255,226,166,0)');
        c.fillStyle=glow;c.fillRect(left-70,top-75,target.w+140,target.h+150);c.restore();
      }

      // A sharp, compact blade travels only across the tile row.
      const blade=c.createLinearGradient(p0.x,p0.y,p1.x,p1.y);
      blade.addColorStop(0,'rgba(255,185,88,.05)');
      blade.addColorStop(.25,'rgba(255,206,123,.92)');
      blade.addColorStop(.5,'rgba(255,255,242,1)');
      blade.addColorStop(.78,'rgba(255,202,112,.9)');
      blade.addColorStop(1,'rgba(255,185,88,.05)');
      stroke(24,blade,bladeAlpha*.28,22);
      stroke(10,'#ffd17e',bladeAlpha*.72,13);
      stroke(4,'#fff7dc',bladeAlpha,7);
      stroke(1.5,'#ffffff',bladeAlpha,2);

      // Impact light stays around the hand, never whitening the entire screen.
      const hit=clamp(1-Math.abs(t-impactAt)/105);
      if(hit>0){
        c.save();c.globalCompositeOperation='screen';
        const radius=Math.max(target.w*.58,target.h*5,80);
        const flash=c.createRadialGradient(hitX,hitY,0,hitX,hitY,radius);
        flash.addColorStop(0,'rgba(255,255,238,.7)');
        flash.addColorStop(.22,'rgba(255,214,141,.32)');
        flash.addColorStop(1,'rgba(255,255,255,0)');
        c.globalAlpha=fade*hit*.75;c.fillStyle=flash;
        c.fillRect(left-radius,top-radius,target.w+radius*2,target.h+radius*2);c.restore();
      }

      // The seam and its branches are clipped to the real tile-row bounds.
      const fractureAge=t-impactAt-10;
      if(s.handEl&&fractureAge>-70&&fractureAge<620){
        const crackQ=clamp((fractureAge+70)/185);
        const crackFade=clamp(1-Math.max(0,fractureAge-210)/410)*fade;
        const pad=2,rx=left-pad,ry=top-pad,rw=target.w+pad*2,rh=target.h+pad*2;
        c.save();c.beginPath();c.rect(rx,ry,rw,rh);c.clip();
        // Main slash becomes a clean crack after the bright blade passes.
        const seamAlpha=crackFade*clamp((t-(impactAt-55))/95);
        c.globalCompositeOperation='screen';c.globalAlpha=seamAlpha;
        c.strokeStyle='#fff9e9';c.lineWidth=1.45;c.shadowColor='#ffe4ad';c.shadowBlur=5;
        c.beginPath();c.moveTo(p0.x,p0.y);c.quadraticCurveTo(hitX,hitY,p1.x,p1.y);c.stroke();

        // Six longer fractures branch from the slash to the top or bottom tile edges.
        for(let i=0;i<6;i++){
          const u=.13+i*.148,base=point(u),side=i%2?1:-1;
          const edgeY=side>0?ry+rh:ry;
          const reach=Math.abs(edgeY-base.y);
          const bend=(i%2?1:-1)*Math.min(5,target.h*.12);
          c.globalAlpha=crackFade*crackQ*(i===2||i===3?.82:.58);
          c.strokeStyle=i===2||i===3?'#fffdf4':'rgba(255,237,198,.94)';
          c.lineWidth=i===2||i===3?1.6:1;
          c.shadowBlur=4;
          c.beginPath();c.moveTo(base.x,base.y);
          c.lineTo(base.x+bend,base.y+(edgeY-base.y)*.52);
          c.lineTo(base.x+bend*1.5,edgeY);c.stroke();
          // One small side branch gives the fracture a glass-like fork.
          c.globalAlpha*=.72;c.lineWidth=.7;
          c.beginPath();c.moveTo(base.x+bend,base.y+(edgeY-base.y)*.52);
          c.lineTo(base.x+bend+side*7,base.y+(edgeY-base.y)*.68);c.stroke();
        }

        // Only four small shards leave the edges of the tile row.
        const shardQ=clamp((fractureAge-35)/300);
        if(shardQ>0){
          for(let i=0;i<4;i++){
            const u=.2+i*.2,base=point(u),side=i%2?1:-1;
            const size=3+(i%2)*1.5;
            const x=base.x+nx*side*shardQ*(6+i*2);
            const y=base.y+ny*side*shardQ*(6+i*2);
            c.save();c.translate(x,y);c.rotate(Math.atan2(dy,dx)+side*.9);
            c.globalAlpha=crackFade*(1-shardQ)*.48;
            c.fillStyle='rgba(235,242,245,.2)';c.strokeStyle='rgba(255,250,231,.76)';c.lineWidth=.75;
            c.beginPath();c.moveTo(-size,-size*.4);c.lineTo(size*1.2,-size*.1);
            c.lineTo(size*.1,size);c.closePath();c.fill();c.stroke();c.restore();
          }
        }
        c.restore();
      }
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
      for(let i=0;i<5;i++){const rr=Math.min(w,h)*(.12+i*.07);c.strokeStyle=p[i%3];c.globalAlpha=fade*.35;c.lineWidth=2;c.beginPath();c.arc(cx,cy,rr,t*.0002+i, t*.0002+i+Math.PI*.9);c.stroke();}
    }
    // Shared restrained particles, capped for mobile GPUs.
    const count=id==='ron_dragon'?0:(s.lowPower?24:54);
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
    if(s.handEl)s.handEl.classList.remove('nexusHandObscured','nexusHandRevealed');
    removeEventListener('resize',s.resize);
    document.removeEventListener('visibilitychange',s.visibility);
    const overlay=s.overlay||document.getElementById('winOverlay');
    if(overlay)overlay.classList.remove('hasNexusCanvasVFX','nexusSlashImpact','nexusTileBreak');
    s.canvas.width=0;s.canvas.height=0;
    if(s.canvas.parentNode)s.canvas.remove();
  }
  function triggerImpactShake(s){
    if(s.impactTriggered||s.reduced)return;
    s.impactTriggered=true;
    const body=document.body,overlay=document.getElementById('winOverlay');
    if(body){body.classList.remove('nexusSlashHit');void body.offsetWidth;body.classList.add('nexusSlashHit');}
    if(overlay){overlay.classList.remove('nexusSlashImpact');void overlay.offsetWidth;overlay.classList.add('nexusSlashImpact');}
    s.shakeTimer=setTimeout(()=>{
      if(body)body.classList.remove('nexusSlashHit');
      if(overlay)overlay.classList.remove('nexusSlashImpact');
      s.shakeTimer=0;
    },300);
  }
  function frame(now){
    if(!active)return;
    const s=active;
    if(document.hidden){s.hiddenAt=s.hiddenAt||performance.now();s.raf=0;return;}
    const elapsed=now-s.startedAt;
    if(s.id==='ron_dragon'&&elapsed>=430)triggerImpactShake(s);
    if(s.id==='ron_dragon'&&elapsed>=850)revealHand(s);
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
    const handEl=id==='ron_dragon'?overlay.querySelector('.woHand'):null;
    const s={...made,id,overlay,handEl,handTarget:null,handRevealDone:false,random:rng(hash(options&&options.eventId)),startedAt:now,raf:0,lowPower:false,frames:0,fpsAt:now,reduced,impactTriggered:false,shakeTimer:0};
    resize(s);refreshHandTarget(s);
    if(handEl)handEl.classList.add('nexusHandObscured');
    const staticFrame=id==='ron_dragon'?900:1400;
    s.resize=()=>{resize(s);refreshHandTarget(s);if(reduced)draw(s,staticFrame);};
    s.visibility=()=>{
      if(document.hidden){if(s.raf)cancelAnimationFrame(s.raf);s.raf=0;s.hiddenAt=s.hiddenAt||performance.now();}
      else if(s.hiddenAt){s.startedAt+=performance.now()-s.hiddenAt;s.hiddenAt=0;if(!reduced&&!s.raf)s.raf=requestAnimationFrame(frame);}
    };
    addEventListener('resize',s.resize,{passive:true});
    document.addEventListener('visibilitychange',s.visibility);
    active=s;overlay.classList.add('hasNexusCanvasVFX');
    if(id==='ron_dragon'&&handEl)overlay.classList.add('nexusTileBreak');
    if(reduced){revealHand(s);draw(s,staticFrame);s.timer=setTimeout(stop,DURATION);}
    else s.raf=requestAnimationFrame(frame);
    return true;
  }
  function getState(){if(!active)return null;const now=performance.now();const hidden=active.hiddenAt?now-active.hiddenAt:0;return{effectId:active.id,elapsed:Math.max(0,now-active.startedAt-hidden)};}
  window.NexusRonVFX=Object.freeze({play,stop,skip:stop,getState});
})();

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
  function draw(s,t) {
    const {ctx:c,w,h,id,random:r}=s, p=palette(id), cx=w*.5, cy=h*.53;
    c.clearRect(0,0,w,h); c.save(); c.globalCompositeOperation='lighter';
    const fade=Math.min(1,t/250)*Math.min(1,(DURATION-t)/650);
    if (id==='ron_dragon') {
      // Readable eastern dragon: curled body, horned head, whiskers, eye and dorsal spines.
      const unit=Math.min(w,h)*.72, bob=Math.sin(t*.0035)*.012;
      glow(c,cx,cy,unit*.40,'rgb(255,105,35)',.08*fade);
      c.save();c.translate(cx,cy);c.scale(unit,unit);
      c.lineCap='round';c.lineJoin='round';

      const bodyPath=()=>{
        c.beginPath();
        // One long S-curve instead of a closed coil: tail -> back -> neck.
        c.moveTo(-.43,.29);
        c.bezierCurveTo(-.27,.20,-.40,-.10,-.22,-.23);
        c.bezierCurveTo(-.10,-.33,.055,-.23,.015,-.105);
        c.bezierCurveTo(-.015,-.015,.105,-.055,.205,-.205);
      };
      // Tail-to-neck body, with a hot inner highlight and warm gold rim.
      bodyPath();c.strokeStyle='#8c241d';c.globalAlpha=fade*.72;c.lineWidth=.125;c.shadowColor=p[0];c.shadowBlur=12;c.stroke();
      bodyPath();c.strokeStyle='#f34b2e';c.globalAlpha=fade*.96;c.lineWidth=.082;c.shadowColor='#ff6a35';c.shadowBlur=7;c.stroke();
      bodyPath();c.strokeStyle='#ffc36a';c.globalAlpha=fade*.72;c.lineWidth=.018;c.shadowBlur=5;c.stroke();

      // Distinct triangular dorsal spines along the outer curve.
      const spines=[[-.36,.18],[-.34,.015],[-.29,-.14],[-.20,-.25],[-.095,-.285],[.005,-.22],[.11,-.12]];
      c.globalAlpha=fade*.95;c.fillStyle='#ffb34f';c.strokeStyle='#7d281e';c.lineWidth=.009;
      for(let i=0;i<spines.length;i++){
        const [x,y]=spines[i],sz=.035+(i%2)*.008;
        c.beginPath();c.moveTo(x-.022,y+.025);c.quadraticCurveTo(x-.01,y-sz*.45,x+.006,y-sz*1.55);c.quadraticCurveTo(x+.025,y-sz*.45,x+.035,y+.018);c.closePath();c.fill();c.stroke();
      }

      // Four small clawed legs break the silhouette into a recognizable dragon body.
      const legs=[
        [-.315,.105,-.385,.205,-.36,.255],
        [-.245,-.185,-.31,-.095,-.285,-.035],
        [-.085,-.245,-.12,-.135,-.075,-.075],
        [.055,-.155,.12,-.075,.17,-.065]
      ];
      c.lineCap='round';c.lineJoin='round';
      for(const [x,y,kx,ky,px,py] of legs){
        c.globalAlpha=fade*.92;c.strokeStyle='#9b2c22';c.lineWidth=.052;c.shadowBlur=0;
        c.beginPath();c.moveTo(x,y);c.quadraticCurveTo(kx,ky,px,py);c.stroke();
        c.strokeStyle='#f35a35';c.lineWidth=.032;c.beginPath();c.moveTo(x,y);c.quadraticCurveTo(kx,ky,px,py);c.stroke();
        c.strokeStyle='#ffd17a';c.lineWidth=.008;c.beginPath();c.moveTo(px,py);c.lineTo(px-.018,py+.025);c.moveTo(px,py);c.lineTo(px+.006,py+.03);c.stroke();
      }

      // Forked tail tip.
      c.globalAlpha=fade;c.fillStyle='#f45a32';c.strokeStyle='#ffc36a';c.lineWidth=.012;
      c.beginPath();c.moveTo(-.43,.29);c.quadraticCurveTo(-.49,.25,-.50,.17);c.quadraticCurveTo(-.455,.205,-.415,.245);c.quadraticCurveTo(-.47,.30,-.49,.37);c.quadraticCurveTo(-.435,.34,-.40,.30);c.closePath();c.fill();c.stroke();

      // Horned dragon head facing right.
      c.save();c.translate(.205,-.205+bob);
      const head=c.createLinearGradient(-.08,-.18,.17,.08);
      head.addColorStop(0,'#ffb24d');head.addColorStop(.48,'#f45132');head.addColorStop(1,'#a92325');
      c.globalAlpha=fade;c.fillStyle=head;c.strokeStyle='#ffd27a';c.lineWidth=.012;c.shadowColor='#ff6338';c.shadowBlur=7;
      c.beginPath();
      c.moveTo(-.085,-.035);
      c.quadraticCurveTo(-.105,-.115,-.025,-.155);
      c.quadraticCurveTo(.045,-.19,.105,-.145);
      c.lineTo(.155,-.105);
      c.lineTo(.215,-.075);
      c.quadraticCurveTo(.245,-.055,.205,-.025);
      c.lineTo(.135,-.012);
      c.quadraticCurveTo(.095,.055,.02,.045);
      c.quadraticCurveTo(-.065,.035,-.085,-.035);
      c.closePath();c.fill();c.stroke();

      // Lower jaw and pointed chin.
      c.beginPath();c.moveTo(.015,.005);c.quadraticCurveTo(.105,.085,.205,.012);c.quadraticCurveTo(.145,.105,.055,.075);c.quadraticCurveTo(.005,.055,.015,.005);c.fillStyle='#b82d29';c.fill();c.stroke();

      // Two swept antler-like horns.
      c.beginPath();c.moveTo(-.045,-.135);c.quadraticCurveTo(-.115,-.22,-.085,-.30);c.quadraticCurveTo(-.065,-.235,.005,-.17);c.moveTo(.035,-.16);c.quadraticCurveTo(.075,-.265,.155,-.285);c.quadraticCurveTo(.115,-.205,.105,-.135);
      c.strokeStyle='#ffd27a';c.lineWidth=.022;c.shadowBlur=10;c.stroke();

      // Bright eye with a narrow pupil.
      c.shadowColor='#fff1a8';c.shadowBlur=4;c.fillStyle='#fff3ad';c.beginPath();c.ellipse(.105,-.105,.027,.021,-.2,0,Math.PI*2);c.fill();
      c.fillStyle='#35131a';c.beginPath();c.ellipse(.112,-.105,.007,.019,0,0,Math.PI*2);c.fill();

      // Nostrils, teeth and long whiskers make the muzzle readable.
      c.fillStyle='#ffe2a0';c.beginPath();c.arc(.19,-.061,.009,0,Math.PI*2);c.arc(.165,-.045,.006,0,Math.PI*2);c.fill();
      c.strokeStyle='#fff0c1';c.lineWidth=.009;c.beginPath();c.moveTo(.14,.004);c.lineTo(.155,.028);c.lineTo(.17,.005);c.stroke();
      c.strokeStyle='#ffd27a';c.lineWidth=.009;c.beginPath();
      c.moveTo(.19,-.055);c.bezierCurveTo(.29,-.12,.36,-.10,.42,-.16);
      c.moveTo(.19,-.035);c.bezierCurveTo(.29,.035,.36,.10,.43,.075);
      c.stroke();

      // Small mane behind the horns.
      c.fillStyle='#ff9a42';c.beginPath();c.moveTo(-.055,-.12);c.lineTo(-.16,-.20);c.lineTo(-.12,-.095);c.lineTo(-.19,-.06);c.lineTo(-.07,-.045);c.closePath();c.fill();
      c.restore();

      // Scale glints along the open S-shaped body.
      c.globalAlpha=fade*.62;c.strokeStyle='#ffd17a';c.lineWidth=.006;
      for(let i=0;i<9;i++){
        const x=-.34+i*.052,y=.12-i*.043+Math.sin(i*.7)*.045;
        c.beginPath();c.arc(x,y,.023,.15,Math.PI*.92);c.stroke();
      }
      // Floating embers frame the dragon without forming another ring.
      c.globalAlpha=fade*.58;
      for(let i=0;i<12;i++){
        const a=i*2.399+t*.00035,rr=.22+(i%5)*.035;
        c.fillStyle=i%3===0?'#fff0af':p[i%3];
        c.beginPath();c.arc(Math.cos(a)*rr,Math.sin(a)*rr*.72, .006+(i%3)*.002,0,Math.PI*2);c.fill();
      }
      c.restore();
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
    const count=s.lowPower?24:54;
    for(let i=0;i<count;i++){const a=i*2.399+t*.00015, dist=(i*37+t*.035)%(Math.min(w,h)*.48), x=cx+Math.cos(a)*dist, y=cy+Math.sin(a)*dist*.72;
      c.globalAlpha=fade*(.18+.42*(1-dist/(Math.min(w,h)*.48)));c.fillStyle=p[i%3];c.beginPath();c.arc(x,y,1.2+(i%3),0,Math.PI*2);c.fill();}
    c.restore();
  }
  function stop() {
    if(!active)return; const s=active;active=null;
    if(s.raf)cancelAnimationFrame(s.raf);if(s.timer)clearTimeout(s.timer);
    removeEventListener('resize',s.resize);document.removeEventListener('visibilitychange',s.visibility);
    const overlay=document.getElementById('winOverlay');if(overlay)overlay.classList.remove('hasNexusCanvasVFX');
    s.canvas.width=0;s.canvas.height=0;if(s.canvas.parentNode)s.canvas.remove();
  }
  function frame(now){if(!active)return;const s=active;if(document.hidden){s.hiddenAt=s.hiddenAt||performance.now();s.raf=0;return;}
    const elapsed=now-s.startedAt;draw(s,elapsed);s.frames++;
    if(now-s.fpsAt>=1200){const fps=s.frames*1000/(now-s.fpsAt);s.lowPower=fps<48;s.frames=0;s.fpsAt=now;}
    if(elapsed>=DURATION){stop();return;}s.raf=requestAnimationFrame(frame);}
  function play(id,options){
    if(!IDS.includes(id))return false;stop();
    const overlay=document.getElementById('winOverlay');if(!overlay||overlay.classList.contains('woHidden'))return false;
    const made=setupCanvas(overlay);if(!made)return false;
    const reduced=!!(matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches);
    const now=performance.now();const s={...made,id,random:rng(hash(options&&options.eventId)),startedAt:now,raf:0,lowPower:false,frames:0,fpsAt:now};
    resize(s);s.resize=()=>{resize(s);if(reduced)draw(s,1400);};
    s.visibility=()=>{if(document.hidden){if(s.raf)cancelAnimationFrame(s.raf);s.raf=0;s.hiddenAt=s.hiddenAt||performance.now();}
      else if(s.hiddenAt){s.startedAt+=performance.now()-s.hiddenAt;s.hiddenAt=0;if(!reduced&&!s.raf)s.raf=requestAnimationFrame(frame);}};
    addEventListener('resize',s.resize,{passive:true});document.addEventListener('visibilitychange',s.visibility);
    active=s;overlay.classList.add('hasNexusCanvasVFX');
    if(reduced){draw(s,1400);s.timer=setTimeout(stop,DURATION);}else s.raf=requestAnimationFrame(frame);
    return true;
  }
  function getState(){if(!active)return null;const now=performance.now();const hidden=active.hiddenAt?now-active.hiddenAt:0;return{effectId:active.id,elapsed:Math.max(0,now-active.startedAt-hidden)};}
  window.NexusRonVFX=Object.freeze({play,stop,skip:stop,getState});
})();

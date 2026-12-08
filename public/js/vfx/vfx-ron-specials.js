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
      // Eastern dragon in profile: elongated S-curve, four separated legs,
      // forked tail, antler horns, long muzzle, mane and whiskers.
      const unit=Math.min(w,h)*.72, bob=Math.sin(t*.0028)*.006;
      glow(c,cx,cy,unit*.38,'rgb(255,105,35)',.055*fade);
      c.save();c.translate(cx,cy);c.scale(unit,unit);
      c.lineCap='round';c.lineJoin='round';

      const bodyPath=()=>{
        c.beginPath();
        c.moveTo(-.49,.30);
        c.bezierCurveTo(-.43,.15,-.39,-.095,-.255,-.135);
        c.bezierCurveTo(-.14,-.17,-.105,-.005,.005,-.045);
        c.bezierCurveTo(.115,-.085,.12,-.205,.235,-.205);
        c.bezierCurveTo(.265,-.205,.285,-.19,.315,-.18);
      };
      // Broad, continuous body with a dark contour, warm scales and a restrained core.
      bodyPath();c.globalAlpha=fade*.95;c.strokeStyle='#541d21';c.lineWidth=.158;c.shadowBlur=0;c.stroke();
      bodyPath();c.globalAlpha=fade*.98;c.strokeStyle='#bd3829';c.lineWidth=.119;c.stroke();
      bodyPath();c.globalAlpha=fade*.96;c.strokeStyle='#f0783b';c.lineWidth=.084;c.stroke();
      bodyPath();c.globalAlpha=fade*.72;c.strokeStyle='#ffd17a';c.lineWidth=.012;c.stroke();

      // Back ridge spines follow the outside of the long body.
      const spines=[[-.43,.16],[-.37,.015],[-.29,-.105],[-.19,-.145],[-.085,-.112],[.025,-.075],[.135,-.165],[.22,-.19]];
      c.globalAlpha=fade*.98;c.fillStyle='#f3a64c';c.strokeStyle='#592126';c.lineWidth=.009;
      for(let i=0;i<spines.length;i++){
        const [x,y]=spines[i],sz=.042+(i%3)*.009;
        c.beginPath();c.moveTo(x-.026,y+.035);c.quadraticCurveTo(x-.012,y-sz*.35,x+.004,y-sz*1.5);c.quadraticCurveTo(x+.026,y-sz*.42,x+.04,y+.025);c.closePath();c.fill();c.stroke();
      }

      // Four legs hang below the belly, spaced along the body and clearly separated.
      const legs=[
        {a:-.385,y:.075,k:-.405,ky:.18,fx:-.455,fy:.255},
        {a:-.225,y:-.075,k:-.235,ky:.035,fx:-.285,fy:.12},
        {a:-.045,y:-.035,k:-.025,ky:.075,fx:.025,fy:.155},
        {a:.145,y:-.13,k:.185,ky:-.045,fx:.245,fy:.018}
      ];
      for(const leg of legs){
        c.globalAlpha=fade;c.strokeStyle='#571c21';c.lineWidth=.071;c.shadowBlur=0;
        c.beginPath();c.moveTo(leg.a,leg.y);c.quadraticCurveTo(leg.k,leg.ky,leg.fx,leg.fy);c.stroke();
        c.strokeStyle='#cf4730';c.lineWidth=.045;
        c.beginPath();c.moveTo(leg.a,leg.y);c.quadraticCurveTo(leg.k,leg.ky,leg.fx,leg.fy);c.stroke();
        c.fillStyle='#e96539';c.beginPath();c.arc(leg.k,leg.ky,.028,0,Math.PI*2);c.fill();
        // Three pale curved claws per foot.
        c.strokeStyle='#ffe0a0';c.lineWidth=.012;c.beginPath();
        for(let claw=0;claw<3;claw++){
          const dx=(claw-1)*.025;
          c.moveTo(leg.fx,leg.fy);
          c.quadraticCurveTo(leg.fx+dx*.8,leg.fy+.025,leg.fx+dx*1.65,leg.fy+.043);
        }
        c.stroke();
      }

      // Forked tail fin, wider than a simple point.
      c.globalAlpha=fade;c.fillStyle='#be392c';c.strokeStyle='#ffd17a';c.lineWidth=.012;
      c.beginPath();
      c.moveTo(-.49,.30);c.quadraticCurveTo(-.56,.27,-.56,.17);
      c.quadraticCurveTo(-.515,.205,-.465,.255);
      c.quadraticCurveTo(-.51,.315,-.545,.385);
      c.quadraticCurveTo(-.475,.355,-.445,.30);
      c.closePath();c.fill();c.stroke();

      // Head and neck connection, facing right. The muzzle is deliberately long.
      c.save();c.translate(.245,-.19+bob);
      c.globalAlpha=fade;
      const head=c.createLinearGradient(-.12,-.20,.34,.10);
      head.addColorStop(0,'#f49b45');head.addColorStop(.48,'#d94b32');head.addColorStop(1,'#8e2928');
      c.fillStyle=head;c.strokeStyle='#f7c875';c.lineWidth=.013;c.shadowColor='#ff6338';c.shadowBlur=5;
      c.beginPath();
      c.moveTo(-.145,-.045);
      c.quadraticCurveTo(-.17,-.14,-.075,-.19);
      c.quadraticCurveTo(.035,-.235,.125,-.16);
      c.lineTo(.205,-.115);
      c.quadraticCurveTo(.29,-.10,.345,-.055);
      c.quadraticCurveTo(.37,-.025,.325,-.005);
      c.lineTo(.205,.005);
      c.quadraticCurveTo(.145,.075,.045,.06);
      c.quadraticCurveTo(-.105,.035,-.145,-.045);
      c.closePath();c.fill();c.stroke();

      // Defined lower jaw and chin tuft.
      c.beginPath();c.moveTo(.045,.018);c.quadraticCurveTo(.19,.105,.33,.012);
      c.quadraticCurveTo(.265,.145,.13,.12);c.quadraticCurveTo(.045,.09,.045,.018);
      c.closePath();c.fillStyle='#992a29';c.fill();c.stroke();
      c.fillStyle='#f4ad57';c.beginPath();c.moveTo(.12,.085);c.lineTo(.18,.19);c.lineTo(.215,.09);c.closePath();c.fill();

      // Antler-like horns with visible branches, rather than two simple spikes.
      c.strokeStyle='#ffe0a0';c.lineWidth=.022;c.shadowBlur=3;c.beginPath();
      c.moveTo(-.045,-.16);c.quadraticCurveTo(-.155,-.29,-.125,-.405);
      c.quadraticCurveTo(-.085,-.315,.015,-.215);
      c.moveTo(-.105,-.30);c.quadraticCurveTo(-.205,-.32,-.235,-.395);
      c.moveTo(.055,-.18);c.quadraticCurveTo(.105,-.315,.235,-.365);
      c.quadraticCurveTo(.19,-.255,.145,-.15);
      c.moveTo(.16,-.29);c.quadraticCurveTo(.25,-.32,.275,-.39);
      c.stroke();

      // Eye, brow and nostrils: bright enough to read, not blown out.
      c.strokeStyle='#6c2021';c.lineWidth=.025;c.beginPath();
      c.moveTo(.055,-.135);c.quadraticCurveTo(.11,-.18,.18,-.145);c.stroke();
      c.fillStyle='#ffe7ad';c.beginPath();c.ellipse(.125,-.105,.021,.014,-.15,0,Math.PI*2);c.fill();
      c.fillStyle='#35131a';c.beginPath();c.ellipse(.13,-.105,.005,.013,0,0,Math.PI*2);c.fill();
      c.fillStyle='#542020';c.beginPath();c.arc(.30,-.06,.012,0,Math.PI*2);c.arc(.275,-.045,.008,0,Math.PI*2);c.fill();

      // Teeth and two long whiskers extend from the muzzle.
      c.fillStyle='#fff0c1';c.beginPath();c.moveTo(.205,.012);c.lineTo(.22,.052);c.lineTo(.238,.012);c.closePath();c.fill();
      c.strokeStyle='#ffe3a4';c.lineWidth=.01;c.beginPath();
      c.moveTo(.285,-.045);c.bezierCurveTo(.34,-.13,.40,-.13,.44,-.18);
      c.moveTo(.285,-.02);c.bezierCurveTo(.35,.045,.41,.105,.45,.085);
      c.stroke();

      // Flowing cheek mane and eyebrow tufts form a distinct eastern-dragon profile.
      c.fillStyle='#f29a43';c.strokeStyle='#8e2928';c.lineWidth=.008;
      c.beginPath();
      c.moveTo(-.09,-.12);c.quadraticCurveTo(-.23,-.20,-.27,-.31);
      c.quadraticCurveTo(-.24,-.19,-.17,-.10);
      c.quadraticCurveTo(-.27,-.11,-.31,-.20);
      c.quadraticCurveTo(-.27,-.055,-.145,.005);
      c.closePath();c.fill();c.stroke();
      c.beginPath();c.moveTo(.005,-.185);c.lineTo(-.015,-.285);c.lineTo(.075,-.215);
      c.lineTo(.125,-.28);c.lineTo(.13,-.16);c.closePath();c.fill();c.stroke();
      c.restore();

      // Scale marks placed along the open curve; they no longer form an inner spiral.
      c.globalAlpha=fade*.65;c.strokeStyle='#ffd98b';c.lineWidth=.008;
      for(let i=0;i<13;i++){
        const x=-.39+i*.046,y=.12-i*.024+Math.sin(i*.55)*.025;
        c.beginPath();c.arc(x,y,.017,.15,Math.PI*.9);c.stroke();
      }

      // Small embers frame the dragon without drawing another circular shape.
      c.globalAlpha=fade*.66;
      for(let i=0;i<14;i++){
        const a=i*2.399+t*.00028,rr=.27+(i%4)*.045;
        c.fillStyle=i%3===0?'#fff0af':p[i%3];
        c.beginPath();c.arc(Math.cos(a)*rr,Math.sin(a)*rr*.72,.005+(i%3)*.002,0,Math.PI*2);c.fill();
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

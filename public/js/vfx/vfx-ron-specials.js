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
      // Cinematic eastern dragon: heavy vermilion body, articulated claws,
      // antlered head and a fiery arrival. Shape takes priority over bloom.
      const unit=Math.min(w,h)*.78;
      const intro=Math.min(1,t/520);
      const sway=Math.sin(t*.0018)*.014;
      const pulse=1+Math.sin(t*.0022)*.018;
      const headX=.285, headY=-.315+sway*.25;

      // Backdrop: converging speed lines and an impact burst behind the head.
      c.save();c.globalCompositeOperation='source-over';
      for(let i=0;i<9;i++){
        const q=i/9, yy=cy-h*.20+q*h*.48;
        const drift=((t*.22+i*83)%(w+100))-50;
        c.globalAlpha=fade*(.11+(i%3)*.035);
        c.strokeStyle=i%2?'#f36b36':'#e4a24e';c.lineWidth=1+(i%3);
        c.beginPath();c.moveTo(drift-65,yy-22);c.lineTo(drift+5,yy-5);c.stroke();
      }
      const burstX=cx+headX*unit*.72, burstY=cy+headY*unit*.72;
      const burst=Math.min(1,Math.max(0,(t-260)/500));
      for(let i=0;i<18;i++){
        const a=i*Math.PI*2/18+t*.00008;
        const r=(.12+burst*.24)*unit;
        c.globalAlpha=fade*(.30-burst*.12);
        c.strokeStyle=i%3===0?'#ffe0a0':'#e35a31';c.lineWidth=i%3===0?2:1;
        c.beginPath();c.moveTo(burstX+Math.cos(a)*r*.56,burstY+Math.sin(a)*r*.56);
        c.lineTo(burstX+Math.cos(a)*(r+.06*unit),burstY+Math.sin(a)*(r+.06*unit));c.stroke();
      }
      c.restore();

      c.save();c.translate(cx-(1-intro)*w*.20,cy+(1-intro)*h*.13);c.rotate((1-intro)*-.10);c.scale(unit*pulse,unit*pulse);
      c.globalCompositeOperation='source-over';c.lineCap='round';c.lineJoin='round';

      const bodyPath=()=>{
        c.beginPath();
        c.moveTo(-.56,.39);
        c.bezierCurveTo(-.48,.18,-.48,-.18,-.25,-.32+sway);
        c.bezierCurveTo(-.08,-.43,.12,-.31,.075,-.16);
        c.bezierCurveTo(.035,-.025,.20,-.055,.285,-.205+sway*.25);
        c.bezierCurveTo(.34,-.285,.36,-.31,.39,-.33);
      };

      // Legs first, so the torso visibly overlaps their shoulders.
      const legs=[
        {x:-.39,y:-.13,kx:-.47,ky:-.04,ex:-.43,ey:.04,px:-.36,py:.06},
        {x:-.25,y:-.32,kx:-.31,ky:-.22,ex:-.30,ey:-.13,px:-.23,py:-.12},
        {x:.005,y:-.29,kx:.06,ky:-.18,ex:.015,ey:-.09,px:.085,py:-.07},
        {x:.22,y:-.20,kx:.29,ky:-.12,ex:.31,ey:-.04,px:.37,py:-.025}
      ];
      for(const leg of legs){
        c.globalAlpha=fade;c.strokeStyle='#12272b';c.lineWidth=.085;c.shadowBlur=0;
        c.beginPath();c.moveTo(leg.x,leg.y);c.quadraticCurveTo(leg.kx,leg.ky,leg.ex,leg.ey);
        c.quadraticCurveTo(leg.px-.025,leg.py-.025,leg.px,leg.py);c.stroke();
        c.strokeStyle='#397768';c.lineWidth=.058;c.beginPath();
        c.moveTo(leg.x,leg.y);c.quadraticCurveTo(leg.kx,leg.ky,leg.ex,leg.ey);
        c.quadraticCurveTo(leg.px-.025,leg.py-.025,leg.px,leg.py);c.stroke();
        c.fillStyle='#b68c4f';c.beginPath();c.arc(leg.ex,leg.ey,.035,0,Math.PI*2);c.fill();
        // Three hooked talons, shaped as filled wedges rather than glowing strokes.
        for(let claw=0;claw<3;claw++){
          const tx=leg.px+(claw-1)*.027, ty=leg.py;
          c.fillStyle='#e7d49b';c.beginPath();
          c.moveTo(tx-.012,ty-.006);c.quadraticCurveTo(tx+.002,ty+.018,tx+.006,ty+.052);
          c.quadraticCurveTo(tx+.025,ty+.018,tx+.012,ty-.008);c.closePath();c.fill();
        }
      }

      // Broad body silhouette: dark wine contour, red muscle, muted golden ridge.
      bodyPath();c.globalAlpha=fade;c.strokeStyle='#101e25';c.lineWidth=.198;c.stroke();
      bodyPath();c.strokeStyle='#28534b';c.lineWidth=.166;c.stroke();
      const bodyGrad=c.createLinearGradient(-.25,-.30,.15,.20);
      bodyGrad.addColorStop(0,'#9fc18a');bodyGrad.addColorStop(.42,'#397b68');bodyGrad.addColorStop(1,'#183b3d');
      bodyPath();c.strokeStyle=bodyGrad;c.lineWidth=.132;c.stroke();
      bodyPath();c.globalAlpha=fade*.66;c.strokeStyle='#d9bd79';c.lineWidth=.014;c.stroke();

      // Segmented belly plates on the inside of the S-curve.
      c.globalAlpha=fade*.78;c.strokeStyle='#d7c58d';c.lineWidth=.012;
      const plates=[[-.34,-.145,-.25,-.185],[-.27,-.235,-.18,-.27],[-.18,-.255,-.095,-.225],[-.08,-.19,.005,-.145],[.005,-.095,.09,-.11],[.105,-.115,.17,-.19]];
      for(const [x1,y1,x2,y2] of plates){
        c.beginPath();c.moveTo(x1,y1);c.quadraticCurveTo((x1+x2)/2,(y1+y2)/2+.025,x2,y2);c.stroke();
      }

      // Flowing mane: long tapered ribbons instead of toy-like triangular spikes.
      const maneLines=[
        [-.49,.20,-.58,.10,-.56,-.02],
        [-.43,-.02,-.50,-.17,-.43,-.29],
        [-.32,-.20,-.37,-.34,-.27,-.43],
        [-.20,-.30,-.18,-.44,-.07,-.48],
        [-.07,-.35,.02,-.48,.13,-.47],
        [.08,-.27,.17,-.39,.25,-.43],
        [.20,-.20,.29,-.32,.36,-.39],
        [.30,-.25,.38,-.34,.43,-.37]
      ];
      for(let i=0;i<maneLines.length;i++){
        const [x,y,cx1,cy1,ex,ey]=maneLines[i];
        c.globalAlpha=fade*.9;c.fillStyle=i%2?'#c8b477':'#9eb88b';
        c.strokeStyle='#244943';c.lineWidth=.009;
        c.beginPath();c.moveTo(x-.025,y+.025);
        c.quadraticCurveTo(cx1-.018,cy1-.01,ex,ey);
        c.quadraticCurveTo(ex-.025,ey+.055,x+.025,y+.035);
        c.closePath();c.fill();c.stroke();
      }

      // Forked, armored tail.
      c.globalAlpha=fade;c.fillStyle='#285d56';c.strokeStyle='#dfc58b';c.lineWidth=.018;
      c.beginPath();c.moveTo(-.56,.39);c.quadraticCurveTo(-.68,.42,-.70,.28);
      c.quadraticCurveTo(-.62,.32,-.54,.34);c.quadraticCurveTo(-.63,.43,-.64,.49);
      c.quadraticCurveTo(-.53,.46,-.49,.37);c.closePath();c.fill();c.stroke();
      c.fillStyle='#b5a06a';c.beginPath();c.moveTo(-.59,.38);c.lineTo(-.68,.30);c.lineTo(-.55,.35);c.closePath();c.fill();

      // Dragon head: smaller than the old caricature, with a long squared muzzle.
      c.save();c.translate(headX,headY);
      const headGrad=c.createLinearGradient(-.16,-.22,.38,.12);
      headGrad.addColorStop(0,'#a9c99a');headGrad.addColorStop(.38,'#397c70');headGrad.addColorStop(1,'#18383a');
      c.globalAlpha=fade;c.fillStyle=headGrad;c.strokeStyle='#f1c17a';c.lineWidth=.014;c.shadowBlur=0;
      c.beginPath();
      c.moveTo(-.15,-.055);c.quadraticCurveTo(-.17,-.17,-.065,-.205);
      c.quadraticCurveTo(.045,-.255,.145,-.175);c.lineTo(.245,-.13);
      c.quadraticCurveTo(.34,-.115,.385,-.065);c.lineTo(.37,-.028);
      c.lineTo(.245,-.005);c.quadraticCurveTo(.19,.045,.105,.035);
      c.quadraticCurveTo(-.09,.035,-.15,-.055);c.closePath();c.fill();c.stroke();

      // Long lower jaw, chin beard and two visible fangs.
      c.fillStyle='#18383a';c.strokeStyle='#d8c18a';c.lineWidth=.012;
      c.beginPath();c.moveTo(.06,.005);c.quadraticCurveTo(.22,.095,.365,-.025);
      c.quadraticCurveTo(.30,.115,.17,.105);c.quadraticCurveTo(.07,.08,.06,.005);c.closePath();c.fill();c.stroke();
      c.fillStyle='#bca36d';c.beginPath();c.moveTo(.12,.075);c.lineTo(.16,.19);c.lineTo(.205,.08);c.closePath();c.fill();
      c.fillStyle='#fff0c5';c.beginPath();
      c.moveTo(.20,.008);c.lineTo(.215,.055);c.lineTo(.235,.008);c.closePath();c.fill();
      c.beginPath();c.moveTo(.31,-.018);c.lineTo(.30,.027);c.lineTo(.33,-.018);c.closePath();c.fill();

      // Branched antlers; thick roots taper into elegant tips.
      c.strokeStyle='#e8d9ae';c.lineWidth=.026;c.beginPath();
      c.moveTo(-.055,-.18);c.quadraticCurveTo(-.16,-.30,-.13,-.44);
      c.quadraticCurveTo(-.095,-.32,.015,-.22);
      c.moveTo(-.12,-.32);c.quadraticCurveTo(-.22,-.34,-.25,-.42);
      c.moveTo(.055,-.19);c.quadraticCurveTo(.12,-.34,.245,-.39);
      c.quadraticCurveTo(.20,-.28,.15,-.16);
      c.moveTo(.17,-.31);c.quadraticCurveTo(.27,-.35,.30,-.425);c.stroke();

      // Brow, slit eye and nostrils, kept dark enough to read through the light.
      c.strokeStyle='#203a36';c.lineWidth=.027;c.beginPath();
      c.moveTo(.04,-.13);c.quadraticCurveTo(.12,-.19,.205,-.135);c.stroke();
      c.fillStyle='#e6d49d';c.beginPath();c.ellipse(.13,-.115,.027,.016,-.12,0,Math.PI*2);c.fill();
      c.fillStyle='#132b2b';c.beginPath();c.ellipse(.139,-.115,.006,.015,0,0,Math.PI*2);c.fill();
      c.fillStyle='#1b3735';c.beginPath();c.ellipse(.345,-.075,.015,.009,0,0,Math.PI*2);c.fill();

      // Cheek mane swept backward in three distinct blades.
      c.fillStyle='#a8bd8b';c.strokeStyle='#244943';c.lineWidth=.01;
      for(let i=0;i<3;i++){
        const y=-.12+i*.065;
        c.beginPath();c.moveTo(-.07,y);c.quadraticCurveTo(-.22,y-.08,-.31,y-.20);
        c.quadraticCurveTo(-.265,y-.045,-.17,y+.035);c.closePath();c.fill();c.stroke();
      }
      // Long whiskers curl forward but stay within the canvas.
      c.strokeStyle='#ead9aa';c.lineWidth=.012;c.beginPath();
      c.moveTo(.33,-.055);c.bezierCurveTo(.39,-.15,.43,-.16,.46,-.20);
      c.moveTo(.33,-.025);c.bezierCurveTo(.39,.045,.43,.085,.46,.075);c.stroke();
      c.restore();

      // Scale rows on the body, alternating small dark and gold marks.
      c.globalAlpha=fade*.72;
      for(let i=0;i<17;i++){
        const x=-.43+i*.047;
        const y=.02-i*.031+Math.sin(i*.63)*.025;
        c.strokeStyle=i%2?'#d9c58b':'#244c47';c.lineWidth=.012;
        c.beginPath();c.arc(x,y,.025,.12,Math.PI*.92);c.stroke();
        c.fillStyle='#d9c58b';c.globalAlpha=fade*.42;
        c.beginPath();c.arc(x+.012,y-.008,.004,0,Math.PI*2);c.fill();
        c.globalAlpha=fade*.72;
      }

      // A few sparks peel off the tail and shoulder, not a circular particle halo.
      c.globalAlpha=fade*.85;
      for(let i=0;i<16;i++){
        const q=i/16, x=-.52+q*.78;
        const y=.31-q*.64+Math.sin(t*.002+i)*.018;
        c.fillStyle=i%3===0?'#f3e5bd':'#b89a60';
        c.beginPath();c.arc(x,y,.004+(i%3)*.002,0,Math.PI*2);c.fill();
      }

      // Animated lunge pulse gives the dragon a heavier arrival.
      c.restore();
      if(t>420&&t<1900){
        const q=(t-420)/1480, rr=unit*(.12+q*.42);
        c.save();c.globalCompositeOperation='source-over';c.globalAlpha=fade*(1-q)*.28;
        c.strokeStyle='#d6bd83';c.lineWidth=2;
        c.beginPath();c.ellipse(cx+headX*unit,cy+headY*unit,rr,rr*.38,-.22,Math.PI*1.05,Math.PI*1.95);c.stroke();c.restore();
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

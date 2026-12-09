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
function drawRonMultiSlash(state,time,fade,ctx,width,height) {
  const hand=state.handTarget||{left:width*.08,right:width*.92,top:height*.5-20,bottom:height*.5+20,w:width*.84,h:40,x:width*.5,y:height*.5,tiles:[]};
  const tiles=hand.tiles||[];
  const {left,right,top,bottom,x:cx,y:cy}=hand;
  const clamp=v=>Math.max(0,Math.min(1,v));
  const specs=[
    {start:[left-24,bottom+48],end:[right+24,top-48],at:560,duration:92,hit:675,power:.78,trail:390,kind:"diagonal"},
    {start:[right+42,cy-12],end:[left-42,cy+12],at:755,duration:82,hit:860,power:.94,trail:410,kind:"horizontal"},
    {start:[cx+18,bottom+54],end:[cx-18,top-54],at:950,duration:78,hit:1045,power:1.24,trail:470,kind:"vertical"}
  ];

  // Three independent blade passes.
  for(const spec of specs){
    const q=clamp((time-spec.at)/spec.duration);
    if(q>0){
      const progress=1-Math.pow(1-q,3);
      const px=spec.start[0]+(spec.end[0]-spec.start[0])*progress;
      const py=spec.start[1]+(spec.end[1]-spec.start[1])*progress;
      const tail=clamp(1-(time-spec.at-spec.duration)/spec.trail);
      const gradient=ctx.createLinearGradient(spec.start[0],spec.start[1],spec.end[0],spec.end[1]);
      gradient.addColorStop(0,"rgba(255,174,67,0)");
      gradient.addColorStop(.18,"rgba(255,192,88,.96)");
      gradient.addColorStop(.48,"rgba(255,255,248,1)");
      gradient.addColorStop(.82,"rgba(255,190,79,.96)");
      gradient.addColorStop(1,"rgba(255,174,67,0)");
      const widths=[42,19,7.5,2.2],colors=[gradient,"#ffbd57","#fff0c5","#ffffff"];
      for(let k=0;k<widths.length;k++){
        ctx.save();ctx.globalCompositeOperation="lighter";
        ctx.globalAlpha=fade*tail*spec.power*(k===0?.25:1);
        ctx.lineWidth=widths[k];ctx.lineCap="round";ctx.strokeStyle=colors[k];
        ctx.shadowColor="#fff0c8";ctx.shadowBlur=24-4*k;
        ctx.beginPath();ctx.moveTo(spec.start[0],spec.start[1]);ctx.lineTo(px,py);ctx.stroke();ctx.restore();
      }
    }
    const flash=clamp(1-Math.abs(time-spec.hit)/58);
    if(flash>0){
      ctx.save();ctx.globalCompositeOperation="screen";
      const radius=26+flash*34*spec.power;
      const glow=ctx.createRadialGradient(cx,cy,0,cx,cy,radius);
      glow.addColorStop(0,"rgba(255,255,247,.96)");
      glow.addColorStop(.28,"rgba(255,213,130,.52)");
      glow.addColorStop(1,"rgba(255,255,255,0)");
      ctx.globalAlpha=fade*flash*.9;ctx.fillStyle=glow;
      ctx.fillRect(cx-radius,cy-radius,radius*2,radius*2);ctx.restore();
    }
  }

  // A crack is drawn only after its corresponding blade reaches that tile.
  // It stays visible until the final shatter, so the damage accumulates.
  for(let i=0;i<tiles.length;i++){
    const tile=tiles[i],tx=tile.left+1,ty=tile.top+1;
    const tw=Math.max(4,tile.w-2),th=Math.max(4,tile.h-2);
    const x=tx+tw*.5,y=ty+th*.5;
    ctx.save();ctx.beginPath();ctx.rect(tx,ty,tw,th);ctx.clip();
    ctx.globalCompositeOperation="screen";
    for(let n=0;n<specs.length;n++){
      const spec=specs[n];
      if(n===2 && !(cx>=tile.left-5&&cx<=tile.right+5))continue;
      const order=n===1?(tiles.length-1-i):i;
      const stagger=n===2?0:order*5;
      const age=time-spec.hit-stagger;
      if(age<0)continue;
      const progress=clamp(age/52);
      const hold=clamp(1-Math.max(0,age-1800)/500);
      const alpha=fade*hold*spec.power;
      if(alpha<.004)continue;
      let points;
      if(n===0) points=[[tx+tw*.04,ty+th*.94],[x-tw*.15,y+th*.1],[x+tw*.08,y-th*.08],[tx+tw*.96,ty+th*.06]];
      else if(n===1) points=[[tx+tw*.98,ty+th*.36],[x+tw*.12,y-th*.04],[x-tw*.08,y+th*.08],[tx+tw*.02,ty+th*.68]];
      else points=[[tx+tw*.68,ty+th*.98],[x+tw*.06,y+th*.1],[x-tw*.08,y-th*.1],[tx+tw*.34,ty+th*.02]];

      // Jagged fracture path, revealed progressively in the exact cut direction.
      const path=[];
      for(let p=0;p<points.length-1;p++){
        const A=points[p],B=points[p+1];
        const dx=B[0]-A[0],dy=B[1]-A[1];
        const sign=((i+p+n)%2)?1:-1;
        path.push(A,[A[0]+dx*.5+sign*tw*.055,A[1]+dy*.5-sign*th*.06]);
      }
      path.push(points[points.length-1]);
      const total=path.length-1;
      const segments=Math.max(1,Math.ceil(progress*total));
      const partial=(progress*total)%1;
      ctx.globalAlpha=alpha;
      ctx.strokeStyle="#fff8e5";ctx.lineWidth=n===2?1.9:1.55;
      ctx.shadowColor="#ffe4a8";ctx.shadowBlur=8+n*2;
      ctx.lineCap="round";ctx.lineJoin="round";
      ctx.beginPath();ctx.moveTo(path[0][0],path[0][1]);
      for(let p=1;p<segments;p++)ctx.lineTo(path[p][0],path[p][1]);
      if(segments<path.length)ctx.lineTo(
        path[segments-1][0]+(path[segments][0]-path[segments-1][0])*partial,
        path[segments-1][1]+(path[segments][1]-path[segments-1][1])*partial
      );
      ctx.stroke();

      // Branches grow from the fracture after the main cut is established.
      if(progress>.52){
        ctx.globalAlpha=alpha*.78;ctx.lineWidth=.9;
        ctx.beginPath();
        ctx.moveTo(x,y);
        if(n===0){ctx.lineTo(x-tw*.22,ty+th*.18);ctx.lineTo(tx+tw*.16,ty+th*.02);}
        else if(n===1){ctx.lineTo(tx+tw*.28,y-th*.22);ctx.lineTo(tx+tw*.08,ty+th*.16);}
        else{ctx.lineTo(x+tw*.2,ty+th*.28);ctx.lineTo(tx+tw*.9,ty+th*.42);}
        ctx.stroke();
      }
      const spark=clamp(1-Math.abs(age-26)/36);
      if(spark>0){ctx.globalAlpha=alpha*spark;ctx.fillStyle="#fffdf2";ctx.beginPath();ctx.arc(x,y,1.2+spark*2,0,Math.PI*2);ctx.fill();}
    }
    ctx.restore();
  }

  // After the third cut has fully landed, the tiles burst into ceramic shards.
  const shatterAge=time-1145;
  if(shatterAge>0&&shatterAge<620&&tiles.length){
    const q=clamp(shatterAge/620),fadeOut=1-q;
    for(let i=0;i<tiles.length;i++){
      const tile=tiles[i],cx0=tile.x,cy0=tile.y;
      for(let k=0;k<4;k++){
        const angle=(-Math.PI*.82)+(k/3)*Math.PI*1.64+(i%2)*.12;
        const distance=(10+(i%4)*2)*(q*q);
        const dx=Math.cos(angle)*distance,dy=Math.sin(angle)*distance-8*q;
        const size=Math.max(3,Math.min(tile.w,tile.h)*(.18+k*.018));
        ctx.save();ctx.translate(cx0+dx,cy0+dy);ctx.rotate((k%2?1:-1)*q*(.8+i%3*.15));
        ctx.globalAlpha=fade*fadeOut*.92;
        ctx.fillStyle=k%2?"rgba(255,239,198,.42)":"rgba(236,245,247,.36)";
        ctx.strokeStyle="rgba(255,250,232,.98)";ctx.lineWidth=1.15;
        ctx.shadowColor="#fff0c8";ctx.shadowBlur=7;
        ctx.beginPath();ctx.moveTo(-size,-size*.55);ctx.lineTo(size*1.3,-size*.25);
        ctx.lineTo(size*.15,size*1.25);ctx.closePath();ctx.fill();ctx.stroke();ctx.restore();
      }
    }
  }
}

function draw(s,t) {
    const {ctx:c,w,h,id,random:r}=s, p=palette(id), cx=w*.5, cy=h*.53;
    c.clearRect(0,0,w,h); c.save(); c.globalCompositeOperation='lighter';
    const fade=Math.min(1,t/250)*Math.min(1,(DURATION-t)/650);
    if (id==='ron_dragon') {
      drawRonMultiSlash(s,t,fade,c,w,h);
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
    if(s.handEl){
      s.handEl.classList.remove('nexusHandObscured','nexusHandRevealed','nexusHandHit','nexusHandShatter');
      s.handEl.querySelectorAll('.tile').forEach(tile=>{
        tile.style.removeProperty('--nexus-shard-x');tile.style.removeProperty('--nexus-shard-y');
        tile.style.removeProperty('--nexus-shard-rotate');tile.style.removeProperty('--nexus-shard-delay');
      });
    }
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
    if(s.handEl){s.handEl.classList.remove('nexusHandHit');void s.handEl.offsetWidth;s.handEl.classList.add('nexusHandHit');}
    if(finalHit&&overlay){overlay.classList.remove('nexusSlashFinalHit');void overlay.offsetWidth;overlay.classList.add('nexusSlashFinalHit');}
    s.shakeTimer=setTimeout(()=>{
      if(body)body.classList.remove('nexusSlashHit');
      if(overlay)overlay.classList.remove('nexusSlashImpact','nexusSlashFinalHit');
      if(s.handEl)s.handEl.classList.remove('nexusHandHit');
      s.shakeTimer=0;
    },finalHit?360:230);
  }
  function frame(now){
    if(!active)return;
    const s=active;
    if(document.hidden){s.hiddenAt=s.hiddenAt||performance.now();s.raf=0;return;}
    const elapsed=now-s.startedAt;
    const hitTimes=[675,860,1045];
    while(s.id==='ron_dragon'&&s.nextImpact<hitTimes.length&&elapsed>=hitTimes[s.nextImpact]){
      triggerImpactShake(s,s.nextImpact===2);
      s.nextImpact++;
    }
    if(s.id==='ron_dragon'&&elapsed>=1145&&!s.shattered){
      s.shattered=true;
      if(s.handEl){
        s.handEl.classList.add('nexusHandShatter');
        const pieces=Array.from(s.handEl.querySelectorAll('.tile'));
        pieces.forEach((tile,i)=>{
          const direction=(i%2===0?-1:1);
          tile.style.setProperty('--nexus-shard-x',(direction*(18+(i%4)*5))+'px');
          tile.style.setProperty('--nexus-shard-y',(-22-(i%3)*7)+'px');
          tile.style.setProperty('--nexus-shard-rotate',(direction*(18+(i%5)*8))+'deg');
          tile.style.setProperty('--nexus-shard-delay',(i*9)+'ms');
        });
      }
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
    const handEl=id==='ron_dragon'?overlay.querySelector('.woHand'):null;
    const s={...made,id,overlay,handEl,handTarget:null,random:rng(hash(options&&options.eventId)),startedAt:now,raf:0,lowPower:false,frames:0,fpsAt:now,reduced,nextImpact:0,shakeTimer:0};
    resize(s);refreshHandTarget(s);
    const staticFrame=id==='ron_dragon'?1320:1400;
    s.resize=()=>{resize(s);refreshHandTarget(s);if(reduced)draw(s,staticFrame);};
    s.visibility=()=>{
      if(document.hidden){if(s.raf)cancelAnimationFrame(s.raf);s.raf=0;s.hiddenAt=s.hiddenAt||performance.now();}
      else if(s.hiddenAt){s.startedAt+=performance.now()-s.hiddenAt;s.hiddenAt=0;if(!reduced&&!s.raf)s.raf=requestAnimationFrame(frame);}
    };
    addEventListener('resize',s.resize,{passive:true});
    document.addEventListener('visibilitychange',s.visibility);
    active=s;overlay.classList.add('hasNexusCanvasVFX');
    if(id==='ron_dragon'&&handEl)overlay.classList.add('nexusTileBreak');
    if(reduced){draw(s,staticFrame);s.timer=setTimeout(stop,DURATION);}
    else s.raf=requestAnimationFrame(frame);
    return true;
  }
  function getState(){if(!active)return null;const now=performance.now();const hidden=active.hiddenAt?now-active.hiddenAt:0;return{effectId:active.id,elapsed:Math.max(0,now-active.startedAt-hidden)};}
  window.NexusRonVFX=Object.freeze({play,stop,skip:stop,getState});
})();

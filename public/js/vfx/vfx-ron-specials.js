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
      // NEXUS SLASH: a full-screen cinematic cut with a hard impact.
      const clamp=(v,min=0,max=1)=>Math.max(min,Math.min(max,v));
      const easeOut=q=>1-Math.pow(1-q,3);
      const impactAt=430, cutStart=280, cutEnd=400, trailEnd=1120;
      const p0={x:-w*.06,y:h*.79}, p1={x:w*1.06,y:h*.22};
      const dx=p1.x-p0.x, dy=p1.y-p0.y, len=Math.hypot(dx,dy)||1;
      const nx=-dy/len, ny=dx/len;
      const control={x:(p0.x+p1.x)*.5+nx*18,y:(p0.y+p1.y)*.5+ny*18};
      const progress=easeOut(clamp((t-cutStart)/(cutEnd-cutStart)));
      const tail=clamp(1-(t-cutEnd)/(trailEnd-cutEnd));
      const bladeAlpha=fade*clamp((t-cutStart)/24)*tail;
      const point=q=>{const z=1-q;return{x:z*z*p0.x+2*z*q*control.x+q*q*p1.x,y:z*z*p0.y+2*z*q*control.y+q*q*p1.y};};
      const stroke=(width,color,alpha,blur,offset=0)=>{
        if(alpha<=.001||progress<=0)return;
        const a=point(0),b=point(progress);
        c.save();c.globalCompositeOperation='lighter';c.globalAlpha=alpha;
        c.lineCap='round';c.lineJoin='round';c.lineWidth=width;
        c.strokeStyle=color;c.shadowColor='#fff0c8';c.shadowBlur=blur;
        c.beginPath();c.moveTo(a.x+nx*offset,a.y+ny*offset);
        const m=point(progress*.5);
        c.quadraticCurveTo(m.x+nx*offset,m.y+ny*offset,b.x+nx*offset,b.y+ny*offset);
        c.stroke();c.restore();
      };

      // A visible anticipation beat: the battlefield briefly drops in brightness.
      const anticipation=clamp((t-80)/180)*(1-clamp((t-470)/180));
      c.save();c.globalCompositeOperation='source-over';
      c.globalAlpha=fade*.42*anticipation;c.fillStyle='#02050a';c.fillRect(0,0,w,h);
      c.restore();

      // Broad warm aura, hot gold body, and white cutting edge.
      const blade=c.createLinearGradient(p0.x,p0.y,p1.x,p1.y);
      blade.addColorStop(0,'rgba(255,178,72,.08)');
      blade.addColorStop(.16,'rgba(255,190,88,.9)');
      blade.addColorStop(.5,'rgba(255,255,239,1)');
      blade.addColorStop(.84,'rgba(255,198,103,.95)');
      blade.addColorStop(1,'rgba(255,178,72,.08)');
      stroke(76,blade,bladeAlpha*.36,62);
      stroke(38,'#ffb94f',bladeAlpha*.55,34);
      stroke(19,'#fff0c5',bladeAlpha*.95,18);
      stroke(7,'#ffffff',bladeAlpha,8);
      stroke(2,'#ffffff',bladeAlpha,2);
      // A parallel after-image gives the cut a sense of speed and depth.
      stroke(9,'#ffcf78',bladeAlpha*.34,18,13);

      // Impact flash: a short full-screen white/gold punch, then a hot core.
      const hit=clamp(1-Math.abs(t-impactAt)/145);
      if(hit>0){
        c.save();c.globalCompositeOperation='screen';
        c.globalAlpha=fade*hit*.46;c.fillStyle='#fff4d8';c.fillRect(0,0,w,h);
        const g=c.createRadialGradient(w*.5,h*.51,0,w*.5,h*.51,Math.max(w,h)*.72);
        g.addColorStop(0,'rgba(255,255,245,.98)');
        g.addColorStop(.12,'rgba(255,218,143,.68)');
        g.addColorStop(.42,'rgba(255,164,66,.18)');
        g.addColorStop(1,'rgba(255,255,255,0)');
        c.globalAlpha=fade*hit;c.fillStyle=g;c.fillRect(0,0,w,h);
        c.restore();
      }

      // Thick elliptical shock-fronts expand across most of the portrait display.
      const ring=(delay,duration,alpha,scale,width)=>{
        const q=clamp((t-impactAt-delay)/duration);
        if(t<impactAt+delay||q>=1)return;
        const e=easeOut(q), rx=8+e*w*.53*scale, ry=5+e*h*.29*scale;
        c.save();c.globalCompositeOperation='lighter';
        c.globalAlpha=fade*(1-q)*alpha;c.strokeStyle='#fff0c8';
        c.lineWidth=width*(1-q)+1;c.shadowColor='#ffb84e';c.shadowBlur=24*(1-q);
        c.beginPath();c.ellipse(w*.5,h*.51,rx,ry,-.08,0,Math.PI*2);c.stroke();
        c.globalAlpha*=.45;c.lineWidth+=7;
        c.beginPath();c.ellipse(w*.5,h*.51,Math.max(1,rx-5),Math.max(1,ry-3),-.08,0,Math.PI*2);c.stroke();
        c.restore();
      };
      ring(0,900,.95,1,10);
      ring(85,1080,.64,.84,6);
      ring(180,1220,.32,.68,4);

      // Long, sharp radial rays make the impact read as a burst, not a quiet ripple.
      const rayQ=clamp((t-impactAt-5)/620);
      if(rayQ>0&&t<impactAt+650){
        const rayFade=1-rayQ;
        c.save();c.globalCompositeOperation='lighter';
        for(let i=0;i<32;i++){
          const a=i*Math.PI*2/32-.12;
          const inner=18+easeOut(rayQ)*Math.min(w,h)*.07;
          const outer=inner+easeOut(rayQ)*(34+(i%5)*18);
          c.globalAlpha=fade*rayFade*(i%4===0?.9:.48);
          c.strokeStyle=i%4===0?'#fff8e7':'#ffc66d';
          c.lineWidth=i%4===0?3:1.5;
          c.beginPath();c.moveTo(w*.5+Math.cos(a)*inner,h*.51+Math.sin(a)*inner);
          c.lineTo(w*.5+Math.cos(a)*outer,h*.51+Math.sin(a)*outer);c.stroke();
        }
        c.restore();
      }

      // Full-length diagonal glass break: the entire lower-left to upper-right slash fractures.
      const fractureAge=t-impactAt-28;
      if(fractureAge>0&&fractureAge<1550){
        const q=clamp(fractureAge/1550), fadeCrack=(1-q)*fade;
        const ux=dx/len, uy=dy/len, px=-uy, py=ux;
        const flash=clamp(1-fractureAge/190);
        c.save();c.globalCompositeOperation='screen';
        // A bright fracture seam follows the complete slash, not a single center point.
        c.globalAlpha=fade*(.72+flash*.28);
        c.lineCap='round';c.lineJoin='round';
        c.strokeStyle='#fff8e6';c.lineWidth=2.2+flash*3;
        c.shadowColor='#fff0c8';c.shadowBlur=14+flash*18;
        c.beginPath();c.moveTo(p0.x,p0.y);c.lineTo(p1.x,p1.y);c.stroke();
        // Repeated fracture origins run along the whole diagonal blade path.
        for(let i=0;i<19;i++){
          const u=.035+i*.051;
          const base=point(u), jitter=Math.sin(i*7.31)*Math.min(w,h)*.009;
          const ox=base.x+px*jitter, oy=base.y+py*jitter;
          const spread=Math.min(w,h)*(.075+(i%4)*.022);
          const branchCount=3+(i%3);
          for(let k=0;k<branchCount;k++){
            const side=k%2?1:-1;
            const along=(Math.sin(i*5.7+k*3.1))*.075;
            const reach=spread*(.58+(k%3)*.24);
            const bend=Math.sin(i*2.9+k*8.7)*spread*.22;
            const ex=ox+px*side*reach+ux*(along*len+bend);
            const ey=oy+py*side*reach+uy*(along*len+bend);
            c.globalAlpha=fadeCrack*(.82-(k%3)*.13);
            c.strokeStyle=(i+k)%5===0?'#ffffff':'#ffe8bd';
            c.lineWidth=(i+k)%5===0?2.1:1.15;
            c.shadowBlur=8;
            c.beginPath();c.moveTo(ox,oy);
            c.lineTo(ox+px*side*reach*.48+ux*bend*.35,oy+py*side*reach*.48+uy*bend*.35);
            c.lineTo(ex,ey);c.stroke();
            // Fine secondary branches make each fracture look like broken glass.
            const branchU=.42+(k%2)*.2;
            const bx=ox+(ex-ox)*branchU, by=oy+(ey-oy)*branchU;
            const sign=(k%2)?-1:1, bl=spread*.22;
            c.globalAlpha=fadeCrack*.58;c.lineWidth=.85;
            c.beginPath();c.moveTo(bx,by);
            c.lineTo(bx+ux*bl*.55+px*sign*bl*.45,by+uy*bl*.55+py*sign*bl*.45);
            c.stroke();
          }
          // Tiny bright nodes mark where the slash has split the glass.
          c.globalAlpha=fade*(1-q)*(.35+(i%3)*.12);
          c.fillStyle='#fff7df';c.beginPath();c.arc(ox,oy,1.3+(i%3)*.55,0,Math.PI*2);c.fill();
        }
        // Narrow glass splinters peel away from several points along the slash.
        for(let i=0;i<17;i++){
          const u=.06+i*.054, base=point(u), side=i%2?1:-1;
          const drift=(18+q*q*(38+(i%4)*16))*side;
          const alongDrift=Math.sin(i*4.1)*q*15;
          const x=base.x+px*drift+ux*alongDrift;
          const y=base.y+py*drift+uy*alongDrift;
          const size=5+(i%4)*3;
          c.save();c.translate(x,y);c.rotate(Math.atan2(uy,ux)+side*(.5+q*.8));
          c.globalAlpha=fade*(1-q)*.48;
          c.fillStyle=i%3===0?'rgba(255,255,255,.25)':'rgba(255,218,150,.16)';
          c.strokeStyle='rgba(255,248,225,.82)';c.lineWidth=1;
          c.beginPath();c.moveTo(-size,-size*.45);c.lineTo(size*1.5,-size*.18);
          c.lineTo(size*.15,size*1.2);c.closePath();c.fill();c.stroke();
          c.restore();
        }
        c.restore();
      }

      // Bright fragments are thrown away from the cut at the instant of impact.
      if(t>impactAt&&t<impactAt+1050){
        const age=clamp((t-impactAt)/1050);
        c.save();c.globalCompositeOperation='lighter';
        for(let i=0;i<54;i++){
          const q=(i*.61803398875)%1, base=point(q);
          const side=i%2?1:-1, speed=24+(i%7)*11;
          const travel=age*speed, along=(i%9-4)*age*8;
          const x=base.x+nx*side*travel+dx/len*along;
          const y=base.y+ny*side*travel+dy/len*along;
          c.globalAlpha=fade*(1-age)*(.42+(i%4)*.15);
          c.fillStyle=i%5===0?'#ffffff':(i%2?'#fff0c5':'#ffb84e');
          c.save();c.translate(x,y);c.rotate(Math.atan2(dy,dx)+(i%3-.8)*.75);
          c.fillRect(-1.5,-(3+i%5),3,8+i%7);c.restore();
        }
        c.restore();
      }

      // The cut leaves a faint diagonal seam for a moment, then the screen clears.
      const seam=clamp(1-(t-800)/900)*clamp((t-650)/100);
      if(seam>0){
        c.save();c.globalCompositeOperation='screen';c.globalAlpha=fade*seam*.2;
        c.strokeStyle='#ffe8b4';c.lineWidth=2;c.shadowColor='#ffcf7b';c.shadowBlur=18;
        c.beginPath();c.moveTo(p0.x,p0.y);c.quadraticCurveTo(control.x,control.y,p1.x,p1.y);c.stroke();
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
    removeEventListener('resize',s.resize);
    document.removeEventListener('visibilitychange',s.visibility);
    const overlay=document.getElementById('winOverlay');
    if(overlay)overlay.classList.remove('hasNexusCanvasVFX','nexusSlashImpact');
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
    const s={...made,id,random:rng(hash(options&&options.eventId)),startedAt:now,raf:0,lowPower:false,frames:0,fpsAt:now,reduced,impactTriggered:false,shakeTimer:0};
    resize(s);
    const staticFrame=id==='ron_dragon'?900:1400;
    s.resize=()=>{resize(s);if(reduced)draw(s,staticFrame);};
    s.visibility=()=>{
      if(document.hidden){if(s.raf)cancelAnimationFrame(s.raf);s.raf=0;s.hiddenAt=s.hiddenAt||performance.now();}
      else if(s.hiddenAt){s.startedAt+=performance.now()-s.hiddenAt;s.hiddenAt=0;if(!reduced&&!s.raf)s.raf=requestAnimationFrame(frame);}
    };
    addEventListener('resize',s.resize,{passive:true});
    document.addEventListener('visibilitychange',s.visibility);
    active=s;overlay.classList.add('hasNexusCanvasVFX');
    if(reduced){draw(s,staticFrame);s.timer=setTimeout(stop,DURATION);}
    else s.raf=requestAnimationFrame(frame);
    return true;
  }
  function getState(){if(!active)return null;const now=performance.now();const hidden=active.hiddenAt?now-active.hiddenAt:0;return{effectId:active.id,elapsed:Math.max(0,now-active.startedAt-hidden)};}
  window.NexusRonVFX=Object.freeze({play,stop,skip:stop,getState});
})();

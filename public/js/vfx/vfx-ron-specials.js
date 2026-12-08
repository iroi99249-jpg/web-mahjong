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
    return {x:(r.left+r.right)*.5-o.left,y:(r.top+r.bottom)*.5-o.top,w:r.right-r.left,h:r.bottom-r.top};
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
      // NEXUS SLASH: the strike crosses the screen and shatters the actual winning tile.
      const clamp=(v,min=0,max=1)=>Math.max(min,Math.min(max,v));
      const easeOut=q=>1-Math.pow(1-q,3);
      const impactAt=430,cutStart=280,cutEnd=400,trailEnd=940;
      const target=s.handTarget||{x:w*.5,y:h*.51,w:w*.76,h:48};
      const hitX=target.x,hitY=target.y;
      const p0={x:-w*.06,y:h*.79},p1={x:w*1.06,y:h*.22};
      const control={x:2*hitX-(p0.x+p1.x)*.5,y:2*hitY-(p0.y+p1.y)*.5};
      const dx=p1.x-p0.x,dy=p1.y-p0.y,len=Math.hypot(dx,dy)||1;
      const nx=-dy/len,ny=dx/len;
      const progress=easeOut(clamp((t-cutStart)/(cutEnd-cutStart)));
      const tail=clamp(1-(t-cutEnd)/(trailEnd-cutEnd));
      const bladeAlpha=fade*clamp((t-cutStart)/22)*tail;
      const point=q=>{const z=1-q;return{x:z*z*p0.x+2*z*q*control.x+q*q*p1.x,y:z*z*p0.y+2*z*q*control.y+q*q*p1.y};};
      const stroke=(width,color,alpha,blur,offset=0)=>{
        if(alpha<=.001||progress<=0)return;
        const a=point(0),b=point(progress),m=point(progress*.5);
        c.save();c.globalCompositeOperation='lighter';c.globalAlpha=alpha;
        c.lineCap='round';c.lineJoin='round';c.lineWidth=width;c.strokeStyle=color;
        c.shadowColor='#fff0c8';c.shadowBlur=blur;
        c.beginPath();c.moveTo(a.x+nx*offset,a.y+ny*offset);
        c.quadraticCurveTo(m.x+nx*offset,m.y+ny*offset,b.x+nx*offset,b.y+ny*offset);
        c.stroke();c.restore();
      };

      // Brief anticipation before a fast, full-screen slash.
      const anticipation=clamp((t-70)/180)*(1-clamp((t-450)/180));
      c.save();c.globalCompositeOperation='source-over';
      c.globalAlpha=fade*.38*anticipation;c.fillStyle='#02050a';c.fillRect(0,0,w,h);c.restore();

      const blade=c.createLinearGradient(p0.x,p0.y,p1.x,p1.y);
      blade.addColorStop(0,'rgba(255,178,72,.08)');
      blade.addColorStop(.16,'rgba(255,190,88,.92)');
      blade.addColorStop(.5,'rgba(255,255,239,1)');
      blade.addColorStop(.84,'rgba(255,198,103,.96)');
      blade.addColorStop(1,'rgba(255,178,72,.08)');
      stroke(34,blade,bladeAlpha*.34,36);
      stroke(17,'#ffbd5c',bladeAlpha*.62,21);
      stroke(8,'#fff0c5',bladeAlpha,11);
      stroke(3.5,'#ffffff',bladeAlpha,4);
      stroke(1.5,'#ffffff',bladeAlpha,2);

      // Full-screen flash is anchored at the winning tile, not at the screen center.
      const hit=clamp(1-Math.abs(t-impactAt)/125);
      if(hit>0){
        c.save();c.globalCompositeOperation='screen';
        c.globalAlpha=fade*hit*.28;c.fillStyle='#fff5df';c.fillRect(0,0,w,h);
        const g=c.createRadialGradient(hitX,hitY,0,hitX,hitY,Math.max(w,h)*.52);
        g.addColorStop(0,'rgba(255,255,245,.98)');
        g.addColorStop(.14,'rgba(255,218,143,.65)');
        g.addColorStop(.42,'rgba(255,164,66,.14)');
        g.addColorStop(1,'rgba(255,255,255,0)');
        c.globalAlpha=fade*hit*.9;c.fillStyle=g;c.fillRect(0,0,w,h);
        c.restore();
      }

      // Small shock rings radiate from the winning tile.
      const ring=(delay,duration,alpha,scale)=>{
        const q=clamp((t-impactAt-delay)/duration);
        if(t<impactAt+delay||q>=1)return;
        const e=easeOut(q),rx=4+e*Math.min(w*.28,Math.max(30,target.w*4.8))*scale;
        const ry=3+e*Math.min(h*.11,Math.max(26,target.h*1.9))*scale;
        c.save();c.globalCompositeOperation='lighter';c.globalAlpha=fade*(1-q)*alpha;
        c.strokeStyle='#fff0c8';c.lineWidth=4*(1-q)+1;
        c.shadowColor='#ffbd61';c.shadowBlur=17*(1-q);
        c.beginPath();c.ellipse(hitX,hitY,rx,ry,-.08,0,Math.PI*2);c.stroke();c.restore();
      };
      ring(0,520,.72,1);
      ring(80,640,.38,.78);

      // A neat, rounded glass pane wraps only the visible tiles (not the full hand container).
      if(s.handEl&&t>=120&&t<1180){
        const tileW=Math.max(28,target.w),tileH=Math.max(38,target.h);
        const padX=Math.max(7,Math.min(12,tileH*.22)),padY=Math.max(6,tileH*.16);
        const rw=tileW+padX*2,rh=tileH+padY*2;
        const rx=hitX-rw*.5,ry=hitY-rh*.5,rad=Math.min(9,rh*.18);
        const crackQ=clamp((t-(impactAt-82))/185);
        const paneFade=clamp(1-(t-impactAt-40)/430);
        const paneAlpha=fade*paneFade;

        c.save();c.globalCompositeOperation='source-over';
        // Thin translucent glass lets the actual tile faces remain visible beneath it.
        c.beginPath();
        c.moveTo(rx+rad,ry);c.lineTo(rx+rw-rad,ry);c.quadraticCurveTo(rx+rw,ry,rx+rw,ry+rad);
        c.lineTo(rx+rw,ry+rh-rad);c.quadraticCurveTo(rx+rw,ry+rh,rx+rw-rad,ry+rh);
        c.lineTo(rx+rad,ry+rh);c.quadraticCurveTo(rx,ry+rh,rx,ry+rh-rad);
        c.lineTo(rx,ry+rad);c.quadraticCurveTo(rx,ry,rx+rad,ry);c.closePath();
        const glass=c.createLinearGradient(rx,ry,rx+rw,ry+rh);
        glass.addColorStop(0,'rgba(220,239,245,.15)');
        glass.addColorStop(.48,'rgba(95,124,143,.20)');
        glass.addColorStop(1,'rgba(237,211,163,.13)');
        c.globalAlpha=paneAlpha;c.fillStyle=glass;c.fill();
        c.strokeStyle='rgba(255,247,226,.72)';c.lineWidth=1.1;
        c.shadowColor='rgba(255,236,195,.45)';c.shadowBlur=7;c.stroke();
        c.shadowBlur=0;

        // Confine every fracture and shard to the rounded glass pane.
        c.save();
        c.beginPath();
        c.moveTo(rx+rad,ry);c.lineTo(rx+rw-rad,ry);c.quadraticCurveTo(rx+rw,ry,rx+rw,ry+rad);
        c.lineTo(rx+rw,ry+rh-rad);c.quadraticCurveTo(rx+rw,ry+rh,rx+rw-rad,ry+rh);
        c.lineTo(rx+rad,ry+rh);c.quadraticCurveTo(rx,ry+rh,rx,ry+rh-rad);
        c.lineTo(rx,ry+rad);c.quadraticCurveTo(rx,ry,rx+rad,ry);c.closePath();c.clip();

        // Main bottom-left to top-right cut.
        const x0=rx+3,y0=ry+rh-3,x1=rx+rw-3,y1=ry+3;
        const seamProgress=clamp((t-(impactAt-95))/150);
        c.globalAlpha=paneAlpha*(.45+crackQ*.5);
        c.strokeStyle='#fffdf3';c.lineWidth=1.8;c.shadowColor='#ffffff';c.shadowBlur=7;
        c.beginPath();c.moveTo(x0,y0);c.lineTo(x0+(x1-x0)*seamProgress,y0+(y1-y0)*seamProgress);c.stroke();

        // Eight deliberate Y-shaped fractures distributed along the seam.
        for(let i=0;i<8;i++){
          const u=.09+i*.117,ox=x0+(x1-x0)*u,oy=y0+(y1-y0)*u;
          const side=i%2?1:-1;
          const reach=Math.min(rh*.78,rw*.075)*(1+(i%3)*.18)*crackQ;
          const bend=(i%2?1:-1)*Math.min(5,rh*.12);
          c.globalAlpha=paneAlpha*(.68+(i%3)*.08)*crackQ;
          c.strokeStyle=(i===3||i===4)?'#ffffff':'rgba(255,243,216,.94)';
          c.lineWidth=(i===3||i===4)?1.65:1.05;c.shadowBlur=5;
          c.beginPath();c.moveTo(ox,oy);
          c.lineTo(ox+side*reach*.48+bend,oy-side*reach*.48);
          c.lineTo(ox+side*reach,oy-side*reach*.82);c.stroke();
          c.globalAlpha*=.72;c.lineWidth=.72;
          c.beginPath();c.moveTo(ox+side*reach*.48+bend,oy-side*reach*.48);
          c.lineTo(ox+side*reach*.28+bend*1.5,oy-side*reach*.76);c.stroke();
        }

        // Compact impact star around the center tiles.
        const starX=rx+rw*.53,starY=ry+rh*.47,starFade=clamp((t-impactAt+35)/95);
        c.globalAlpha=paneAlpha*starFade*.95;c.strokeStyle='#fffefa';c.lineWidth=1.2;c.shadowBlur=10;
        for(let i=0;i<6;i++){
          const ang=i*Math.PI/3,reach=Math.min(rh*.42,13);
          c.beginPath();c.moveTo(starX-Math.cos(ang)*reach*.25,starY-Math.sin(ang)*reach*.25);
          c.lineTo(starX+Math.cos(ang)*reach,starY+Math.sin(ang)*reach);c.stroke();
        }
        c.restore();

        // A handful of small shards lift off the hand row without filling the whole screen.
        const shardQ=clamp((t-impactAt-24)/350);
        if(shardQ>0){
          for(let i=0;i<7;i++){
            const u=.12+i*.125;
            const x=rx+rw*u+(i%2?1:-1)*shardQ*(7+(i%3)*5);
            const y=ry+rh*(i%2?.28:.72)-shardQ*(8+(i%4)*5);
            const size=3.5+(i%3)*1.5;
            c.save();c.translate(x,y);c.rotate((i-3)*.24+shardQ*(i%2?-.8:.8));
            c.globalAlpha=paneAlpha*(1-shardQ)*.52;
            c.fillStyle='rgba(232,241,242,.20)';c.strokeStyle='rgba(255,250,231,.8)';c.lineWidth=.8;
            c.beginPath();c.moveTo(-size,-size*.45);c.lineTo(size*1.2,-size*.1);
            c.lineTo(size*.12,size*1.1);c.closePath();c.fill();c.stroke();c.restore();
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

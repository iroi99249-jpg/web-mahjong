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
  function draw(s,t) {
    const {ctx:c,w,h,id,random:r}=s, p=palette(id), cx=w*.5, cy=h*.53;
    c.clearRect(0,0,w,h); c.save(); c.globalCompositeOperation='lighter';
    const fade=Math.min(1,t/250)*Math.min(1,(DURATION-t)/650);
    if (id==='ron_dragon') {
      // NEXUS SLASH: a full-viewport diagonal cut hits the winning hand,
      // then a center-out fracture wave runs across every visible tile.
      const clamp=(v,min=0,max=1)=>Math.max(min,Math.min(max,v));
      const easeOut=q=>1-Math.pow(1-q,3);
      const impactAt=430,cutStart=300,cutEnd=390,trailEnd=790;
      const target=s.handTarget||{left:w*.08,right:w*.92,top:h*.5-18,bottom:h*.5+18,x:w*.5,y:h*.5,w:w*.84,h:36,tiles:[]};
      const {left,right,top,bottom,x:hitX,y:hitY}=target;

      // A true lower-left to upper-right slash through the center of the hand.
      const angle=-Math.PI*.25,ux=Math.cos(angle),uy=Math.sin(angle);
      const span=Math.max(w,h)*.78;
      const p0={x:hitX-ux*span,y:hitY-uy*span};
      const p1={x:hitX+ux*span,y:hitY+uy*span};
      const dx=p1.x-p0.x,dy=p1.y-p0.y,len=Math.hypot(dx,dy)||1;
      const nx=-dy/len,ny=dx/len;
      const progress=easeOut(clamp((t-cutStart)/(cutEnd-cutStart)));
      const tail=clamp(1-(t-cutEnd)/(trailEnd-cutEnd));
      const bladeAlpha=fade*clamp((t-cutStart)/16)*tail;
      const point=q=>({x:p0.x+dx*q,y:p0.y+dy*q});
      const stroke=(width,color,alpha,blur,offset=0)=>{
        if(alpha<=.001||progress<=0)return;
        const end=point(progress);
        c.save();c.globalCompositeOperation='lighter';c.globalAlpha=alpha;
        c.lineCap='round';c.lineJoin='round';c.lineWidth=width;
        c.strokeStyle=color;c.shadowColor='#fff0c8';c.shadowBlur=blur;
        c.beginPath();c.moveTo(p0.x+nx*offset,p0.y+ny*offset);
        c.lineTo(end.x+nx*offset,end.y+ny*offset);c.stroke();c.restore();
      };

      // Brief anticipation gathers light around the hand, while the tiles stay visible.
      const anticipation=clamp((t-90)/170)*(1-clamp((t-420)/125));
      if(anticipation>0){
        c.save();c.globalAlpha=fade*anticipation*.2;
        const g=c.createRadialGradient(hitX,hitY,0,hitX,hitY,Math.max(target.w*.54,90));
        g.addColorStop(0,'rgba(255,220,153,.3)');
        g.addColorStop(1,'rgba(255,220,153,0)');
        c.fillStyle=g;c.fillRect(left-70,top-65,target.w+140,target.h+130);c.restore();
      }

      // Broad gold wake, hot core and a crisp white cutting edge.
      const blade=c.createLinearGradient(p0.x,p0.y,p1.x,p1.y);
      blade.addColorStop(0,'rgba(255,172,63,0)');
      blade.addColorStop(.18,'rgba(255,189,83,.94)');
      blade.addColorStop(.48,'rgba(255,255,244,1)');
      blade.addColorStop(.82,'rgba(255,190,79,.94)');
      blade.addColorStop(1,'rgba(255,172,63,0)');
      stroke(54,blade,bladeAlpha*.25,54);
      stroke(25,'#ffb94f',bladeAlpha*.58,30);
      stroke(10,'#fff0c5',bladeAlpha,15);
      stroke(3.5,'#ffffff',bladeAlpha,5);
      stroke(1.2,'#ffffff',bladeAlpha*.95,2,-3);
      stroke(8,'rgba(255,218,145,.72)',bladeAlpha*.28,15,11);

      // A very short impact flash, centered on the actual hand rather than the whole page.
      const hit=clamp(1-Math.abs(t-impactAt)/82);
      if(hit>0){
        c.save();c.globalCompositeOperation='screen';
        const radius=Math.max(target.w*.52,target.h*4,76);
        const flash=c.createRadialGradient(hitX,hitY,0,hitX,hitY,radius);
        flash.addColorStop(0,'rgba(255,255,246,.92)');
        flash.addColorStop(.2,'rgba(255,216,139,.5)');
        flash.addColorStop(1,'rgba(255,255,255,0)');
        c.globalAlpha=fade*hit*.85;c.fillStyle=flash;
        c.fillRect(left-radius,top-radius,target.w+radius*2,target.h+radius*2);
        // A compact impact cross adds a sharp hit point without a decorative ring.
        c.globalAlpha=fade*hit*.72;c.strokeStyle='#fff7df';c.lineWidth=2.2;
        c.beginPath();c.moveTo(hitX-18,hitY);c.lineTo(hitX+18,hitY);
        c.moveTo(hitX,hitY-12);c.lineTo(hitX,hitY+12);c.stroke();
        c.restore();
      }

      // Fracture wave starts at the struck center tile and jumps outward to both ends.
      const crackAge=t-impactAt;
      const tileRects=target.tiles||[];
      const centerIndex=(tileRects.length-1)*.5;
      for(let i=0;i<tileRects.length;i++){
        const tile=tileRects[i];
        const distance=Math.abs(i-centerIndex);
        const local=crackAge-18-distance*17;
        if(local<-38||local>650)continue;
        const appear=clamp((local+38)/64);
        const fadeOut=clamp(1-Math.max(0,local-240)/390);
        const alpha=fade*appear*fadeOut;
        if(alpha<=.004)continue;

        const inset=1.1,tx=tile.left+inset,ty=tile.top+inset;
        const tw=Math.max(4,tile.w-inset*2),th=Math.max(4,tile.h-inset*2);
        const rowQ=tileRects.length>1?i/(tileRects.length-1):.5;
        const cx=tx+tw*(.49+((i%3)-1)*.018);
        const cy=ty+th*(.78-rowQ*.56);
        const topY=ty+1,bottomY=ty+th-1,leftX=tx+1,rightX=tx+tw-1;

        c.save();c.beginPath();c.rect(tx,ty,tw,th);c.clip();
        c.globalCompositeOperation='screen';

        // A jagged diagonal fracture crosses each tile face.
        c.globalAlpha=alpha*.98;c.strokeStyle='#fffdf1';c.lineWidth=1.7;
        c.shadowColor='#ffe5ae';c.shadowBlur=6;
        c.beginPath();
        c.moveTo(leftX,clamp(cy+th*.17,topY,bottomY));
        c.lineTo(tx+tw*.29,clamp(cy+th*.075,topY,bottomY));
        c.lineTo(cx,cy);
        c.lineTo(tx+tw*.70,clamp(cy-th*.065,topY,bottomY));
        c.lineTo(rightX,clamp(cy-th*.17,topY,bottomY));
        c.stroke();

        // Two sharp forks connect the slash to opposite tile edges.
        c.globalAlpha=alpha*.86;c.strokeStyle='rgba(255,239,205,.98)';c.lineWidth=1.05;
        c.beginPath();c.moveTo(cx,cy);
        c.lineTo(cx-tw*.16,cy-th*.18);
        c.lineTo(cx-tw*.27,topY);c.stroke();
        c.beginPath();c.moveTo(cx,cy);
        c.lineTo(cx+tw*.16,cy+th*.17);
        c.lineTo(cx+tw*.29,bottomY);c.stroke();

        // Hairline after-cracks add detail only around the impact point.
        c.globalAlpha=alpha*.55;c.lineWidth=.65;
        c.beginPath();c.moveTo(cx-tw*.16,cy-th*.18);
        c.lineTo(cx-tw*.27,cy-th*.29);
        c.moveTo(cx+tw*.16,cy+th*.17);
        c.lineTo(cx+tw*.24,cy+th*.29);c.stroke();

        // A tiny ceramic glint marks the moment the fracture reaches this tile.
        const spark=clamp(1-Math.abs(local-22)/42);
        if(spark>0){
          c.globalAlpha=alpha*spark;c.fillStyle='#fff9e7';
          c.shadowBlur=9;c.beginPath();c.arc(cx,cy,1.2+spark*1.8,0,Math.PI*2);c.fill();
        }
        c.restore();
      }

      // Three small chips jump from the center and neighboring tiles.
      const shardAge=crackAge-70;
      if(shardAge>0&&shardAge<340&&tileRects.length){
        const q=clamp(shardAge/340);
        for(let k=0;k<3;k++){
          const idx=Math.max(0,Math.min(tileRects.length-1,Math.round(centerIndex+(k-1)*2.1)));
          const tile=tileRects[idx],rowQ=tileRects.length>1?idx/(tileRects.length-1):.5;
          const x=tile.x+tile.w*.5,y=tile.top+tile.h*(.78-rowQ*.56);
          const dir=k===1?-1:1,dist=q*(9+k*3),size=3.2+(k%2)*1.4;
          c.save();c.translate(x+nx*dir*dist,y+ny*dir*dist);
          c.rotate(angle+dir*.85);c.globalAlpha=fade*(1-q)*.72;
          c.fillStyle='rgba(239,245,247,.3)';c.strokeStyle='rgba(255,250,231,.95)';c.lineWidth=.9;
          c.beginPath();c.moveTo(-size,-size*.55);c.lineTo(size*1.55,-size*.08);
          c.lineTo(size*.12,size*1.3);c.closePath();c.fill();c.stroke();c.restore();
        }
      }

      // A thin diagonal afterimage fades quickly so the tiles remain readable.
      const afterglow=clamp(1-(t-470)/250);
      if(afterglow>0){
        c.save();c.globalCompositeOperation='lighter';c.globalAlpha=fade*afterglow*.24;
        c.strokeStyle='#ffe2ac';c.lineWidth=1.2;c.shadowColor='#ffd27e';c.shadowBlur=8;
        c.beginPath();c.moveTo(p0.x,p0.y);c.lineTo(p1.x,p1.y);c.stroke();c.restore();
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
    if(s.handEl)s.handEl.classList.remove('nexusHandObscured','nexusHandRevealed','nexusHandHit');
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
    if(s.handEl){s.handEl.classList.remove('nexusHandHit');void s.handEl.offsetWidth;s.handEl.classList.add('nexusHandHit');}
    s.shakeTimer=setTimeout(()=>{
      if(body)body.classList.remove('nexusSlashHit');
      if(overlay)overlay.classList.remove('nexusSlashImpact');
      if(s.handEl)s.handEl.classList.remove('nexusHandHit');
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
    const handEl=id==='ron_dragon'?overlay.querySelector('.woHand'):null;
    const s={...made,id,overlay,handEl,handTarget:null,random:rng(hash(options&&options.eventId)),startedAt:now,raf:0,lowPower:false,frames:0,fpsAt:now,reduced,impactTriggered:false,shakeTimer:0};
    resize(s);refreshHandTarget(s);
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
    if(reduced){draw(s,staticFrame);s.timer=setTimeout(stop,DURATION);}
    else s.raf=requestAnimationFrame(frame);
    return true;
  }
  function getState(){if(!active)return null;const now=performance.now();const hidden=active.hiddenAt?now-active.hiddenAt:0;return{effectId:active.id,elapsed:Math.max(0,now-active.startedAt-hidden)};}
  window.NexusRonVFX=Object.freeze({play,stop,skip:stop,getState});
})();

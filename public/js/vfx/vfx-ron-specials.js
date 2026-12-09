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
function drawHandRevealMask(state,time,ctx,width,height) {
  const hand=state.handTarget;
  if(!hand||!hand.w||!hand.h)return;
  const left=hand.left-2,right=hand.right+2,top=hand.top-2,bottom=hand.bottom+2;
  const paneW=right-left,paneH=bottom-top;
  const clamp=v=>Math.max(0,Math.min(1,v));
  const burstAt=1145,burstDuration=620;

  // Before the final break, a dark translucent glass veil keeps uncut tiles unreadable.
  if(time<burstAt){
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
    glass.addColorStop(0,"rgba(7,18,28,.88)");
    glass.addColorStop(.48,"rgba(3,12,20,.84)");
    glass.addColorStop(1,"rgba(8,20,28,.88)");
    ctx.globalAlpha=1;ctx.fillStyle=glass;ctx.fillRect(left,top,paneW,paneH);

    // Soft sheen keeps the veil reading as glass without drawing a visible rectangular frame.
    const sheen=ctx.createLinearGradient(left,top,left,bottom);
    sheen.addColorStop(0,"rgba(225,242,248,.10)");
    sheen.addColorStop(.18,"rgba(225,242,248,.025)");
    sheen.addColorStop(.82,"rgba(225,242,248,0)");
    sheen.addColorStop(1,"rgba(225,242,248,.065)");
    ctx.fillStyle=sheen;ctx.fillRect(left,top,paneW,paneH);
    ctx.restore();

    // Only the narrow cutting track is erased. Previously cut tracks remain visible;
    // the rest of the hand stays behind the glass until the final shatter.
    const centerX=(hand.left+hand.right)*.5;
    const centerY=(hand.top+hand.bottom)*.5;
    const cuts=[
      {start:[-24,height*.91],end:[width+24,height*.12],at:560,duration:105},
      {start:[width+38,centerY-hand.h*.12],end:[-38,centerY+hand.h*.12],at:755,duration:95},
      {start:[centerX+width*.035,height+34],end:[centerX-width*.035,-34],at:950,duration:90}
    ];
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
      const hitAge=time-(cut.at+cut.duration);
      const revealWidth=hitAge<0?3.5:Math.min(6.5,3.5+hitAge*.008);
      ctx.lineWidth=revealWidth;
      ctx.beginPath();ctx.moveTo(cut.start[0],cut.start[1]);ctx.lineTo(x,y);ctx.stroke();
    }
    ctx.restore();
    return;
  }

  // Final hit: the entire veil separates into eight matching glass facets.
  // Their shared edges start closed; they then drift apart and fade to reveal all tiles.
  const q=clamp((time-burstAt)/burstDuration);
  const perimeter=[
    [left,top],[left+paneW*.24,top],[left+paneW*.51,top],[left+paneW*.77,top],[right,top],
    [right,top+paneH*.5],[right,bottom],[left+paneW*.73,bottom],[left+paneW*.48,bottom],
    [left+paneW*.23,bottom],[left,bottom],[left,top+paneH*.5]
  ];
  const center=[left+paneW*.5,top+paneH*.5];
  for(let i=0;i<perimeter.length;i++){
    const p1=perimeter[i],p2=perimeter[(i+1)%perimeter.length];
    const mx=(center[0]+p1[0]+p2[0])/3;
    const my=(center[1]+p1[1]+p2[1])/3;
    const vx=mx-center[0],vy=my-center[1];
    const length=Math.hypot(vx,vy)||1;
    const push=q*(24+(i%3)*9);
    const tx=(vx/length)*push,ty=(vy/length)*push-q*3;
    const rotation=(i%2?1:-1)*q*(.08+(i%4)*.035);
    const opacity=.88*(1-clamp((q-.62)/.38));

    ctx.save();
    ctx.translate(mx+tx,my+ty);ctx.rotate(rotation);
    ctx.globalCompositeOperation="source-over";
    ctx.globalAlpha=opacity;
    ctx.fillStyle=i%2?"rgba(7,18,28,.9)":"rgba(4,13,21,.91)";
    ctx.strokeStyle="rgba(241,246,241,.92)";ctx.lineWidth=1;
    ctx.shadowColor="rgba(255,226,167,.65)";ctx.shadowBlur=5;
    ctx.beginPath();
    ctx.moveTo(center[0]-mx,center[1]-my);
    ctx.lineTo(p1[0]-mx,p1[1]-my);
    ctx.lineTo(p2[0]-mx,p2[1]-my);
    ctx.closePath();ctx.fill();ctx.stroke();
    ctx.restore();
  }
}

function drawRonMultiSlash(state,time,fade,ctx,width,height) {
  const hand=state.handTarget||{left:width*.08,right:width*.92,top:height*.5-20,bottom:height*.5+20,w:width*.84,h:40,x:width*.5,y:height*.5};
  const {left,right,top,bottom,x:cx,y:cy}=hand;
  const boxW=right-left,boxH=bottom-top;
  const clamp=v=>Math.max(0,Math.min(1,v));

  // Long, full-viewport cuts that intersect the same hand-sized glass surface.
  const cuts=[
    {name:"diagonal",start:[-24,height*.91],end:[width+24,height*.12],at:560,duration:105,hit:675,power:.82,trail:130},
    {name:"horizontal",start:[width+38,cy-boxH*.12],end:[-38,cy+boxH*.12],at:755,duration:95,hit:860,power:.98,trail:150},
    {name:"vertical",start:[cx+width*.035,height+34],end:[cx-width*.035,-34],at:950,duration:90,hit:1045,power:1.28,trail:230}
  ];

  // Three separate blades with a narrow white edge and a restrained gold wake.
  for(const cut of cuts){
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
      const layers=[[28,gradient,.2,27],[11,"#ffbd57",.62,17],[4.2,"#fff0c5",1,8],[1.5,"#ffffff",.96,3]];
      for(const [lineWidth,color,opacity,blur] of layers){
        ctx.save();ctx.globalCompositeOperation="lighter";ctx.globalAlpha=alpha*opacity;
        ctx.lineWidth=lineWidth;ctx.lineCap="round";ctx.strokeStyle=color;
        ctx.shadowColor="#fff0c8";ctx.shadowBlur=blur;
        ctx.beginPath();ctx.moveTo(cut.start[0],cut.start[1]);ctx.lineTo(x,y);ctx.stroke();ctx.restore();
      }
    }

    const flash=clamp(1-Math.abs(time-cut.hit)/58);
    if(flash>0){
      const hitX=(left+right)*.5,hitY=(top+bottom)*.5;
      ctx.save();ctx.globalCompositeOperation="screen";
      const radius=28+flash*32*cut.power;
      const glow=ctx.createRadialGradient(hitX,hitY,0,hitX,hitY,radius);
      glow.addColorStop(0,"rgba(255,255,247,.94)");
      glow.addColorStop(.28,"rgba(255,213,130,.4)");
      glow.addColorStop(1,"rgba(255,255,255,0)");
      ctx.globalAlpha=fade*flash*.78;ctx.fillStyle=glow;
      ctx.fillRect(hitX-radius,hitY-radius,radius*2,radius*2);ctx.restore();
    }
  }

  // Keep all three cut marks on one continuous glass layer above the hand row.
  // There is no individual-tile crack animation and no visible rectangular frame.
  const cracks=[
    {cut:cuts[0],hit:675,kind:"diagonal",power:.9},
    {cut:cuts[1],hit:860,kind:"horizontal",power:1},
    {cut:cuts[2],hit:1045,kind:"vertical",power:1.22}
  ];
  ctx.save();
  ctx.beginPath();ctx.rect(left-3,top-4,boxW+6,boxH+8);ctx.clip();
  for(let n=0;n<cracks.length;n++){
    const crack=cracks[n],age=time-crack.hit;
    if(age<0)continue;
    const appear=clamp(age/52);
    const alpha=fade*appear*crack.power;
    if(alpha<.004)continue;
    const x0=crack.cut.start[0],y0=crack.cut.start[1];
    const x1=crack.cut.end[0],y1=crack.cut.end[1];

    // A fine dark fracture edge gives the white crack depth.
    ctx.save();ctx.globalCompositeOperation="multiply";ctx.globalAlpha=alpha*.6;
    ctx.strokeStyle="rgba(25,25,31,.88)";ctx.lineWidth=3.1;
    ctx.lineCap="round";ctx.lineJoin="round";
    ctx.beginPath();ctx.moveTo(x0,y0);ctx.lineTo(x1,y1);ctx.stroke();
    ctx.globalCompositeOperation="screen";ctx.globalAlpha=alpha*.92;
    ctx.strokeStyle="#fff9e9";ctx.lineWidth=n===2?1.8:1.45;
    ctx.shadowColor="#fff0c8";ctx.shadowBlur=6;
    ctx.beginPath();ctx.moveTo(x0,y0);ctx.lineTo(x1,y1);ctx.stroke();

    // Branches grow from the line intersections, staying inside the hand area.
    const branchPoints=n===0
      ? [[cx-boxW*.16,cy-boxH*.18],[cx+boxW*.15,cy+boxH*.16]]
      : n===1
        ? [[left+boxW*.24,cy],[right-boxW*.24,cy]]
        : [[cx,top+boxH*.22],[cx,bottom-boxH*.22]];
    ctx.globalAlpha=alpha*.75;ctx.lineWidth=.9;ctx.shadowBlur=3;
    for(let j=0;j<branchPoints.length;j++){
      const [bx,by]=branchPoints[j],dir=j%2===0?-1:1;
      ctx.beginPath();ctx.moveTo(bx,by);
      if(n===0){
        ctx.lineTo(bx+dir*boxH*.15,by-boxH*.2);
        ctx.lineTo(bx+dir*boxH*.23,by-boxH*.28);
      }else if(n===1){
        ctx.lineTo(bx+dir*boxH*.2,by-boxH*.16);
        ctx.lineTo(bx+dir*boxH*.3,by-boxH*.22);
      }else{
        ctx.lineTo(bx+dir*boxH*.22,by+dir*boxH*.04);
        ctx.lineTo(bx+dir*boxH*.3,by+dir*boxH*.12);
      }
      ctx.stroke();
    }
    ctx.restore();
  }
  ctx.restore();


}

function draw(s,t) {
    const {ctx:c,w,h,id,random:r}=s, p=palette(id), cx=w*.5, cy=h*.53;
    c.clearRect(0,0,w,h);
    if(id==='ron_dragon')drawHandRevealMask(s,t,c,w,h);
    c.save(); c.globalCompositeOperation='lighter';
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
    if(s.handTimer)clearTimeout(s.handTimer);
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
    if(s.id==='ron_dragon'&&elapsed>=1145&&!s.shatterTriggered){
      s.shatterTriggered=true;
      if(s.handEl){
        s.handEl.classList.remove('nexusHandShatter');void s.handEl.offsetWidth;s.handEl.classList.add('nexusHandShatter');
        s.handTimer=setTimeout(()=>{if(s.handEl)s.handEl.classList.remove('nexusHandShatter');s.handTimer=0;},360);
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

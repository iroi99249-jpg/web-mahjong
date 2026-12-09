/* NEXUS MAHJONG — Preview-only VFX tester.
 * Intentionally restricted to the PR #2 Render preview hostname.
 */
(function () {
  'use strict';
  if (location.hostname !== 'web-mahjong-pr-3.onrender.com') return;

  const effects = [
    ['ron_lightning','RON','雷'],
    ['ron_issen','RON','一閃'],
    ['ron_meteor','RON','メテオ'],
    ['ron_sakura','RON','桜'],
    ['ron_wave','RON','波'],
    ['ron_eclipse','RON','日食'],
    ['tsumo_moon','TSUMO','月'],
    ['tsumo_nexus','TSUMO','NEXUS'],
    ['tsumo_rainbow','TSUMO','虹'],
    ['tsumo_flame','TSUMO','炎'],
    ['tsumo_star','TSUMO','星'],
    ['tsumo_snow','TSUMO','雪'],
    ['tsumo_gold','TSUMO','GOLD'],
    ['tsumo_forest','TSUMO','FOREST'],
    ['ron_aurora','RON','AURORA'],
    ['tsumo_galaxy','TSUMO','GALAXY']
  ];

  const trigger=document.createElement('button');
  trigger.type='button';trigger.className='nexusVfxTestTrigger';
  trigger.textContent='VFX TEST';
  trigger.setAttribute('aria-label','演出テストを開く');

  const panel=document.createElement('section');
  panel.className='nexusVfxTestPanel';
  panel.hidden=true;
  panel.setAttribute('aria-label','演出プレビュー');

  const header=document.createElement('div');header.className='nexusVfxTestHeader';
  const heading=document.createElement('strong');heading.textContent='演出プレビュー';
  const close=document.createElement('button');close.type='button';close.className='nexusVfxTestClose';close.textContent='閉じる';
  header.append(heading,close);

  const note=document.createElement('p');note.className='nexusVfxTestNote';
  note.textContent='テスト環境限定。ガチャ・所持演出・対局データは変更しません。';

  const list=document.createElement('div');list.className='nexusVfxTestList';
  let currentId=null;
  let previewTimers=[];
  function stopPreview(){
    previewTimers.forEach(clearTimeout);previewTimers=[];
    if(window.NexusVFX)window.NexusVFX.stop('tester-stop');
    if(window.NexusRonVFX)window.NexusRonVFX.stop();
    const overlay=document.getElementById('winOverlay');
    if(overlay){overlay.classList.add('woHidden');overlay.dataset.fx='';}
    currentId=null;
    window.__nexusVfxTestActive=false;
  }
  function playEffect(id,kind,label){
    stopPreview();
    const overlay=document.getElementById('winOverlay');
    const card=document.getElementById('woCard');
    if(!overlay||!card)return;
    overlay.dataset.fx=id;
    card.replaceChildren();
    const title=document.createElement('div');
    title.className='woTitle'+(kind==='TSUMO'?' tsumo':'');
    title.textContent=kind+' — '+label;

    const winner=document.createElement('div');
    winner.className='woWinner woFade';winner.id='woStage1';
    winner.textContent='東家  テストプレイヤー';

    const hand=document.createElement('div');
    hand.className='woHand woFade nexusVfxTestHand';hand.id='woStage2';
    if(id==='ron_issen'){
      const sample=['一','二','三','四','五','六','七','八','九','東','東','白','發','中'];
      sample.forEach((value,index)=>{
        const tile=document.createElement('span');
        tile.className='tile';
        tile.textContent=value;
        tile.style.cssText='display:inline-flex;align-items:center;justify-content:center;width:min(30px,6.2vw);height:min(42px,8.7vw);margin:0 .5px;border-radius:4px;background:linear-gradient(145deg,#fffdf5,#e7dcc1);color:#17242b;font-weight:900;font-size:min(16px,3.4vw);box-shadow:inset 0 -3px 0 rgba(120,100,60,.22),0 3px 5px rgba(0,0,0,.4)';
        hand.append(tile);
      });
    }

    const yaku=document.createElement('div');
    yaku.className='woYaku';
    const yakuItem=document.createElement('div');
    yakuItem.className='yk in';yakuItem.textContent='清一色  6翻';
    yaku.append(yakuItem);

    const score=document.createElement('div');
    score.className='woScoreLine woFade';score.id='woStage3';
    score.textContent='跳満  30符  18,000点';

    const points=document.createElement('div');
    points.className='woPoints woFade';points.id='woPoints';
    points.textContent='+18,000点';

    const hint=document.createElement('div');
    hint.className='nexusVfxTestHint';
    hint.textContent='画面をタップすると終了';

    card.append(title,winner,hand,yaku,score,points,hint);
    overlay.classList.remove('woHidden');
    window.__nexusVfxTestActive=true;
    currentId=id;
    let ok=false;
    if(id==='ron_lightning'&&window.NexusVFX)ok=window.NexusVFX.play({eventId:'preview-'+id,duration:4500});
    else if(window.NexusRonVFX)ok=window.NexusRonVFX.play(id,{eventId:'preview-'+id});
    if(!ok){stopPreview();card.textContent='演出を開始できませんでした。ページを再読み込みしてください。';return;}
    if(id==='ron_issen'){
      previewTimers.push(setTimeout(()=>{winner.classList.add('in');hand.classList.add('in');},520));
      previewTimers.push(setTimeout(()=>{score.classList.add('in');points.classList.add('in');},2220));
    }
  }

  for(const [id,kind,label] of effects){
    const button=document.createElement('button');
    button.type='button';button.className='nexusVfxTestItem '+(kind==='RON'?'ron':'tsumo');
    const name=document.createElement('span');name.textContent=label;
    const tag=document.createElement('small');tag.textContent=kind;
    button.append(name,tag);
    button.addEventListener('click',()=>{panel.hidden=true;playEffect(id,kind,label);});
    list.append(button);
  }

  const stop=document.createElement('button');
  stop.type='button';stop.className='nexusVfxTestStop';stop.textContent='演出を停止して閉じる';
  stop.addEventListener('click',stopPreview);
  panel.append(header,note,list,stop);
  document.body.append(trigger,panel);
  trigger.addEventListener('click',()=>{panel.hidden=!panel.hidden;});
  close.addEventListener('click',()=>{panel.hidden=true;});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'){panel.hidden=true;if(window.__nexusVfxTestActive)stopPreview();}});
  window.NexusVfxTester=Object.freeze({stop:stopPreview,play:(id)=>{const item=effects.find(x=>x[0]===id);if(item)playEffect(...item);}});
})();

import {icon} from './icons.js'
import {tyreMessage} from './casing.js'
import {touchLayout,setTouch} from './touch.js'
import {Chart} from './chart.js'
import {timeToRepair} from './incident.js'
import {clamp,sections,stageAt,STAGE,LENGTH,finishName,timeStr,roadPoint} from './route.js'
import {outlinedSpeed,dial,startAngle,sweep} from './instruments.js'
import {compass} from './navigation.js'
export {dial}
const $=id=>document.getElementById(id)
const text=(el,v)=>{if(el.textContent!==v)el.textContent=v}
const attribute=(el,key,v)=>{if(el.getAttribute(key)!==v)el.setAttribute(key,v)}

export function lengthLabel(m,imperial=false){
  const n=Math.max(0,m)
  const long=n*(imperial?1/1609.344:.001)
  if(long<.1)return imperial?Math.ceil(n*3.28084)+' ft':Math.ceil(n)+' m'
  return long.toFixed(1)+(imperial?' mi':' km')
}
const waypoint=`<svg viewBox="0 0 24 24" fill="none" class="waypoint" aria-hidden="true">
  <path d="M12 1.65 22.35 12 12 22.35 1.65 12Z" stroke="currentColor" stroke-width="2.35"/>
  <path d="M12 8.95 15.05 12 12 15.05 8.95 12Z" fill="currentColor"/>
</svg>`

// Picture the car looking forward. Keep an individual marker even if two
// tyres fail at once and the text has switched to a count.
function axleDiagram(mask,ruptured){
  let wheels=''
  for(let i=0;i<4;i++){
    const ink=ruptured&(1<<i)?'#ff6246':mask&(1<<i)?'#ffc552':'#b0bdc0'
    wheels+='<rect x="'+(i%2?17.1:.9)+'" y="'+(i<2?3.5:18.5)+'" width="4" height="8" rx="1.25" fill="'+ink+'"/>'
  }
  return '<svg class="axle" viewBox="0 0 22 30" aria-hidden="true"><path fill="none" stroke="#dce8e7" stroke-width="1.2" stroke-linejoin="round" d="M7 25.5V6Q7 2 11 2T15 6V25.5Q15 28 11 28T7 25.5ZM7.3 10H15M7.3 21H15"/>'+wheels+'</svg>'
}

export class HUD{
  constructor(onAction){
    const hud=this.root=$('hud')
    hud.innerHTML=`
      <div class="objective">
        <aside id="standing" hidden><span>Position</span><div><strong id="rank">6</strong><small id="field">/ 6</small></div></aside>
        <div class="routeUnit">
          <div class="objectiveTitle"><span id="place"></span><span class="trackRule"><i id="progress"></i></span></div>
          <div class="nextLeg">`+waypoint+`<span id="next"></span><span id="remain">4.0 km</span></div>
          <div id="partner" hidden></div>
          <div class="now" id="now" role="status"></div>
        </div>
      </div>
      <div class="corner">
        <aside id="timer" hidden>
          <span id="discipline">Time trial</span><strong id="chrono">00:00.000</strong>
          <small id="rival"></small><small id="penalty"></small>
        </aside>
        <div class="quick">
          <button class="tapCamera" data-hold="back" aria-label="Hold for rear view">`+icon('rear',18)+`</button>
          <button class="tapCamera" data-do="camera" aria-label="Change camera">`+icon('view',18)+`</button>
          <button data-do="sound" id="sound" aria-label="Toggle audio" title="Toggle audio · M"></button>
          <i></i>
          <button data-do="pause" aria-label="Pause" title="Pause · Escape">`+icon('pause',18)+`</button>
        </div>
        <div id="fps" hidden></div>
      </div>
      <div class="navigator" id="navBox" role="button" tabindex="0" title="Toggle full 24 km track map"><canvas id="map" width="448" height="448" aria-label="Route ahead"></canvas></div>
      <div id="fullMap" class="fullMap" hidden aria-label="Full track map">
        <div class="fullMapHead"><strong>PASSO SERA · 24 KM</strong><button type="button" id="closeFullMap" aria-label="Close map">×</button></div>
        <canvas id="fullMapCanvas" width="320" height="420"></canvas>
      </div>
      <div id="nitroFx" class="nitroFx" aria-hidden="true"></div>
      <div class="instruments">
        `+dial()+`
        <span id="gear">1</span>
        <span id="speed">0</span>
        <svg id="speedFace" viewBox="-78 -36 156 72" fill="none" stroke="currentColor" stroke-width="5.66" stroke-linecap="butt" stroke-linejoin="round" aria-hidden="true"></svg>
        <span id="units">km/h</span>
        <div class="assists"><span id="abs">ABS</span><span id="driveMode">Tour</span><span id="tcs">TCS</span></div>
      </div>
      <strong id="duoCount" hidden aria-live="polite"></strong>
      <div id="mpTags" hidden aria-hidden="true"></div>
      <button id="mpBar" data-do="multiplayer" hidden aria-label="Multiplayer menu"></button>
      <button id="hudSpoiler" class="hudIconCtrl wing sideLeft" data-do="spoiler" aria-label="Toggle rear wing mode" title="Rear Wing · J">`+icon('wing',22)+`<span id="wingLbl" hidden>AUTO</span></button>
      <button id="hudBoost" class="hudIconCtrl boost sideRight" type="button" aria-label="Nitro Boost" title="Nitro Boost · Shift"><i id="boostFill"></i>`+icon('nitro',24)+`</button>
      <div id="driftHud" class="driftHud" hidden aria-live="polite"><small>DRIFT</small><strong id="driftScore">0</strong></div>
      <button class="signal" id="signal" aria-live="polite" data-do="recover" hidden disabled></button>
      `+touchLayout()
    this.chart=new Chart()
    this.drawMap=compass($('map'),this.chart)
    this.redline=7850
    this.showTime=0;this.nextMap=0
    this.announce=''
    this.isTouch=matchMedia('(pointer:coarse)')
    this.wideCabin=matchMedia('(min-aspect-ratio:4/3)')
    this.mapFrame=hud.querySelector('.navigator')
    hud.querySelectorAll('button[data-do]').forEach(b=>b.onclick=()=>{onAction(b.dataset.do);b.blur()})
    const toggleMap=()=>{const fm=$('fullMap');if(fm){fm.hidden=!fm.hidden;this.nextMap=0;if(!fm.hidden)onAction('mapOpened')}}
    this.toggleFullMap=toggleMap
    this.mapFrame?.addEventListener('click',toggleMap)
    this.mapFrame?.addEventListener('keydown',e=>{if(e.code==='Enter'||e.code==='Space'){e.preventDefault();toggleMap()}})
    $('closeFullMap')?.addEventListener('click',e=>{e.stopPropagation();const fm=$('fullMap');if(fm)fm.hidden=true})
  }
  updatePrefs(p){
    $('sound').innerHTML=icon(p.muted?'muted':'volume',20)
    $('sound').setAttribute('aria-pressed',String(!p.muted))
    $('units').textContent=p.imperial?'mph':'km/h'
    $('fps').hidden=!p.fps
    $('paddles').hidden=!p.gearbox
    const wingLbl=$('wingLbl'),wingBtn=$('hudSpoiler')
    if(wingLbl)wingLbl.textContent=['AUTO','LOW','HIGH'][p.spoiler||0]
    if(wingBtn){
      wingBtn.classList.toggle('high',(p.spoiler||0)===2)
      wingBtn.classList.toggle('low',(p.spoiler||0)===1)
      wingBtn.title='Rear Wing: '+['Auto','Low Drag','High Downforce'][p.spoiler||0]+' · J'
    }
    setTouch(this.root,p)
    this.imperial=p.imperial
    this.compact=p.layout===1
    this.root.classList.toggle('compact',this.compact)
    this.root.querySelector('.instruments').hidden=p.camera===4
    this.dialVisible=p.camera!==4
    this.nextMap=0
  }
  peer(value){
    const partner=$('partner')
    text(partner,value)
    partner.hidden=!value
    if(!value)$('duoCount').hidden=true
  }
  toast(value,seconds=2){
    text($('now'),value)
    $('now').classList.add('in')
    this.showTime=performance.now()+seconds*1000
  }
  expire(now){
    if(this.showTime&&now>this.showTime){$('now').classList.remove('in');this.showTime=0}
  }
  update(s,now,fps){
    const section=stageAt(s.d)
    const dest=Math.min(LENGTH,(section+1)*STAGE)
    const v=s.kmh*(this.imperial?.621371:1)
    const racing=s.competing&&s.race
    if(this.current!==section||this.mode!==s.mode){
      this.current=section;this.mode=s.mode
      text($('place'),sections[section].name)
      text($('next'),sections[section+1]?.name||finishName)
      $('timer').hidden=!(s.racing||racing)
      $('standing').hidden=!racing
      text($('discipline'),racing?'Road race':'Time trial')
      this.root.classList.toggle('inEvent',!!(racing||s.racing))
      this.nextMap=0
    }
    this.root.classList.toggle('rolling',s.started)
    this.expire(now)
    if(now>=this.nextMap){
      // The Corsa and Falco show the route on their passenger-side
      // display. Keep the HUD map on the classic car and on narrow views
      // where the in-dash display is outside the camera's field of view.
      const onDash=!this.dialVisible&&s.carId!==2&&this.wideCabin.matches
      if(this.mapFrame.hidden!==onDash)this.mapFrame.hidden=onDash
      if(!this.compact&&!onDash)this.drawMap(s,dest)
      this.nextMap=now+48
      text($('remain'),lengthLabel(dest-s.d,this.imperial))
      $('progress').style.transform='scaleX('+clamp((s.d-section*STAGE)/STAGE,.01,1)+')'
      if(!$('fps').hidden)text($('fps'),fps>0?Math.round(fps)+' FPS':'— FPS')
    }
    if(racing){
      text($('chrono'),timeStr(s.timing))
      const first=racing.place===1,gap=first?racing.behind:racing.ahead
      text($('rank'),String(racing.place))
      text($('field'),'/ '+racing.total)
      $('rival').classList.toggle('ahead',first)
      text($('rival'),s.started&&gap!=null?(first?'Lead  ':'Next  ')+lengthLabel(gap,this.imperial):'')
      text($('penalty'),'')
    }else if(s.racing){
      text($('chrono'),timeStr(s.timing))
      const target=s.rival,delta=target?.delta??0
      const lead=delta<-.0049
      $('rival').classList.toggle('ahead',lead)
      text($('rival'),target?target.label+'   '+(s.started?(lead?'−':'+')+Math.abs(delta).toFixed(2):timeStr(target.target)):'')
      text($('penalty'),s.penalty?'+'+s.penalty+' s':'')
    }
    if(this.redline!==s.maxRPM){
      this.redline=s.maxRPM
      this.root.querySelector('.rpm').outerHTML=dial(s.maxRPM)
    }
    if(this.dialVisible){
      const rpm=clamp(s.rpm/(1000*Math.ceil(s.maxRPM/1000)),0,1)
      if(!this.compact){
        attribute($('needle'),'transform','rotate('+(startAngle+sweep*rpm).toFixed(3)+' 132 132)')
        attribute($('rpmPath'),'stroke-dasharray',(rpm*100).toFixed(4)+' 100')
        attribute($('rpmPath'),'stroke',s.rpm>.89*s.maxRPM?'#ff634a':'#fff')
      }
      const n=Math.round(v)
      if(n!==this.lastSpeed){
        this.lastSpeed=n
        text($('speed'),String(n))
        $('speedFace').innerHTML=outlinedSpeed(n)
      }
      const manual=s.manual&&!s.autopilot&&s.gear>0
      text($('gear'),s.gear<0?'R':manual?'M'+s.gear:String(s.gear))
      $('gear').classList.toggle('sequential',manual)
      $('gear').classList.toggle('shiftReady',manual&&s.rpm>s.maxRPM*.92)
      text($('driveMode'),s.autopilot?'Cruise':s.assist)
      $('tcs').classList.toggle('active',s.tcs>.14)
      $('abs').classList.toggle('active',s.abs>.14)
    }
    const fade=Math.max(s.ride?.frontFade??0,s.ride?.rearFade??0)
    this.hot=fade>(this.hot?.054:.124)
    const tyre=tyreMessage(s)
    const anyDamage=!!(s.wrecked||s.damage>.02||s.bodyWear>.02||s.alignment||s.engineDamage>.04||s.tyreDamage?.some(w=>w>.06))
    const mechanical=!!(tyre||s.engineDamage>.27||s.tyreDamage?.some(w=>w>.38)||anyDamage)
    const touch=this.isTouch.matches
    const repair=!!(s.wrecked||tyre||mechanical)
    const boostFill=$('boostFill')
    if(boostFill)boostFill.style.transform='scaleY('+clamp(s.boostCharge??1,0,1).toFixed(3)+')'
    const boostBtn=$('hudBoost')
    if(boostBtn)boostBtn.classList.toggle('firing',!!s.boostActive)
    const dHud=$('driftHud'),dScore=$('driftScore')
    if(dHud&&dScore){
      const showDrift=(s.driftPts||0)>=15
      dHud.hidden=!showDrift
      if(showDrift)dScore.textContent='+'+Math.floor(s.driftPts)
    }
    this.root.classList.toggle('nitroOn',!!s.boostActive)
    const fm=$('fullMap')
    if(fm&&!fm.hidden&&now>=this.nextMap-48)this.drawFullTrackMap(s)
    const note=s.wrecked?'Recovering in '+Math.max(1,Math.ceil(timeToRepair(s)))+' s':
      tyre||(this.hot?'Brake temperature high':s.engineDamage>.27?'Engine damage':s.tyreDamage?.some(w=>w>.38)?'Wheel damage':anyDamage?'Bodywork damaged':'')
    let mask=s.ride?.burstMask||0
    if(note)for(let i=0;i<4;i++)if(s.tyreDamage?.[i]>.38||s.ride?.wheels[i]?.pressure<.81)mask|=1<<i
    const burst=s.ride?.burstMask||0
    const key=note?note+','+mask+','+burst+','+touch:''
    if(key!==this.announce){
      this.announce=key
      const el=$('signal')
      el.hidden=!note
      el.disabled=!repair
      if(!note){el.textContent='';el.removeAttribute('aria-label');return}
      // Only fixed HUD copy and locally computed numerical values are drawn.
      const mark=mask?axleDiagram(mask,burst):icon(this.hot&&!repair?'brake':'car',22)
      const hint=touch?'Tap to repair':'Press R to repair'
      el.setAttribute('aria-label',note+(repair?'. '+hint:''))
      el.classList.toggle('severe',!!burst||s.wrecked)
      el.innerHTML=mark+'<span><b>'+note+'</b>'+(repair?'<small>'+hint+'</small>':'')+'</span>'
    }
  }
  drawFullTrackMap(s){
    const c=$('fullMapCanvas')
    if(!c)return
    const ctx=c.getContext('2d')
    if(!ctx)return
    const w=c.width,h=c.height,pad=24
    if(!this._trackCache){
      const pts=120
      const xs=[],zs=[]
      let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity
      for(let i=0;i<=pts;i++){
        const p=roadPoint(i/pts*LENGTH)
        xs.push(p.x);zs.push(p.z)
        if(p.x<minX)minX=p.x;if(p.x>maxX)maxX=p.x
        if(p.z<minZ)minZ=p.z;if(p.z>maxZ)maxZ=p.z
      }
      const k=Math.min((w-pad*2)/Math.max(1,maxX-minX),(h-pad*2)/Math.max(1,maxZ-minZ))
      const ox=(w-(maxX-minX)*k)/2-minX*k
      const oz=(h-(maxZ-minZ)*k)/2-minZ*k
      this._trackCache={pts,xs,zs,k,ox,oz}
    }
    const {pts,xs,zs,k,ox,oz}=this._trackCache
    ctx.clearRect(0,0,w,h)
    ctx.strokeStyle='#ffffff40'
    ctx.lineWidth=4
    ctx.lineCap='round'
    ctx.beginPath()
    for(let i=0;i<=pts;i++){
      const px=xs[i]*k+ox,py=zs[i]*k+oz
      if(i===0)ctx.moveTo(px,py);else ctx.lineTo(px,py)
    }
    ctx.stroke()
    const dotAt=(d,col,r)=>{
      const f=clamp((d/LENGTH)*pts,0,pts)
      const i0=Math.min(pts-1,Math.floor(f)),t=f-i0
      const px=(xs[i0]+(xs[i0+1]-xs[i0])*t)*k+ox
      const py=(zs[i0]+(zs[i0+1]-zs[i0])*t)*k+oz
      ctx.fillStyle=col
      ctx.beginPath();ctx.arc(px,py,r,0,Math.PI*2);ctx.fill()
    }
    if(s.traffic)for(const t of s.traffic)if(t.active)dotAt(t.d,t.sign>0?'#6ee7f7':'#ffffff88',3.5)
    dotAt(s.d,'#ffcf66',6)
  }
}

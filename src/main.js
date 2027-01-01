import {profiles,pixelBudget} from './fidelity.js'
import {showPlates} from './plates.js'
import {warmDevice,loaderProgress} from './warmup.js'
import {Journey} from './journey.js'
import {FramePacer,frameRates} from './pacing.js'
import {nextScale,resolutionPlan,WorkTimer} from './driving-resolution.js'
import {stillSamples} from './lens.js'
import {impactRate,captureImpact,wreckDuration} from './incident.js'
import {designFor,normalizedPaint} from './livery.js'
import {SectorBook} from './sectors.js'
import {Trial} from './trial.js'
import {climate} from './climate.js'
import {Renderer} from './renderer.js'
import {Drive,TICK} from './drive.js'
import {lineup,colours,paint} from './motor.js'
import {clamp,tunnelShade,sections} from './route.js'
import {Input, DEFAULT_KEYBINDS} from './input.js'
import {Progress, SPOILER_MODES, ENGINE_MODES} from './progress.js'
import {stepAero} from './thermals.js'
import {updateTraffic} from './traffic.js'
import {HUD} from './hud.js'
import {Menu} from './menu.js'
import {Duo} from './duo.js'
import {MultiplayerController} from './mp-ui.js'
import {AudioDirector,tracks} from './audio.js'

const params=new URLSearchParams(location.search)
const staging=params.get('test')==='1'
const canvas=document.getElementById('world')
const loader=document.getElementById('load')
const saveKey='strada-passo-sera-1'
function settings(){
  const p={
    sky:0,weather:0,layout:0,difficulty:0,raceMinutes:0,camera:0,car:0,assist:0,gearbox:0,spoiler:0,nitroMode:0,engineMode:1,countdown:1,npcNoRepair:false,quality:0,dynamic:true,frameLimit:0,traffic:true,hands:true,imperial:true,vibration:false,cinematic:!matchMedia('(prefers-reduced-motion: reduce)').matches,motion:!matchMedia('(prefers-reduced-motion: reduce)').matches,
    steering:0,reach:1,controlSize:1,contrast:1,leftPedals:false,keybinds:{...DEFAULT_KEYBINDS},
    muted:false,track:0,rival:0,sfx:.8,music:.38,fps:false,best:0,paints:lineup.map(c=>c.tint),designs:lineup.map(()=>designFor())
  }
  if(staging)return p
  let data
  try{data=JSON.parse(localStorage.getItem(saveKey))}catch{}
  if(!data)return p
  const caps={steering:1,reach:2,controlSize:2,contrast:2,layout:1,difficulty:3,raceMinutes:10,sky:2,weather:3,car:lineup.length-1,assist:1,gearbox:1,spoiler:2,nitroMode:1,engineMode:2,countdown:2,camera:4,quality:profiles.length-1,frameLimit:2,rival:2,track:tracks.length-1}
  for(const key in p){
    const value=data[key]
    if(typeof value==='boolean'&&typeof p[key]==='boolean')p[key]=value
    if(typeof p[key]==='number'&&Number.isFinite(value)){
      if(key==='raceMinutes')p[key]=[0,2,4,5,10].includes(Math.round(value))?Math.round(value):0
      else if(key in caps)p[key]=clamp(Math.round(value),0,caps[key])
      else p[key]=clamp(value,0,key==='best'?1e6:1)
    }
  }
  if(data.keybinds&&typeof data.keybinds==='object'){
    for(const k in DEFAULT_KEYBINDS){
      if(typeof data.keybinds[k]==='string'&&data.keybinds[k].length<=20)p.keybinds[k]=data.keybinds[k]
    }
  }
  p.paints=p.paints.map((col,i)=>normalizedPaint(colours,col,data.paints?.[i]))
  p.designs=lineup.map((_,i)=>designFor(data.designs?.[i]))
  return p
}
function fatal(e){
  console.error(e)
  loader.hidden=false;loader.className='error'
  document.getElementById('loadMessage').textContent=/webgl|context/i.test(e?.message)?
    'WebGL 2 is unavailable. Enable graphics acceleration in your browser and refresh this page.':
    'The game could not load. '+(e?.message||'Please check the game files and refresh.')
}
export class Strada {
  constructor(){
    this.prefs=settings()
    this.pacer=new FramePacer()
    this.hud=new HUD(name=>this.action(name))
    this.state=new Drive((type,data)=>this.event(type,data))
    this.trial=new Trial()
    this.sectors=new SectorBook(staging)
    this.journey=new Journey(staging)
    this.audio=new AudioDirector(this.prefs)
    this.audio.onTrack=id=>{
      this.save()
      if(!this.menu.page)this.hud.toast('Now playing   /   '+tracks[id],3)
    }
    this.input=new Input(this)
    const boostEl=document.getElementById('hudBoost')
    if(boostEl){
      boostEl.addEventListener('pointerdown',e=>{
        e.preventDefault()
        if(this.prefs.nitroMode===1)this.input.boostLatched=!this.input.boostLatched
        else this.input.boostHold=true
      })
      for(const ev of ['pointerup','pointerleave','pointercancel'])boostEl.addEventListener(ev,()=>{this.input.boostHold=false})
    }
    this.menu=new Menu(this)
    this.duo=new Duo(this,staging)
    this.mp=new MultiplayerController(this,staging)
    this.progress=new Progress(staging)
    this.countdownUntil=0
    this.countdownShown=''
    this.hideHud=false
    this.record=false
    this.fps=0
    this.reducedMotion=matchMedia('(prefers-reduced-motion: reduce)')
    this.still=true;this.samples=0;this.saving=false
    this.step=0
    this.last=0;this.lastDraw=0;this.autoScale=.88;this.cooldown=0
    this.resetStats()
    this.frame=this.frame.bind(this)
    this.dirty=true
  }
  async prepare(){
    const report=loaderProgress(loader,document.getElementById('loadMessage'),!!window.__stradaFiles)
    report(0,'Opening the route')
    const game=this.game=new Renderer(canvas,v=>report(.54*v,v<.49?'Loading the landscape':'Preparing the road'))
    await Promise.all([game.prepare(this.prefs.quality,()=>{game.force=true;this.invalidate()}),this.trial.prepare(this.prefs.best,staging)])
    this.hud.chart.attach(game)
    this.workTimer=new WorkTimer(game.r.getContext())
    const sample=this.audio.surfaceMaps(game.rig.u,game.r,game.funivia?.run)
      .then(()=>{this.state.sampleWater=game.trails.sample=this.audio.sonic.water})
    if(this.prefs.car)await this.select(this.prefs.car)
    else this.applyDesign()
    this.applyPrefs()
    this.state.reset()
    this.journey.begin(this.state)
    report(.55,'Preparing the light')
    await Promise.all([sample,warmDevice(game,(v,stage)=>report(.55+.4*v,stage),this.prefs.camera===4)])
    report(.97,'Ready at Lago di Sera')
    game.draw(this.state,0,null,true)
    this.samples=1;this.dirty=false
    this.hud.update(this.state,performance.now(),0)
    report(1,'Ready at Lago di Sera')
    this.hud.root.hidden=staging&&!params.has('hud')
    if(staging)loader.hidden=true
    else{
      loader.classList.add('done')
      setTimeout(()=>loader.hidden=true,470)
    }
    this.ready=true
    this.duo.ready()
    this.mp.ready()
    if(!staging&&!this.mp.inboundJoin&&!this.duo.inbound&&!params.has('diagnostics')){
      this.menu.show('mpHub')
    }
    if(staging||import.meta.env.DEV||params.has('diagnostics')){
      Object.assign(window,{game,state:this.state,app:this,ready:true})
      if(staging)this.installStudio()
    }
    if(!staging)requestAnimationFrame(this.frame)
    const checkpoint=()=>this.state.pair?this.duo.checkpoint():this.state.mp?this.mp.checkpoint():this.journey.checkpoint(this.state,true)
    addEventListener('pagehide',checkpoint)
    addEventListener('resize',()=>{this.plan=null;this.quality();game.resize();this.invalidate()})
    document.addEventListener('fullscreenchange',()=>{
      if(this.menu.page==='settings')this.menu.build()
    })
    document.addEventListener('visibilitychange',()=>{
      if(document.hidden)checkpoint()
      if(document.hidden&&this.state.started&&!this.menu.page&&!staging)this.menu.show('pause')
      this.audio.sleep(document.hidden)
      this.last=0
      this.clearInput()
      this.invalidate()
    })
    canvas.addEventListener('webglcontextlost',event=>{
      event.preventDefault()
      this.lost=true
      this.audio.sleep(true)
      if(!this.menu.page)this.menu.show('pause')
      loader.hidden=false;loader.className='error'
      document.getElementById('loadMessage').textContent='Graphics paused. Waiting for the browser to restore WebGL.'
    })
    canvas.addEventListener('webglcontextrestored',()=>{
      game.force=true
      this.workTimer=new WorkTimer(game.r.getContext())
      this.lost=false;this.last=0
      this.audio.sleep(false)
      loader.hidden=true
      this.invalidate()
    })
  }
  installStudio(){
    const g=this.game,s=this.state
    g.scale=1;g.nature.density=1;g.resize()
    window.show=(d=0,style='afternoon',view=0,orb=null,l=1.38)=>{
      s.select(g.car.data.id)
      s.weather=g.rig.weather
      s.reset(d);s.l=l;s.lamps=tunnelShade(d)
      g.rig.style=style;g.camIndex=view
      this.hud.updatePrefs({...this.prefs,camera:view})
      g.force=true
      g.draw(s,0,orb)
      g.draw(s,0,orb)
      for(let i=1;i<Math.min(8,Number(params.get('samples')));i++)g.refine(s,i)
      this.hud.nextMap=0
      if(!this.hud.root.hidden)this.hud.update(s,performance.now(),0)
    }
    window.show()
  }
  save(){
    if(!staging)try{localStorage.setItem(saveKey,JSON.stringify(this.prefs))}catch{}
  }
  invalidate(){this.dirty=true}
  clearInput(){this.pacer.reset();this.input.clear();this.state.request=0;this.step=0;this.last=0;this.resetStats()}
  resetStats(){this.stats={start:0,count:0,steady:0,seconds:0,fast:0,lag:0}}
  restart(distance=0,mode=this.state.mode){
    this.state.difficulty=this.prefs.difficulty
    this.state.reset(distance,mode)
    this.state.boostCharge=1
    this.state.driftPts=0
    this.state.driftHold=0
    this.journey.begin(this.state)
    this.trial.start(this.state)
    this.sectors.result=null
    this.record=false
    this.game.crashes.reset()
    this.hud.peer('')
    this.hud.expire(Infinity)
    this.game.trails.reset()
    this.game.leaves.reset()
    this.game.cockpit.repair?.()
    this.game.force=true
    this.hud.nextMap=0
    this.audio.bird=3
    this.menu.close()
    this.applyPrefs()
    const secs=[0,3,5][this.prefs.countdown]||0
    // Keep multiplayer launches fair: never apply client-local countdown delay in mode === 'multi'
    if(secs>0&&(mode==='race'||mode==='trial')&&!staging){
      this.startCountdown(secs)
    }else this.clearCountdown()
  }
  startCountdown(sec){
    this.countdownUntil=performance.now()+sec*1000
    this.countdownShown=''
    this.hud.toast(`Starting in ${sec}s…`,1.5)
  }
  clearCountdown(){
    this.countdownUntil=0
    this.countdownShown=''
    const el=document.getElementById('duoCount')
    if(el){el.hidden=true;el.textContent=''}
  }
  async select(id){
    if(id===this.state.carId||(this.state.competing||this.state.racing)&&this.state.started)return
    await this.game.changeCar(id,this.prefs.paints[id])
    this.state.select(id)
    this.prefs.car=id
    this.applyDesign()
    this.applyPrefs()
    this.save()
    this.invalidate()
  }
  applyDesign(){
    const id=this.state.carId
    this.game.car.setPaint(this.prefs.paints[id])
    this.state.railPaint=paint(this.prefs.paints[id]).toArray()
    this.game.car.setDesign(this.prefs.designs[id])
  }
  setPaint(){
    this.applyDesign()
    this.save()
    this.invalidate()
  }
  quality(){
    const g=this.game,q=this.prefs.quality
    const rate=frameRates[this.prefs.frameLimit]||60
    if(!this.plan||q!==this.plan.profile||rate!==this.plan.rate){
      g.images?.select(q)
      this.plan=resolutionPlan(profiles[q],g.canvas.clientWidth,g.canvas.clientHeight,devicePixelRatio,rate)
      Object.assign(this.plan,{profile:q,rate})
      this.autoScale=this.plan.initial
      this.cooldown=0
    }
    const {view,scale,mirrorScale,driving}=pixelBudget(q,this.autoScale,this.still,this.prefs.dynamic)
    if(g.view!==view||g.scale!==scale||g.mirrorScale!==mirrorScale||g.adaptive!==driving){
      this.workTimer?.reset()
      g.setFidelity(view,scale,mirrorScale,driving)
    }
  }
  applyPrefs(){
    const p=this.prefs,g=this.game,s=this.state
    const light=(s.pair&&this.duo.setup)||(s.mp&&this.mp.setup)||p
    const style=['journey','afternoon','sunset'][light.sky]
    if(g.rig.style!==style||g.rig.weather!==light.weather)g.force=true
    s.weather=g.rig.weather=light.weather
    climate(s,light.weather,s.d)
    g.rig.style=style
    g.camIndex=p.camera;g.motion=p.motion
    if(s.pair||s.mp||!p.cinematic||this.reducedMotion.matches)s.incident=null
    g.cockpit.imperial=!!p.imperial
    g.cockpit.hands=p.hands
    g.cockpit.interior=this.progress.data.interior||0
    this.quality()
    s.assist=p.assist?'sport':'tour'
    s.manual=p.gearbox===1
    s.spoilerMode=p.spoiler||0
    s.engineMode=p.engineMode??1
    if(s.engineOn===undefined)s.engineOn=true
    s.npcNoRepair=!!p.npcNoRepair
    s.plateText=this.progress.data.plate||'STRADA'
    s.flameColor=this.progress.data.flameColor||0
    s.engineMult=this.progress.engineMult(s.carId)
    s.aeroMult=this.progress.aeroMult(s.carId)
    s.tyreMult=this.progress.tyreMult(s.carId)
    s.brakeMult=this.progress.brakeMult(s.carId)
    s.suspMult=this.progress.suspMult(s.carId)
    s.turboMult=this.progress.turboMult(s.carId)
    if(light.sky===2&&s.kmh>10)this.progress.unlock('night_owl',(m,t)=>this.hud.toast(m,t))
    if(!s.manual)s.request=0
    if(!s.competing)s.difficulty=p.difficulty
    s.trafficEnabled=p.traffic&&!s.racing&&!s.competing&&!s.pair&&!s.mp
    s.updateTraffic(0)
    this.trial.show(s,p.rival)
    this.audio.apply()
    this.hud.updatePrefs(p)
    this.hud.nextMap=0
    this.save()
    this.invalidate()
  }
  async fullscreen(){
    try{
      if(document.fullscreenElement)await document.exitFullscreen()
      else await document.documentElement.requestFullscreen()
    }catch{this.hud.toast('Fullscreen is unavailable in this browser')}
    this.invalidate()
  }
  async photo(){
    if(this.saving||this.lost||this.menu.page!=='photo')return
    const {state:s,game:g}=this
    const orbit=this.menu.orbit
    const button=this.menu.root.querySelector('[data-action="download"]')
    const label=button?.innerHTML
    const name=sections[Math.min(5,s.sector)].name
    const pixels=matchMedia('(pointer:coarse)').matches?2073600:3686400
    this.saving=true
    if(button){button.disabled=true;button.textContent='Exposing…'}
    try{
      g.resize(pixels)
      g.draw(s,s.time,{...orbit},true)
      // One GPU submission per refresh keeps large captures responsive.
      for(let i=1;i<stillSamples(orbit,true);i++){
        await new Promise(resolve=>requestAnimationFrame(resolve))
        if(this.lost||this.menu.page!=='photo'||this.menu.orbit!==orbit||g.force)return
        g.refine(s,i)
      }
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'))
      if(!blob)throw new Error('Empty image')
      const a=document.createElement('a')
      a.href=URL.createObjectURL(blob)
      a.download='Strada - '+name+' - '+Date.now()+'.png'
      a.click()
      setTimeout(()=>URL.revokeObjectURL(a.href),3000)
    }catch(error){
      console.warn('Photo unavailable',error)
      this.hud.toast('Could not save this photo')
    }finally{
      if(button){button.disabled=false;button.innerHTML=label}
      this.saving=false
      if(!this.lost)g.resize()
      this.invalidate()
    }
  }
  action(name){
    if(!this.ready||this.menu.page)return
    const s=this.state,p=this.prefs
    if(name==='pause'||name==='photo'){
      this.audio.cue('confirm')
      this.menu.show(name)
    }
    if(name==='multiplayer'){
      this.audio.cue('confirm')
      if(this.state.mp||this.mp.room)this.menu.show('mpLobby')
      else this.menu.show('mpHub')
    }
    if(name==='sound'){
      p.muted=!p.muted
      this.applyPrefs()
      this.audio.cue('tap')
    }
    if(name==='engine'){
      this.state.engineOn=this.state.engineOn===false
      this.audio.cue(this.state.engineOn?'confirm':'back')
      this.hud.toast(this.state.engineOn?'Engine started':'Engine off',1.4)
    }
    if(name==='spoiler'){
      p.spoiler=((p.spoiler||0)+1)%3
      this.applyPrefs()
      this.progress.noteSpoilerFlip((m,t)=>this.hud.toast(m,t))
      const suffix=this.state.carId===0?'':' · Fixed wing (aero active)'
      this.hud.toast('Spoiler · '+SPOILER_MODES[p.spoiler]+suffix,1.8)
    }
    if(name==='engineMode'){
      p.engineMode=((p.engineMode??1)+1)%3
      this.applyPrefs()
      this.hud.toast('Engine · '+ENGINE_MODES[p.engineMode],1.4)
    }
    if(name==='fullMap'){this.hud.toggleFullMap?.();this.invalidate();return}
    if(name==='mapOpened'){this.invalidate();return}
    if(name==='hud'){
      this.hideHud=!this.hideHud
      this.hud.root.hidden=this.hideHud
      this.hud.nextMap=0
    }
    if(name==='recover')s.recover()
    if(name==='upshift'||name==='downshift')s.paddle(name==='upshift'?1:-1)
    if(name==='pilot'){
      if(s.competing)this.hud.toast('Cruise is off during races')
      else if(s.racing)this.hud.toast('Cruise is off during time trials')
      else s.toggleCruise()
    }
    if(name==='camera'){
      if(s.wrecked&&s.incident){s.incident=null;this.invalidate();return}
      p.camera=(p.camera+1)%5
      this.applyPrefs()
    }
    if(name==='next'){
      p.muted=false
      if(!p.music)p.music=.38
      this.audio.switchTrack((p.track+1)%tracks.length)
      this.applyPrefs()
    }
    if(name==='full')this.fullscreen()
    this.invalidate()
  }
  event(type,data){
    const {state:s,hud,game:g}=this
    this.audio.cue(type,data)
    if(type==='blowout')this.input.feedback.blowout()
    if(type==='impact'){
      hud.expire(Infinity)
      this.progress.unlock('first_crash',(m,t)=>this.hud.toast(m,t))
      if(data.critical)s.incident=captureImpact(s,data,!s.pair&&!s.mp&&this.prefs.cinematic&&!this.reducedMotion.matches)
      this.input.feedback.impact(data)
      g.crashes.impact(data)
      g.cockpit.impact?.(data)
      if(data.penalty>0)hud.toast('Impact   +'+data.penalty+' s',1.45)
    }
    if(type==='recover'){
      this.input.feedback.stop()
      s.incident=null
      s.driftPts=0;s.driftHold=0
      g.crashes.reset(s)
      g.trails.reset()
      g.leaves.reset()
      g.cockpit.repair?.()
      g.force=true
      this.progress.noteRepair((m,t)=>this.hud.toast(m,t))
      hud.toast(data?.penalty?'Car repaired   +'+data.penalty+' s':'Car repaired!',1.55)
    }
    if(type==='shiftLimit')hud.toast('Too fast for that gear',1.18)
    if(type==='pilot')this.audio.cue(data?'confirm':'back')
    if(type==='split')hud.toast(this.sectors.notice(s,this.trial,this.prefs.rival),3)
    if(type==='finish'){
      if(s.pair){this.menu.show('duoFinish');return}
      if(s.mp){this.mp.handleFinish();return}
      if(s.racing&&s.valid&&(!this.prefs.best||s.timing<this.prefs.best)){
        this.record=true;this.prefs.best=s.timing;this.save()
      }
      if(s.racing&&s.valid){
        this.progress.recordBestTime(s.carId,lineup[s.carId].name,s.timing)
        this.progress.addCoins(120,(m,t)=>this.hud.toast(m,t))
        if(this.mp?.online)this.mp.client.submitLeaderboard({name:this.mp.name,plate:this.progress.data.plate,code:this.progress.data.friendCode,carId:s.carId,sec:s.timing})
      }
      if(s.competing){
        const place=s.race?.place||4
        const reward=place===1?150:place===2?100:place===3?75:40
        this.progress.addCoins(reward,(m,t)=>this.hud.toast(m,t))
        if(place<=3)this.progress.unlock('podium',(m,t)=>this.hud.toast(m,t))
      }
      this.journey.finish(s)
      this.sectors.finish(s,this.trial,this.prefs.rival)
      this.trial.finish(s,this.record,!staging)
      this.menu.show('finish')
    }
  }
  measure(now,dt){
    const f=this.stats
    const target=frameRates[this.prefs.frameLimit]||60
    if(!f.start){f.start=now;return}
    f.count++
    // Include every interval in displayed FPS. Use only normal frame
    // intervals to decide whether fewer shaded pixels would actually help.
    if(dt>0&&dt<.157){
      f.steady++;f.seconds+=dt
      if(dt*target>1.32)f.lag++
      if(dt*target<1.08)f.fast++
    }
    const elapsed=now-f.start
    if(elapsed<1160)return
    this.fps=1000*f.count/elapsed
    if(this.prefs.dynamic&&now>this.cooldown&&f.seconds>.59){
      const next=nextScale(this.autoScale,this.plan,f,target,this.workTimer.cost())
      if(next!==this.autoScale){
        this.cooldown=now+(next>this.autoScale?3390:1060)
        this.autoScale=next
        this.quality()
      }
    }
    this.resetStats()
  }
  frame(now){
    requestAnimationFrame(this.frame)
    if(document.hidden||this.lost||this.saving)return
    const s=this.state,g=this.game
    const seconds=this.last?(now-this.last)*.001:0
    this.last=now
    const input=this.input.read()
    if(this.countdownUntil>0){
      if(this.menu.page){
        this.countdownUntil+=seconds*1000
      }else{
        const left=this.countdownUntil-now
        const el=document.getElementById('duoCount')
        if(left>0){
          const n=String(Math.ceil(left/1000))
          if(el&&this.countdownShown!==n){
            this.countdownShown=n
            el.hidden=false;el.textContent=n
            this.audio.cue('tap')
          }
          input.throttle=0;input.hand=1
        }else{
          this.clearCountdown()
          if(el){el.hidden=false;el.textContent='GO!';setTimeout(()=>{if(el.textContent==='GO!')el.hidden=true},700)}
          this.audio.cue('confirm')
        }
      }
    }
    if(s.pair)this.duo.tickGate()
    if(s.mp)this.mp.tick(now)
    if(g.look.update(input,seconds,!!this.menu.page,this.reducedMotion.matches))this.invalidate()
    const parked=!s.pair&&!s.mp&&!s.time&&!s.started&&!s.autopilot&&s.rain<.01&&
      !input.brake&&!input.hand&&!input.throttle&&!input.turn
    const still=!!this.menu.page||parked||this.duo.locked
    if(this.menu.page==='mpHub'&&!this.reducedMotion.matches&&this.menu.orbit){
      const dtMenu=now-this.lastDraw
      if(dtMenu>=32||this.dirty){
        const t=now*.00028
        this.menu.orbit.azimuth=.58+Math.sin(t)*.36
        this.menu.orbit.pitch=.145+Math.sin(t*.7)*.025
        if(!s.pair&&!s.mp&&s.trafficEnabled){
          const step=clamp(seconds,0,.05)
          s.time+=step
          updateTraffic(s,step)
        }
        this.dirty=true
      }
    }
    if((this.menu.page==='garage'||this.menu.page==='workshop')&&this.menu.targetOrbit&&this.menu.orbit){
      const o=this.menu.orbit,to=this.menu.targetOrbit,k=1-Math.exp(-clamp(seconds,0,.1)*6.5)
      let done=true
      for(const key of ['azimuth','pitch','radius','height','fov','shift']){
        const diff=to[key]-o[key]
        if(Math.abs(diff)>.003){o[key]+=diff*k;done=false}
        else o[key]=to[key]
      }
      this.dirty=true
      if(done)this.menu.targetOrbit=null
    }
    if(s.carId===0&&(!this.menu.page||this.menu.page==='garage'||this.menu.page==='workshop')){
      const prevStroke=s.ride?.wingStroke||0,prevAttack=s.ride?.wingAttack||0
      stepAero(s,clamp(seconds,0,.05))
      if(Math.abs((s.ride?.wingStroke||0)-prevStroke)>.002||Math.abs((s.ride?.wingAttack||0)-prevAttack)>.002)this.dirty=true
    }
    if(!this.menu.page&&!s.finished){
      // Live Drift Combo tracking + coin payout (threshold matches #driftHud >= 15)
      if(s.drifting){
        s.driftPts=(s.driftPts||0)+clamp(seconds,0,.1)*(s.kmh*.75)
        s.driftHold=0
      }else if((s.driftPts||0)>0){
        s.driftHold=(s.driftHold||0)+clamp(seconds,0,.1)
        if(s.driftHold>1.1||s.wrecked){
          if(!s.wrecked&&s.driftPts>=15){
            const gain=Math.min(120,Math.max(4,Math.floor(s.driftPts/4)))
            this.progress.addCoins(gain,(m,t)=>this.hud.toast(m,t))
            this.hud.toast('Drift banked!  +'+gain+' ◉',2.1)
          }
          s.driftPts=0;s.driftHold=0
        }
      }
      this._speedMarks||=new Set()
      for(const [kmh,bonus] of [[200,50],[250,100],[300,200]]){
        if(s.kmh>=kmh&&!this._speedMarks.has(kmh)){
          this._speedMarks.add(kmh)
          this.progress.addCoins(bonus,(m,t)=>this.hud.toast(m,t))
          this.hud.toast(kmh+' KM/H!  +'+bonus+' ◉',2.4)
          this.audio.cue('confirm')
        }
      }
    }
    if(this.still!==still){
      this.still=still
      this.dirty=true
      this.fps=0
      this.resetStats()
      this.quality()
    }
    if(!still){
      this.step+=clamp(seconds,0,.1)
      while(this.step>=TICK&&!s.finished){
        const budget=TICK/impactRate(s)
        if(this.step<budget)break
        this.step-=budget
        s.tick(input)
        this.input.feedback.sample(s,TICK)
        if(s.racing)this.trial.tick(s)
        if(s.competing&&s.started&&this.prefs.raceMinutes>0){
          const limit=this.prefs.raceMinutes*60
          if(s.runTime>=limit){
            s.finished=true
            this.event('finish')
          }
        }
        if(s.wrecked&&s.wreckTime>wreckDuration)s.recover()
      }
      this.journey.checkpoint(s)
      if(!this.menu.page)this.progress.tickDrive(s,(m,t)=>this.hud.toast(m,t))
      this.input.feedback.flush(now)
      if(s.racing&&!s.finished)this.trial.show(s,this.prefs.rival)
      const active=!!s.pair||!!s.mp||s.wrecked||s.autopilot||Math.abs(s.vel)>.12||s.idle<1.6||(s.racing||s.competing)&&s.started
      if(!active&&!this.dirty&&now-this.lastDraw<65)return
      if(!this.pacer.present(now,frameRates[this.prefs.frameLimit],this.dirty||s.finished))return
      if(active)this.measure(now,(now-this.lastDraw)*.001)
      else{this.fps=0;this.resetStats()}
      this.audio.update(s)
      if(!this.hud.root.hidden){
        if(s.pair&&now>=this.hud.nextMap)this.hud.peer(this.duo.status())
        else if(s.mp&&now>=this.hud.nextMap){this.hud.peer(this.mp.statusText());this.mp.updateCornerPill()}
        this.hud.update(s,now,this.fps)
      }
    }else{
      if(!this.menu.page&&this.dirty){
        this.audio.update(s)
        if(!this.hud.root.hidden)this.hud.update(s,now,0)
      }
      this.hud.expire(now)
      if(!this.dirty){
        if(this.samples<stillSamples(this.menu.page==='photo'?this.menu.orbit:null))g.refine(s,this.samples++)
        return
      }
    }
    this.lastDraw=now
    this.dirty=false
    this.samples=1
    const measure=!still&&this.prefs.dynamic&&this.workTimer.begin()
    try{g.draw(s,s.time,this.menu.page?this.menu.orbit:null,still)}
    finally{if(measure)this.workTimer.end()}
    if(s.mp)this.mp.drawTags(!this.menu.page&&!this.hideHud)
    else this.mp.hideTags()
  }
}

async function start(){
  const release=showPlates(loader)
  try{const app=new Strada();await app.prepare()}finally{release()}
}
export function launch(){return start().catch(fatal)}

import {asset} from './asset.js'
import {engineBank,motorWorklet,MotorSynth} from './engine.js'
import {AcousticCues} from './sonic-cues.js'
import {readSurface,SonicState} from './sonic-state.js'
import {impactRate} from './incident.js'

export const tracks=['Afterglow','Highline']
const trackUrl=i=>asset('./sound/'+tracks[i]+'.mp3')
const move=(param,to,now,seconds=.045)=>param.setTargetAtTime(to,now,seconds)
function bus(ac,dest,gain=1){
  const node=ac.createGain()
  node.gain.value=gain
  if(dest)node.connect(dest)
  return node
}

// Leave normal playback at unity. Round only transients that would run out
// of headroom during a loud collision with the score and engine at full gain.
function ceiling(ac){
  const limit=ac.createWaveShaper()
  const curve=new Float32Array(4097)
  for(let i=0;i<curve.length;i++){
    const x=i/2048-1,a=Math.abs(x)
    curve[i]=a<.58?x:Math.sign(x)*(.58+.392*Math.tanh((a-.58)/.392))
  }
  limit.curve=curve
  limit.connect(ac.destination)
  return limit
}

// Each side has two fixed propagation paths. Crossfade between them as
// the player moves to the shoulder. Slewing a delay line directly would
// bend the reflected engine pitch whenever the driver changes lanes.
class Reflections{
  constructor(ac,source,dest){
    this.late=bus(ac,dest,0)
    this.paths=[]
    this.hall=-1
    for(const side of [-1,1]){
      const filter=ac.createBiquadFilter()
      filter.frequency.value=side<0?4610:4060
      filter.Q.value=-.8
      const near=ac.createDelay(.02),first=ac.createDelay(.05),tail=ac.createDelay(.29)
      near.delayTime.value=side<0?.00583:.00913
      first.delayTime.value=side<0?.0167:.0294
      tail.delayTime.value=side<0?.1123:.1567
      const pan=ac.createStereoPanner()
      pan.pan.value=side*.527
      const damp=ac.createBiquadFilter()
      damp.frequency.value=2748
      damp.Q.value=-1.42
      const feedback=bus(ac,tail,.261)
      const slab=bus(ac,dest,0),wall=bus(ac,dest,0)
      source.connect(filter)
      filter.connect(pan)
      pan.connect(near);near.connect(slab)
      pan.connect(first);first.connect(wall)
      first.connect(tail)
      tail.connect(damp)
      damp.connect(this.late)
      damp.connect(feedback)
      this.paths.push({side,filter,slab,wall,feedback,short:-1,far:-1,hz:0})
    }
  }
  update(state,t){
    const hall=state.tunnel,street=state.village,wood=state.forest
    const shell=1-state.packet[14]*.563
    const rain=state.packet[37]||0
    const open=1-Math.max(hall,street,state.bridge)
    const offset=Math.min(1,Math.max(-1,(state.offset||0)/3.7))
    for(const path of this.paths){
      const cut=(path.side<0?state.cutL:state.cutR)||0
      const close=.5+.5*offset*path.side
      const rock=open*cut*(1-.39*wood)
      const hard=.131*hall+.071*street+.092*rock
      const short=(.002+(.011+.659*hard)*close*close)*shell
      const far=(.017+.017*wood-.011*state.bridge+hard*(1.105-.367*close))*shell
      const hz=4041+628*hall-1129*wood-731*rain+451*rock
      if(Math.abs(short-path.short)>.0015){
        move(path.slab.gain,short,t,.041)
        path.short=short
      }
      if(Math.abs(far-path.far)>.0015){
        move(path.wall.gain,far,t,.086)
        path.far=far
      }
      if(Math.abs(hz-path.hz)>73){
        move(path.filter.frequency,hz,t,.133)
        path.hz=hz
      }
    }
    const late=(.008+.135*hall+.036*street)*shell
    if(Math.abs(late-this.hall)>.001){
      move(this.late.gain,late,t,.146)
      this.hall=late
      for(const path of this.paths)move(path.feedback.gain,.238+.329*hall+.058*street,t,.13)
    }
  }
}

// On non-secure hosts and browsers that deny worklet modules, schedule the
// same synth a few blocks ahead using finite AudioBuffers. There is no timer
// left running in a background tab or while the game is paused.
class BufferMotor{
  constructor(ac,bank,out){
    this.ac=ac
    this.out=out
    this.synth=new MotorSynth(ac.sampleRate,bank)
    this.active=false
    this.queue=new Set()
    this.frames=Math.max(1024,Math.round(ac.sampleRate*.036/128)*128)
    this.next=0
  }
  set(packet){this.synth.set(packet)}
  run(active){
    if(active===this.active)return
    this.active=active
    if(active){
      this.send=bus(this.ac,this.out,0)
      move(this.send.gain,1,this.ac.currentTime,.009)
      this.next=this.ac.currentTime+.006
      this.pump()
    }else{
      const t=this.ac.currentTime,send=this.send
      move(send.gain,0,t,.004)
      let n=this.queue.size
      for(const src of this.queue){
        src.onended=()=>{src.disconnect();if(--n===0)send.disconnect()}
        src.stop(t+.026)
      }
      this.queue.clear()
      this.synth.quiet()
    }
  }
  pump(){
    if(!this.active)return
    const ac=this.ac
    this.next=Math.max(this.next,ac.currentTime)
    while(this.next<ac.currentTime+.085&&this.queue.size<4){
      const samples=ac.createBuffer(2,this.frames,ac.sampleRate)
      const l=samples.getChannelData(0),r=samples.getChannelData(1)
      for(let i=0;i<this.frames;i+=128)this.synth.process(l.subarray(i,i+128),r.subarray(i,i+128))
      const node=ac.createBufferSource()
      node.buffer=samples
      node.connect(this.send)
      node.onended=()=>{
        node.disconnect()
        this.queue.delete(node)
        this.pump()
      }
      this.queue.add(node)
      node.start(this.next)
      this.next+=samples.duration
    }
  }
}

export class AudioDirector{
  constructor(prefs){
    this.prefs=prefs
    this.i=prefs.track||0
    this.pause=false
    this.asleep=false
    this.bird=5
    this.sonic=new SonicState()
  }
  async surfaceMaps(maps,renderer,lift){
    if(lift)this.sonic.sites.setLift(lift)
    this.sonic.water=await readSurface(maps,renderer)
  }
  start(){
    if(this.ac){
      if(this.ac.state!=='running'&&!this.asleep)this.ac.resume().catch(()=>{})
      this.musicPlay()
      return
    }
    const Context=window.AudioContext||window.webkitAudioContext
    if(!Context||this.asleep)return
    let ac
    try{ac=new Context({latencyHint:'interactive'})}catch{return}
    this.initGraph(ac)
    this.decks=[0,1].map(()=>{
      const el=document.createElement('audio')
      el.preload=this.prefs.muted||!this.prefs.music?'none':'auto'
      const fader=bus(ac,this.score,0)
      ac.createMediaElementSource(el).connect(fader)
      el.addEventListener('ended',()=>{
        if(this.music===el)this.switchTrack((this.i+1)%tracks.length)
      })
      el.addEventListener('error',()=>{
        if(this.music===el)this.unavailable=true
      })
      return {el,fader}
    })
    this.music=this.decks[0].el
    this.music.src=trackUrl(this.i)
    this.decks[0].fader.gain.value=1
    this.apply()
    ac.resume().catch(()=>{})
    this.installMotor()
  }
  initGraph(ac){
    this.ac=ac
    this.inside=undefined
    this.mix=bus(ac,ceiling(ac),0)
    this.fx=bus(ac,this.mix,0)
    this.menu=bus(ac,this.mix,0)
    this.duck=bus(ac,this.mix)
    this.score=bus(ac,this.duck,0)
    this.world=bus(ac,this.fx)
    const body=this.body=ac.createBiquadFilter()
    body.type='peaking'
    body.frequency.value=127
    body.Q.value=.981
    body.connect(this.world)
    this.engine=bus(ac,body,.81)
    const glass=this.glass=ac.createBiquadFilter()
    glass.type='highshelf'
    glass.frequency.value=1270
    glass.connect(this.world)
    this.room=new Reflections(ac,this.world,this.fx)
    this.cues=new AcousticCues(ac,glass,this.menu)
  }
  async installMotor(){
    const ac=this.ac
    this.bank=engineBank(ac.sampleRate)
    let url
    if(ac.audioWorklet&&window.AudioWorkletNode){
      try{
        url=URL.createObjectURL(new Blob([motorWorklet],{type:'text/javascript'}))
        try{
          await ac.audioWorklet.addModule(url)
        }catch(error){
          // Chromium can treat a blob created by a file page as a separate
          // opaque origin. The exact same standalone module works inline.
          if(location.protocol!=='file:')throw error
          await ac.audioWorklet.addModule('data:text/javascript;charset=utf-8,'+encodeURIComponent(motorWorklet))
        }
        if(ac!==this.ac)return
        const node=this.motor=new AudioWorkletNode(ac,'verona',{
          numberOfInputs:0,numberOfOutputs:1,outputChannelCount:[2],
          processorOptions:{bank:this.bank}
        })
        node.onprocessorerror=event=>{
          if(node!==this.motor)return
          this.motorError=event.message||'Audio worklet processor error'
          this.fallback()
        }
        node.connect(this.engine)
        this.motorActive=undefined
        this.syncMotor()
        return
      }catch(error){
        this.motorError=String(error)
        // A non-secure origin or a strict CSP can block this module.
      }finally{
        if(url)URL.revokeObjectURL(url)
      }
    }
    if(ac===this.ac)this.fallback()
  }
  fallback(){
    if(this.simple)return
    if(this.motor){
      this.motor.disconnect()
      this.motor.port.close()
      this.motor=null
    }
    this.simple=new BufferMotor(this.ac,this.bank,this.engine)
    this.motorActive=undefined
    this.syncMotor()
  }
  syncMotor(){
    const active=!this.asleep&&!this.pause&&!this.prefs.muted&&this.prefs.sfx>0
    if(this.motorActive===active)return
    this.motorActive=active
    // The car may have driven into another weather zone while muted.
    // Resume from the current state without replaying a wiper stop.
    if(active&&(this.motor||this.simple)){
      const current=this.sonic.packet.slice()
      current[40]=0
      this.motor?.port.postMessage(current)
      this.simple?.set(current)
    }
    this.motor?.port.postMessage(active?1:0)
    this.simple?.run(active)
  }
  perspective(camera){
    const inside=camera===4
    this.inside=inside
    const t=this.ac.currentTime
    const mode=this.curMode??1
    // Eco = peaceful warm hush, Sport = neutral, Race = raw open-exhaust bark!
    const bodyAdd=mode===0?-1.5:mode===2?3.6:0
    const glassAdd=mode===0?-8.5:mode===2?4.2:0
    move(this.body.gain,(inside?2.36:0)+bodyAdd,t,.09)
    move(this.glass.gain,(inside?-8.1:0)+glassAdd,t,.09)
  }
  apply(){
    if(!this.ac)return
    const t=this.ac.currentTime,p=this.prefs
    move(this.mix.gain,p.muted?0:.804,t,.032)
    move(this.fx.gain,(this.pause?0:1.04)*p.sfx,t,.027)
    move(this.score.gain,p.music*(this.pause?.543:.492),t,.183)
    move(this.menu.gain,p.sfx*.691,t,.025)
    this.perspective(this.cutaway?1:p.camera)
    if(p.muted||!p.sfx)this.cues.clear(true)
    this.syncMotor()
    this.musicPlay()
  }
  musicPlay(){
    if(!this.music)return
    if(!this.prefs.music||this.prefs.muted||this.asleep){
      for(const {el} of this.decks)if(!el.paused)el.pause()
    }else if(this.music.paused&&!this.unavailable){
      // A gesture later on can retry if an autoplay policy rejects this one.
      this.music.play().catch(()=>{})
    }
  }
  sleep(value){
    this.asleep=value
    if(!this.ac)return
    this.syncMotor()
    if(value){
      this.cues.clear(true)
      this.ac.suspend().catch(()=>{})
    }else this.ac.resume().catch(()=>{})
    this.musicPlay()
  }
  paused(value){
    this.pause=value
    if(value)this.cues?.clear()
    this.apply()
  }
  switchTrack(id){
    if(!tracks[id])return
    this.i=this.prefs.track=id
    this.unavailable=false
    if(this.music){
      const t=this.ac.currentTime
      const old=this.decks.find(d=>d.el===this.music)
      const next=this.decks.find(d=>d!==old)
      clearTimeout(this.fadeEnd)
      move(old.fader.gain,0,t,.057)
      next.el.pause()
      next.el.src=trackUrl(id)
      this.music=next.el
      next.fader.gain.cancelScheduledValues(t)
      next.fader.gain.setValueAtTime(0,t)
      move(next.fader.gain,1,t,.096)
      this.musicPlay()
      this.fadeEnd=setTimeout(()=>old.el.pause(),344)
    }
    this.onTrack?.(id)
  }
  cue(action,data){
    if(!this.ac||this.asleep||this.prefs.muted||!this.prefs.sfx)return
    // A gamepad can move the car before the browser accepts a trusted
    // keyboard/touch gesture. Do not accumulate a backlog of old impacts.
    if(this.ac.state!=='running'&&!this.ac.startRendering&&!globalThis.navigator?.userActivation?.isActive)return
    if(action==='recover')this.clearDuck()
    if(action==='impact'&&data?.critical){
      const t=this.ac.currentTime,g=this.duck.gain
      g.cancelScheduledValues(t)
      move(g,.47,t,.055)
      move(g,1,t+.815,.483)
    }
    this.cues.action(action,data,this.sonic,this.i)
  }
  clearDuck(){
    const t=this.ac.currentTime,g=this.duck.gain
    g.cancelScheduledValues(t)
    move(g,1,t,.096)
  }
  update(s){
    if(this.asleep||this.pause)return
    const state=this.sonic
    // The free-drive wreck shot leaves the cabin. Restore the selected
    // microphone as soon as the shot ends or the driver cancels it.
    this.cutaway=!!(s.wrecked&&s.incident&&!s.racing&&!s.competing)
    const camera=this.cutaway?1:this.prefs.camera
    if(!this.ac){
      // The glass can already be moving before the first audio gesture.
      state.weather(s,camera)
      return
    }
    if(s.time<state.time||Math.abs(s.d-state.d)>75||state.carId!=null&&s.carId!==state.carId){
      state.reset()
      this.cues.reset()
      this.clearDuck()
      this.bird=s.time+3
    }
    const prev=state.d,before=state.time
    const packet=state.sample(s,camera)
    if(!this.motorActive||this.ac.state!=='running')return
    const mode=s.engineMode??1
    this.curMode=mode
    const baseGain=mode===0?.44:mode===2?1.06:.81
    const engGain=s.engineOn===false?0:(baseGain+(s.boostActive?.16:0))
    if(this._engGain!==engGain){
      this._engGain=engGain
      move(this.engine.gain,engGain,this.ac.currentTime,.09)
    }
    this.perspective(camera)
    this.cues.tailSpeed(this.cutaway?impactRate(s):1)
    this.motor?.port.postMessage(packet)
    this.simple?.set(packet)
    this.room.update(state,this.ac.currentTime)
    this.cues.positionBell(s)
    if(this.cues.flock)this.cues.locate(this.cues.flock,s)
    state.sites.rollers(before,s.time,this.cues)
    if(s.wrecked||s.finished)return
    if(s.competing||s.pair||s.mp)this.cues.rivals(s,this.sonic)
    if(s.scrape>.39)this.cues.rail(s,prev)
    this.cues.shoulder(s,prev)
    if(state.bridge)this.cues.joints(s,prev)
    if(state.village||state.bridge)this.cues.bell(s)
    if(s.time>this.bird&&state.speed<(s.d>23472?26:21)&&state.tunnel<.18){
      this.bird=s.time+6.6+this.cues.rng()*11-2*state.forest+7*state.rain
      if(state.rain<.56)this.cues.bird(state,s)
    }
  }
}

import {clamp} from './route.js'
import {TouchDeck} from './touch.js'
import {Feedback} from './feedback.js'

const commands={
  Escape:'pause',KeyP:'photo',KeyH:'hud',KeyC:'camera',KeyV:'pilot',
  KeyM:'sound',KeyN:'next',KeyF:'full',KeyR:'recover',KeyX:'upshift',KeyZ:'downshift',
  KeyI:'engine',KeyJ:'spoiler',KeyK:'engineMode',Tab:'fullMap'
}
const directions={
  ArrowLeft:'left',ArrowRight:'right',ArrowUp:'throttle',ArrowDown:'brake',
  KeyW:'throttle',KeyS:'brake',KeyA:'left',KeyD:'right',Space:'hand',
  ShiftLeft:'boost',ShiftRight:'boost',
  KeyQ:'lookLeft',KeyE:'lookRight',KeyB:'back'
}
export const DEFAULT_KEYBINDS = {
  throttle: 'KeyW',
  brake: 'KeyS',
  left: 'KeyA',
  right: 'KeyD',
  hand: 'Space',
  recover: 'KeyR',
  camera: 'KeyC',
  engine: 'KeyI',
  spoiler: 'KeyJ',
  engineMode: 'KeyK',
}
export function prettyKey(code) {
  return String(code || '').replace(/^Key|^Digit/, '').replace('Arrow', '')
}
const menuKeys=new Set(['KeyG','Enter','Equal','Minus','NumpadAdd','NumpadSubtract'])
const padButtons=['Space','Escape','KeyR','KeyC',null,null,null,null,'KeyP','Escape','KeyV',null,'ArrowUp','ArrowDown','ArrowLeft','ArrowRight']
const deadZone=x=>Math.sign(x)*clamp((Math.abs(x)-.098)/.902,0,1)
export class Input {
  constructor(app){
    this.app=app
    this.keys=new Set()
    this.deck=new TouchDeck(app.prefs)
    this.pressed=[]
    this.pad=null
    this.feedback=new Feedback()
    this.readPads=true
    this.controller=false
    this.boostHold=false
    this.boostLatched=false
    this.boostKeyDown=false
    this.rebinding=null
    this.values={turn:0,throttle:0,brake:0,hand:0,look:0,back:0}
    const unlock=()=>app.audio.start()
    const resolveAction=code=>{
      const kb=app.prefs?.keybinds
      if(kb){
        for(const act in kb)if(kb[act]===code)return act
      }
      return null
    }
    const isRebound=act=>Boolean(app.prefs?.keybinds&&DEFAULT_KEYBINDS[act]&&app.prefs.keybinds[act]&&app.prefs.keybinds[act]!==DEFAULT_KEYBINDS[act])
    const defaultAction=code=>{
      const dir=directions[code]
      if(dir&&!isRebound(dir))return {type:'dir',act:dir}
      const cmd=commands[code]
      if(cmd&&!isRebound(cmd))return {type:'cmd',act:cmd}
      return null
    }
    addEventListener('keydown',e=>{
      if(this.rebinding){
        e.preventDefault();e.stopPropagation()
        if(e.code==='Escape'){this.rebinding(null);this.rebinding=null;return}
        const cb=this.rebinding;this.rebinding=null;cb(e.code)
        return
      }
      if(e.metaKey||e.ctrlKey||e.altKey||!app.ready||e.target?.closest?.('input,textarea,select,[contenteditable]'))return
      this.controller=false
      const code=e.code
      const custom=resolveAction(code)
      const def=defaultAction(code)
      const isDir=Boolean((custom&&['left','right','throttle','brake','hand','lookLeft','lookRight','back'].includes(custom))||def?.type==='dir')
      const isCmd=Boolean((custom&&['recover','camera','engine','spoiler','engineMode','pause'].includes(custom))||def?.type==='cmd')
      if(!(isDir||isCmd||menuKeys.has(code)&&app.menu.page))return
      e.preventDefault()
      if(!e.repeat)unlock()
      if(app.menu.page){
        if(!e.repeat||code.startsWith('Arrow'))app.menu.key(code)
      }else if(isDir){
        this.keys.add(code)
      }else if(!e.repeat){
        app.action(custom&&isCmd?custom:def?.act)
      }
    })
    addEventListener('keyup',e=>this.keys.delete(e.code))
    addEventListener('pointerdown',e=>{
      if(!app.ready)return
      this.controller=false
      unlock()
      const target=e.target.closest?.('[data-hold]')
      if(target&&!app.menu.page){
        e.preventDefault()
        this.deck.begin(e,target)
      }
    })
    addEventListener('pointermove',e=>this.deck.move(e),{passive:true})
    for(const ev of ['pointerup','lostpointercapture','pointercancel'])addEventListener(ev,e=>this.deck.end(e.pointerId))
    addEventListener('resize',()=>this.deck.clear())
    addEventListener('gamepaddisconnected',()=>{this.pad=null;this.pressed=[];this.feedback.attach(null)})
    addEventListener('blur',()=>this.clear())
    addEventListener('contextmenu',e=>{if(e.target.closest?.('#touch'))e.preventDefault()})
  }
  clear(){
    this.feedback.stop()
    this.keys.clear()
    this.deck.clear()
    this.boostHold=false
    this.boostLatched=false
    this.boostKeyDown=false
    this.values.turn=this.values.throttle=this.values.brake=this.values.hand=this.values.look=this.values.back=this.values.boost=0
  }
  read(){
    const {app,values:v}=this
    v.turn=v.throttle=v.brake=v.hand=v.look=v.back=0
    const apply=type=>{
      if(type==='left')v.turn--
      else if(type==='right')v.turn++
      else if(type==='lookLeft')v.look--
      else if(type==='lookRight')v.look++
      else if(type)v[type]=1
    }
    let pad
    // A denied Gamepad API in an embedded browser must not block keys.
    if(this.readPads)try{pad=navigator.getGamepads?.()}catch{this.readPads=false}
    this.pad=null
    if(pad)for(const p of pad)if(p&&p.connected&&p.mapping==='standard'){
      this.pad=p
      const val=i=>p.buttons[i]?.value||0
      for(let i=0;i<padButtons.length;i++){
        const active=val(i)>.52
        if(active&&!this.pressed[i]){
          this.controller=true
          const code=app.menu.page==='settings'&&i===4?'KeyQ':
            app.menu.page==='settings'&&i===5?'KeyE':
            app.menu.page==='photo'&&i===4?'KeyF':
            app.menu.page==='photo'&&i===5?'KeyG':
            app.prefs.gearbox&&!app.menu.page&&i===4?'KeyZ':
            app.prefs.gearbox&&!app.menu.page&&i===5?'KeyX':padButtons[i]
          if(!app.audio.ac)app.audio.start()
          if(code){
            if(app.menu.page)app.menu.key(code)
            else if(commands[code]&&i!==1)app.action(commands[code])
          }
        }
        this.pressed[i]=active
      }
      if(!app.menu.page){
        v.turn=deadZone(p.axes[0]||0)
        v.brake=deadZone(val(6));v.throttle=deadZone(val(7))
        v.hand=val(0)
        v.look=deadZone(p.axes[2]||0)
        v.back=(!app.prefs.gearbox&&val(5)>.49)||(p.axes[3]||0)>.69?1:0
        this.padBoost=val(11)>.52||(!app.prefs.gearbox&&val(4)>.52)
        if(v.throttle||v.brake||v.hand||v.look||v.back||this.padBoost||Math.abs(v.turn)>.12)this.controller=true
        if((v.throttle||v.brake)&&!app.audio.ac)app.audio.start()
      }
      break
    }
    if(!this.pad)this.padBoost=false
    this.feedback.attach(app.prefs.vibration&&this.controller&&!app.menu.page?this.pad:null)
    const kb=app.prefs?.keybinds
    for(const code of this.keys){
      let mapped=null
      if(kb)for(const act in kb)if(kb[act]===code){mapped=act;break}
      const def=directions[code]
      const validDef=def&&!(kb&&DEFAULT_KEYBINDS[def]&&kb[def]&&kb[def]!==DEFAULT_KEYBINDS[def])?def:null
      apply(mapped||validDef)
    }
    this.deck.read(v)
    v.turn=clamp(v.turn,-1,1)
    v.look=clamp(v.look,-1,1)
    const shiftDown=this.keys.has('ShiftLeft')||this.keys.has('ShiftRight')||Boolean(this.padBoost)
    if(app.prefs?.nitroMode===1){
      if(shiftDown&&!this.boostKeyDown)this.boostLatched=!this.boostLatched
      if((app.state?.boostCharge??1)<=.03||app.state?.wrecked)this.boostLatched=false
      this.boostKeyDown=shiftDown
      v.boost=this.boostLatched?1:0
    }else{
      this.boostLatched=false
      this.boostKeyDown=shiftDown
      v.boost=(shiftDown||this.boostHold)?1:0
    }
    return v
  }
}

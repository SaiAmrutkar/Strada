import {groups,preferenceRows,touchLabels,adjustVolume,lockReason} from './settings.js'
import {qualityNames} from './fidelity.js'
import {difficultyNames} from './race.js'
import {raceTable,raceResult} from './classification.js'
import {icon,brand} from './icons.js'
import {apertures,focusLabels,cabinFocus} from './lens.js'
import {interiorFirst,limitView,photoCount,photoLabels,photoView} from './photo-views.js'
import {OrbitGesture} from './orbit.js'
import {lookouts} from './lookouts.js'
import {sections,LENGTH,STAGE,bridges,tunnels,altitude,clamp,timeStr,finishName} from './route.js'
import {lineup,colours} from './motor.js'
import {designOptions,designFor,raceNumbers} from './livery.js'
import {weatherNames} from './climate.js'
import {tracks} from './audio.js'
import {prettyKey, DEFAULT_KEYBINDS} from './input.js'
import {ACHIEVEMENTS, DAILY_CHALLENGES, DRIVER_PORTRAITS, INTERIOR_TRIMS, NITRO_FLAMES, SPOILER_MODES, ENGINE_MODES, UPGRADE_COSTS, UPGRADE_SECTIONS} from './progress.js'
const PART_ORBITS = {
  full:       { azimuth: .759, pitch: .205, radius: 7.78, height: .66, fov: 37, shift: .193, garage: true },
  engine:     { azimuth: .45,  pitch: .28,  radius: 4.6,  height: .76, fov: 36, shift: .20,  garage: true },
  aero:       { azimuth: -.24, pitch: .22,  radius: 4.5,  height: .88, fov: 36, shift: .20,  garage: true },
  tyres:      { azimuth: 1.15, pitch: .10,  radius: 4.3,  height: .38, fov: 35, shift: .20,  garage: true },
  brakes:     { azimuth: 1.50, pitch: .08,  radius: 3.7,  height: .35, fov: 34, shift: .20,  garage: true },
  suspension: { azimuth: 1.56, pitch: .04,  radius: 6.4,  height: .38, fov: 35, shift: .20,  garage: true },
  turbo:      { azimuth: .08,  pitch: .10,  radius: 4.2,  height: .44, fov: 36, shift: .20,  garage: true },
}
const $=id=>document.getElementById(id)
const row=(id,label,pic,right='')=>'<button class="row" data-action="'+id+'">'+(pic?.startsWith('#')?'<span class="ordinal">'+pic.slice(1)+'</span>':pic?icon(pic):'')+'<span>'+label+'</span>'+(right?'<span class="end">'+right+'</span>':'')+'</button>'
const adjust=(id,label,right,pic)=>row(id,label,pic,icon('left',14)+right+icon('arrow',14))
const hints=(...list)=>'<div class="hints">'+list.map(([id,label,key])=>'<button data-action="'+id+'"><kbd>'+key+'</kbd>'+label+'</button>').join('')+'</div>'
const stats=list=>'<div class="dataRows">'+list.map(([label,val])=>'<div><span>'+label+'</span><b>'+val+'</b></div>').join('')+'</div>'
const labels={
  ...touchLabels,
  layout:['Full','Minimal'],difficulty:difficultyNames,
  quality:qualityNames,frameLimit:['60 FPS','30 FPS','Display'],
  sky:['Journey','Afternoon','Sunset'],weather:weatherNames,
  camera:['Chase','Wide','Hood','Bumper','Cockpit'],
  spoiler:SPOILER_MODES,
  nitroMode:['Hold','Tap'],
  engineMode:ENGINE_MODES,
  countdown:['Off','3 sec','5 sec'],
  track:tracks,assist:['Tour','Sport'],gearbox:['Automatic','Paddles'],rival:['Auto','Pace car','Off']
}
function drawRoute(s,imperial,bookmark){
  const c=$('routeMap').getContext('2d')
  const W=932,H=224
  c.clearRect(0,0,W,H)
  const points=[]
  for(let i=0;i<=480;i++){
    const d=i*50
    points.push([23+i/480*(W-46),156-.343*altitude(d)])
  }
  c.save()
  c.lineWidth=1.5
  c.strokeStyle='#ffffff21'
  for(let i=0;i<5;i++){
    c.beginPath();c.moveTo(0,40*i+26);c.lineTo(W,40*i+26);c.stroke()
  }
  c.beginPath()
  c.moveTo(23,182)
  points.forEach(([x,y])=>c.lineTo(x,y))
  c.lineTo(W-23,182);c.closePath()
  const g=c.createLinearGradient(0,31,0,H)
  g.addColorStop(0,'#ffb51256');g.addColorStop(1,'#ffb51202');c.fillStyle=g;c.fill()
  // Bars beneath the longitudinal elevation profile share the portal
  // and abutment stations of the actual road meshes.
  for(const [list,tint] of [[bridges,'#84d5eaad'],[tunnels,'#dadfda7a']]){
    c.fillStyle=tint
    for(const [a,b] of list)c.fillRect(23+a*(W-46)/LENGTH,171,(b-a)*(W-46)/LENGTH,6)
  }
  c.lineJoin='round'
  c.lineWidth=5.1
  const p=Math.round(480*s.d/LENGTH)
  for(const [color,arr] of [['#fff9',points],['#ffb512',points.slice(0,p+1)]]){
    c.strokeStyle=color;c.beginPath();arr.forEach(([x,y])=>c.lineTo(x,y));c.stroke()
  }
  for(let j=0;j<=6;j++){
    const [x,y]=points[j*80]
    c.fillStyle=j*80<=p?'#ffb512':'#eee';c.beginPath();c.arc(x,y,7,0,Math.PI*2);c.fill()
    c.font='21px Bahnschrift,Arial';c.textAlign='center';c.fillText(imperial?(4*j*.621371).toFixed(j===0?0:1):String(4*j),x,214)
  }
  if(bookmark){
    const [x,y]=points[Math.round(480*bookmark/LENGTH)]
    c.strokeStyle='#81f3e7';c.lineWidth=4
    c.beginPath();c.moveTo(x,y-12);c.lineTo(x+12,y);c.lineTo(x,y+12);c.lineTo(x-12,y);c.closePath();c.stroke()
  }
  const [x,y]=points[p]
  c.strokeStyle='#ffd854';c.lineWidth=4;c.beginPath();c.arc(x,y,12,0,Math.PI*2);c.stroke()
  c.fillStyle='#ffb512';c.beginPath();c.arc(x,y,5,0,Math.PI*2);c.fill()
  c.restore()
}
export class Menu {
  constructor(app){
    this.app=app
    this.root=$('overlay')
    this.index=0;this.page='';this.history=[];this.group=0
    this.root.addEventListener('input',e=>{
      if(e.target.id==='customPaintPick'){
        const hex=e.target.value
        if(/^#[0-9a-f]{6}$/i.test(hex)){
          this.app.prefs.paints[this.app.state.carId]=hex.toLowerCase()
          this.app.setPaint()
        }
        return
      }
      adjustVolume(this,e.target,false)
    })
    this.root.addEventListener('change',e=>{
      if(e.target.id==='customPaintPick'){this.build();return}
      adjustVolume(this,e.target,true)
    })
    this.root.addEventListener('keydown',e=>{
      // The global bindings ignore inputs so arrow keys operate the slider.
      if(e.target.type==='range'&&e.key==='Escape'){
        e.preventDefault()
        e.stopPropagation()
        this.act('back')
      }
    })
    this.root.addEventListener('focusin',e=>{
      const row=e.target.closest('.row')
      if(row&&this.items?.includes(row))this.highlight(this.items.indexOf(row),false)
    })
    this.root.addEventListener('pointerover',e=>{
      const b=e.target.closest('.row')
      if(b&&e.pointerType!=='touch'&&this.items.includes(b))this.highlight(this.items.indexOf(b),false,false)
    })
    this.root.addEventListener('click',e=>{
      const button=e.target.closest('button[data-action]')
      if(button&&!button.disabled&&button.getAttribute('aria-disabled')!=='true'){
        const {action}=button.dataset
        const end=button.querySelector('.end')
        const less=end?.firstElementChild?.contains(e.target)
        if(this.items?.includes(button))this.index=this.items.indexOf(button)
        this.act(action,less?-1:1)
        button.blur()
      }
    })
    this.gesture=new OrbitGesture()
    const canDrag=()=>['photo','garage','workshop'].includes(this.page)&&!this.app.saving
    this.root.addEventListener('pointerdown',e=>{
      if(!canDrag()||e.target.closest('button,.panel,.hints'))return
      if(!this.gesture.start(e.pointerId,e.clientX,e.clientY))return
      this.root.setPointerCapture(e.pointerId)
      this.root.classList.add('dragging')
    })
    this.root.addEventListener('pointermove',e=>{
      if(canDrag()&&this.gesture.move(this.orbit,e.pointerId,e.clientX,e.clientY))this.app.invalidate()
    })
    const release=e=>{
      if(this.gesture.end(e.pointerId))this.root.classList.remove('dragging')
    }
    for(const ev of ['pointerup','pointercancel','lostpointercapture'])this.root.addEventListener(ev,release)
    this.root.addEventListener('wheel',e=>{
      if(!canDrag()||e.target.closest('.panel,.hints'))return
      e.preventDefault()
      this.zoom(e.deltaY*.034)
    },{passive:false})
  }
  zoom(step){
    if(this.app.saving)return
    this.orbit.fov=clamp(this.orbit.fov+step,18,72)
    this.app.invalidate()
  }
  show(page,select=0){
    this.app.clearInput()
    this.app.audio.paused(true)
    this.gesture.clear()
    this.page=page
    this.index=select
    this.root.hidden=false
    $('hud').hidden=true
    const narrow=['pause','photo'].includes(page)
    this.root.className=page+(narrow?'':' wide')
    if(page==='photo'){
      this.photoIndex=this.app.prefs.camera===4?interiorFirst:0
      this.orbit=photoView(this.photoIndex,this.app.state.carId)
    }else if(page==='garage'||page==='workshop'){
      this.targetOrbit=null
      if(!this.orbit?.garage)this.orbit={...PART_ORBITS.full}
    }else if(page==='mpHub'){
      this.targetOrbit=null
      this.orbit={azimuth:.62,pitch:.16,radius:5.4,height:.82,fov:44,shift:-.22}
    }else if(page==='finish'){
      this.orbit={azimuth:-.412,pitch:.176,radius:5.72,height:1.04,fov:46,shift:.186,finish:true}
    }else this.orbit={azimuth:.137,pitch:.246,radius:5.89,height:.966,fov:43,shift:.194}
    this.build()
    this.app.invalidate()
  }
  go(page,select=0){
    this.history.push([this.page,this.index])
    this.show(page,select)
  }
  back(){
    if(!this.page)return
    if(this.page==='lobby')this.app.duo.closeWaiting()
    if(this.page==='mpQuick'&&this.app.mp.searchState)this.app.mp.cancelSearch()
    if(this.page==='duoFinish'){this.app.duo.disconnect();return}
    if(this.history.length){
      const [p,i]=this.history.pop()
      this.show(p,i)
    }else if(this.page==='finish')this.app.restart()
    else this.close()
  }
  close(){
    this.page=''
    this.history=[]
    this.root.hidden=true
    this.root.replaceChildren()
    this.app.clearInput()
    this.app.audio.paused(false)
    $('hud').hidden=this.app.hideHud
    this.app.invalidate()
  }
  build(){
    const {state:s,prefs:p}=this.app
    const event=s.racing||s.competing
    const labelsMap={friends:'Friends & Account',leaderboard:'Leaderboards',profile:'Profile & Badges',credits:'Credits',mpHub:'Home',mpQuick:'Quick Match',mpPrivate:'Private Room',mpLobby:'Multiplayer Lobby',lobby:'Private drive',duoFinish:'Punta Stella',exitPair:'End drive?',pause:'Pause',race:'Road race',standings:'Standings',endRace:'Leave race',settings:'Settings',garage:'Garage',workshop:'Design',controls:'Controls',route:'The route',lookouts:'Scenic starts',viewpoint:'Travel',trial:'Time trial',finish:'Finish',splits:'Sector times',restart:'Restart',endTrial:'Leave trial',travel:'Travel',bookmark:'Continue'}
    const km=km=>(km*(p.imperial?.621371:1)).toFixed(1)+(p.imperial?' mi':' km')
    const car=lineup[s.carId]
    const mark=this.app.journey.option(s)
    const bookmark=mark?row('bookmark','Saved drive','pin',km(mark/1000)):''
    const times=s.sectorTimes.length?row('splits','Sector times','flag'):''
    const normalHints=hints(['resume','Drive','W'],['select','Select','Enter'],['back','Back','Esc'])
    const backHint=hints(['select','Select','Enter'],['back','Back','Esc'])
    let body='',footer=normalHints
    if(this.page==='pause'){
      const challenge=s.competing?row('standings','Standings','chequers',s.race.place+' / '+s.race.total)+row('endRace','Leave race','road'):
        (s.racing?'':row('race','Road race','chequers'))+row('trial',s.racing?'Leave time trial':'Time trial','timer')
      const mpLobbyBtn=!event&&!s.pair&&this.app.mp.room?row('mp-open-lobby','Return to lobby','duo',this.app.mp.room.code):''
      body='<nav>'+row('resume','Solo Drive','resume')+(event&&s.started?'':row('garage','Garage','car'))+
        mpLobbyBtn+
        (!event&&this.app.mp.online&&!this.app.mp.room?row('mp-open-quick','Quick Match','duo')+row('mp-open-private','Private Room','duoKey'):'')+
        bookmark+row('route','Route map','pin')+challenge+times+
        row('repairDrive','Repair car','restart','R')+
        row('photo','Photo mode','photo')+row('leaderboard','Leaderboard','chequers')+row('friends','Friends','duo')+row('profile','Profile & Badges','check')+row('settings','Settings','tune')+row('controls','Controls','controls')+row('credits','Credits','flag')+row('mpHub','Home screen','left')+row('restart','Restart','restart')+'</nav>'
      if(s.mp){
        body='<nav>'+row('resume','Resume','resume')+
          row('repairDrive','Repair car','restart','R')+
          row('mp-open-lobby','Room & players','duo')+
          row('mp-regroup','Regroup to nearest','pin')+
          row('photo','Photo mode','photo')+row('settings','Settings','tune')+row('controls','Controls','controls')+
          row('mp-leave','Leave multiplayer','close')+'</nav>'
      }
      if(s.pair){
        const t=s.pair.peer
        body='<nav>'+row('resume','Resume','resume')+
          row('repairDrive','Repair car','restart','R')+
          (t.active?row('duo-regroup','Regroup','duo'): '')+
          row('photo','Photo mode','photo')+row('settings','Settings','tune')+row('controls','Controls','controls')+
          row('exitPair','End private drive','close')+'</nav>'
      }
      footer=hints(['select','Select','Enter'],['resume','Resume','Esc'])
      if(matchMedia('(pointer:coarse)').matches){
        const shortcuts=[['repairDrive','Repair','R']]
        if(!event)shortcuts.unshift(['pilotDrive',s.autopilot?'Stop cruise':'Cruise','V'])
        footer=hints(...shortcuts)
      }
    }
    if(this.page==='lobby'){
      body=this.app.duo.markup(adjust)
      footer=this.app.duo.waiting?(!this.app.duo.busy?'':hints(['back','Cancel','Esc'])):hints(['back','Back','Esc'])
    }
    if(this.page==='mpHub'||this.page==='mpQuick'||this.page==='mpPrivate'||this.page==='mpLobby'){
      body=this.app.mp.markup(this.page,adjust)
      footer=this.page==='mpHub'?'':hints(['back','Back','Esc'])
    }
    if(this.page==='credits'){
      body='<div class="stack lobbyBody">'+
        '<div class="dataRows">'+
        '<div><span>Created By</span><b>Sai Amrutkar</b></div>'+
        '<div><span>Game Tester</span><b>Ishaan Podder</b></div>'+
        '</div>'+
        '<p class="driveNote">Built for up to 32 simultaneous drivers on Passo Sera. Thanks for playing!</p>'+
        row('back','Back','left')+
        '</div>'
      footer=''
    }
    if(this.page==='friends'){
      const prog=this.app.progress.data
      const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
      const listHtml=prog.friends.length
        ? prog.friends.map(f=>'<div class="friendRow"><span><b>'+esc(f.name)+'</b> <small>'+esc(f.code)+'</small></span><button class="mpKick" data-action="rm-friend-'+esc(f.code)+'">Remove</button></div>').join('')
        : '<div><span>No friends added yet</span><b>—</b></div>'
      const gBtn=prog.googleUser
        ? '<div class="mpKeyBadge">'+icon('check',16)+'<span>'+esc(prog.googleUser.provider||'Email')+': '+esc(prog.googleUser.email)+'</span><button data-action="email-signout">Sign out</button></div>'
        : '<label for="gmailIn" class="driveTag">Sign in with Gmail / Email</label>'+
          '<input id="gmailIn" class="mpInput" type="email" maxlength="80" placeholder="you@gmail.com" autocomplete="email">'+
          '<input id="gmailNameIn" class="mpInput" maxlength="20" placeholder="Display name (optional)">'+
          row('google-signin','Sign in with Gmail','duoKey')
      body='<div class="stack lobbyBody">'+
        gBtn+
        '<p class="driveNote">Your Friend Code: <b>'+esc(prog.friendCode)+'</b> (share this so friends can filter Leaderboards together!)</p>'+
        row('copy-fcode','Copy my Friend Code','duoCopy')+
        '<label for="friendCodeIn" class="driveTag">Add friend by code</label>'+
        '<input id="friendCodeIn" class="mpInput" maxlength="8" placeholder="STR-AB12">'+
        '<input id="friendNameIn" class="mpInput" maxlength="20" placeholder="Friend nickname">'+
        row('add-friend','Add Friend','check')+
        '<div class="kicker">My Friends ('+prog.friends.length+')</div><div class="dataRows">'+listHtml+'</div>'+
        row('leaderboard','Friends Leaderboard','chequers')+
        row('back','Back','left')+'</div>'
      footer=''
    }
    if(this.page==='leaderboard'){
      const tab=this.boardTab||'global'
      const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
      const tabs='<div class="mpTabs" role="tablist">'+
        '<button data-action="lb-global" role="tab" aria-selected="'+(tab==='global')+'">Global</button>'+
        '<button data-action="lb-friends" role="tab" aria-selected="'+(tab==='friends')+'">Friends</button>'+
        '<button data-action="lb-solo" role="tab" aria-selected="'+(tab==='solo')+'">Solo Best</button></div>'
      let rows=''
      if(tab==='solo'){
        const list=this.app.progress.data.bestTimes
        rows=list.length?list.map((t,i)=>'<div><span>#'+(i+1)+' '+esc(t.car)+'</span><b>'+timeStr(t.sec)+'</b></div>').join(''):'<div><span>Finish a Time Trial to post your best!</span><b>—</b></div>'
      }else if(tab==='friends'){
        const list=this.app.mp?.friendTimes||[]
        rows=list.length?list.map((t,i)=>'<div><span>#'+(i+1)+' '+esc(t.name)+' ['+esc(t.plate||'STRADA')+'] · '+esc(lineup[t.carId]?.name||'Car')+'</span><b>'+timeStr(t.sec)+'</b></div>').join(''):'<div><span>Add friends &amp; finish a Time Trial to compare!</span><b>—</b></div>'
      }else{
        const list=this.app.mp?.globalTimes||[]
        rows=list.length?list.map((t,i)=>'<div><span>#'+(i+1)+' '+esc(t.name)+' ['+esc(t.plate||'STRADA')+'] · '+esc(lineup[t.carId]?.name||'Car')+'</span><b>'+timeStr(t.sec)+'</b></div>').join(''):'<div><span>'+(this.app.mp?.online?'No global times posted yet':'Connect online for global times')+'</span><b>—</b></div>'
      }
      body='<div class="stack lobbyBody">'+tabs+'<div class="dataRows">'+rows+'</div>'+
        '<p class="driveNote">Complete a Time Trial (0→24 km) to climb the board automatically.</p>'+
        row('back','Back','left')+'</div>'
      footer=''
    }
    if(this.page==='profile'){
      const prog=this.app.progress.data
      const xp=this.app.progress.xpProgress
      const badges=ACHIEVEMENTS.map(b=>{
        const got=prog.badges.includes(b.id)
        return '<div><span>'+(got?'✓ ':'○ ')+b.title+' <small>('+b.desc+')</small></span><b>'+(got?'UNLOCKED':'+'+b.reward+' ◉')+'</b></div>'
      }).join('')
      const dailyHtml=DAILY_CHALLENGES.map(c=>{
        const done=prog.daily.claimed.includes(c.id)
        const cur=c.id==='d_km'?prog.daily.km.toFixed(1):c.id==='d_spd'?prog.daily.maxSpd:prog.daily.actions
        return '<div><span>'+(done?'✓ ':'○ ')+c.title+' <small>('+cur+'/'+c.target+' '+c.unit+')</small></span><b>'+(done?'CLAIMED':'+'+c.reward+' ◉')+'</b></div>'
      }).join('')
      const timesHtml=prog.bestTimes.length
        ? prog.bestTimes.slice(0,5).map((t,i)=>'<div><span>#'+(i+1)+' '+t.car+'</span><b>'+timeStr(t.sec)+'</b></div>').join('')
        : '<div><span>No time trial records yet</span><b>—</b></div>'
      const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
      body='<div class="stack lobbyBody">'+
        stats([['Driver Level','Lv '+xp.lv+' ('+xp.cur+'/'+xp.need+' XP)'],['Strada Coins',prog.coins+' ◉'],['Distance driven',prog.totalKm.toFixed(1)+' km'],['Top speed',prog.topSpeed+' km/h'],['Friend Code',esc(prog.friendCode)],['Number plate',esc(prog.plate)],['Interior trim',INTERIOR_TRIMS[prog.interior]]])+
        '<div class="kicker">Driver Portrait</div><div class="avatarGrid">'+
        DRIVER_PORTRAITS.map((av,i)=>'<button type="button" class="avatarOpt'+(i===(prog.avatar||0)?' on':'')+'" data-action="avatar-'+i+'"><span class="avatarOrb" style="background:'+av.bg+'">'+av.glyph+'</span><span>'+av.name+'</span></button>').join('')+
        '</div>'+
        '<label for="plateInput" class="driveTag">Custom Number Plate</label>'+
        '<input id="plateInput" class="mpInput" maxlength="8" placeholder="STRADA" value="'+esc(prog.plate)+'">'+
        row('save-plate','Save Plate','check')+
        adjust('interior-trim','Interior Trim',INTERIOR_TRIMS[prog.interior])+
        adjust('flame-color','Nitro Flame',NITRO_FLAMES[prog.flameColor||0].name)+
        '<label for="redeemInput" class="driveTag">Redeem Code</label>'+
        '<input id="redeemInput" class="mpInput" maxlength="20" placeholder="Enter code">'+
        row('redeem-code','Redeem Code','duoKey')+
        '<div class="kicker">Daily Challenges</div><div class="dataRows dailyRows">'+dailyHtml+'</div>'+
        '<div class="kicker">Funny Achievements ('+prog.badges.length+'/'+ACHIEVEMENTS.length+')</div><div class="dataRows">'+badges+'</div>'+
        '<div class="kicker">Best Time Trial Runs</div><div class="dataRows">'+timesHtml+'</div>'+
        row('leaderboard','Open Global &amp; Friends Leaderboard','chequers')+
        row('back','Back','left')+'</div>'
      footer=''
    }
    if(this.page==='duoFinish'||this.page==='exitPair'){
      const done=this.page==='duoFinish'
      body='<div class="stack"><p class="driveNote">'+(done?'You reached the lighthouse. Stay connected while the other car finishes, or end the drive for both cars.':'Both drivers will return to solo mode.')+'</p>'+
        (done?'':row('resume','Keep driving','resume'))+row('duo-leave','End for both','close')+'</div>'
      footer=done?'':backHint
    }
    if(this.page==='controls'){
      const bindRows=[
        ['throttle','Accelerate'],['brake','Brake / Reverse'],['left','Steer Left'],['right','Steer Right'],
        ['hand','Handbrake'],['recover','Repair & Recover'],['camera','Switch Camera'],
        ['engine','Engine Start / Off'],['spoiler','Spoiler Mode'],['engineMode','Engine Mode'],
      ]
      const kb=p.keybinds||DEFAULT_KEYBINDS
      const rebindHtml=bindRows.map(([act,label])=>row('rebind-'+act,label,'controls',this.rebinding===act?'Press a key…':prettyKey(kb[act]||DEFAULT_KEYBINDS[act]))).join('')
      body='<div class="stack"><div class="kicker">Click any control to rebind (Esc cancels)</div>'+rebindHtml+row('reset-keys','Reset default keys','restart')+
        '<div class="detail">Nitro · Shift &nbsp; · &nbsp; Full Map · Tab &nbsp; · &nbsp; Shift Gears · Z / X &nbsp; · &nbsp; Cruise · V &nbsp; · &nbsp; Look · Q / E / B &nbsp; · &nbsp; Audio · M / N &nbsp; · &nbsp; Photo · P &nbsp; · &nbsp; HUD · H</div>'+
        '<div class="detail">Controller · Left stick to steer. Triggers for throttle/brake. A handbrake, Y camera, X repair, R3 Nitro, LB/RB shift in Paddles mode.</div></div>'
      if(matchMedia('(pointer:coarse)').matches){
        const sliding=p.steering===0
        body='<div class="stack touchGuide">'+
          [['steer','Steer',sliding?'Slide the wheel left or right. Release to centre it.':'Hold either direction. Slide between the two buttons to turn.'],
          ['brake','Pedals','Press the tall pedal for power or the wide one to brake. Hold the brake at a stop to reverse. Slide down to ease off.'],
          ['rear','Cameras','Tap the viewfinder to switch views. Hold the mirror to look behind you.'],
          ['tune','Customise','Open Settings and select Touch to move the pedals or change steering and control size.'],
          ['restart','Repair','Tap a damage warning to repair your car. You can also choose Repair from Pause.']].map(([pic,title,desc])=>
            '<div>'+icon(pic)+'<div><b>'+title+'</b><p>'+desc+'</p></div></div>').join('')+'</div>'
      }
      footer=hints(['back','Back','Esc'])
    }
    if(this.page==='settings'){
      body=preferenceRows(this.app,labels,this.group)
      footer=hints(['nextTab','Category','Q / E'],['decrease','Less','←'],['increase','More','→'],['back','Back','Esc'])
    }
    if(this.page==='garage'){
      const paint=p.paints[s.carId]
      const isHex=typeof paint==='string'
      const paintName=isHex?'Custom '+paint.toUpperCase():colours[paint][0]
      const paintHex=isHex?paint:colours[paint][1]
      const prog=this.app.progress
      const up=prog.carUpgrades(s.carId)
      const pips=lv=>'●'.repeat(lv)+'○'.repeat(5-lv)
      const upgradeRows=UPGRADE_SECTIONS.map(sec=>{
        const lv=up[sec.key]||0
        const cost=lv<5?UPGRADE_COSTS[lv+1]+' ◉':'MAX'
        return row('buy-'+sec.key,sec.label+' · '+pips(lv),sec.icon,cost)
      }).join('')
      body='<div class="stack"><div class="garageCoinBar"><span>STRADA COINS</span><strong>'+prog.data.coins+' ◉</strong></div><div class="kicker">Plate: '+prog.data.plate+'</div><div class="subhead">'+car.name+'</div><div class="detail">'+car.type+'</div>'+
       stats([['Power',Math.round(car.power*prog.engineMult(s.carId))+' hp'],['Grip',Math.round(prog.tyreMult(s.carId)*100)+'%'],['Brakes',Math.round(prog.brakeMult(s.carId)*100)+'%'],['Spoiler',SPOILER_MODES[p.spoiler||0]],['Top speed',Math.round(car.speed*prog.engineMult(s.carId)*(p.imperial?.621371:1))+(p.imperial?' mph':' km/h')]])+
       '<div class="kicker">Performance Tuning (Each Section Lv 0–5)</div>'+upgradeRows+
       adjust('flame-color','Nitro Flame','<i class="flameSwatch" style="background:'+NITRO_FLAMES[prog.data.flameColor||0].css+'"></i>'+NITRO_FLAMES[prog.data.flameColor||0].name,'chequers')+
       '<div class="kicker">'+paintName+'</div><div class="swatches">'+colours.map(([label,hex],i)=>'<button data-action="paint-'+i+'" aria-label="'+label+'" title="'+label+'" class="swatch '+(i===paint?'on':'')+'" style="--color:'+hex+'"></button>').join('')+'</div>'+
       '<label class="colorPickRow"><span>Custom Paint Colour</span><input id="customPaintPick" type="color" value="'+paintHex+'" aria-label="Pick custom paint colour"></label>'+
       lineup.map((v,i)=>row('car-'+i,v.name,'#0'+(i+1),s.carId===i?icon('check'):'')).join('')+
       row('workshop','Paint, Livery & Wheels','tune',icon('arrow',15))+'</div>'
      footer=hints(['decrease','Paint','←'],['increase','Paint','→'],['front','Rotate','C'],['back','Done','Esc'])
    }
    if(this.page==='workshop'){
      const paint=p.paints[s.carId]
      const isHex=typeof paint==='string'
      const paintName=isHex?'Custom '+paint.toUpperCase():colours[paint][0]
      const paintHex=isHex?paint:colours[paint][1]
      const order=p.designs[s.carId]
      body='<div class="stack"><div class="kicker">Verona &nbsp; / &nbsp; '+car.name+'</div><div class="subhead">'+paintName+(order[0]===2?' &nbsp; Nº '+raceNumbers[s.carId]:'')+'</div>'+
        '<div class="swatches">'+colours.map(([label,hex],i)=>'<button data-action="paint-'+i+'" aria-label="'+label+'" title="'+label+'" class="swatch '+(i===paint?'on':'')+'" style="--color:'+hex+'"></button>').join('')+'</div>'+
        '<label class="colorPickRow"><span>Custom Paint Colour</span><input id="customPaintPick" type="color" value="'+paintHex+'" aria-label="Pick custom paint colour"></label>'+
        adjust('repaint','Colour',paintName)+
        designOptions.map((choices,i)=>adjust('order-'+i,['Livery','Finish','Wheels'][i],choices[order[i]])).join('')+
        row('factory','Restore original','restart')+'</div>'
      footer=hints(['decrease','Prev','←'],['increase','Next','→'],['front','Rotate','C'],['back','Done','Esc'])
    }
    if(this.page==='route'){
      body='<div class="stack"><div class="kicker">Passo Sera &nbsp; / &nbsp; '+km(24)+'</div><canvas id="routeMap" width="932" height="224"></canvas>'+bookmark+
       (event?'':row('lookouts','Scenic starts','view',icon('arrow',15)))+
       sections.map((v,i)=>row('sector-'+i,v.name,'#0'+(i+1),km(i*4))).join('')+
       '<p class="detail">'+(event?'Finish or leave the event to start from a different section.':'Choose a section to start a new drive there.')+'</p></div>'
      footer=backHint
    }
    if(this.page==='lookouts'){
      body='<div class="stack"><div class="kicker">Passo Sera &nbsp; / &nbsp; '+km(24)+'</div>'+
        lookouts.map(({d,name},i)=>row('site-'+i,name,'#'+String(i+1).padStart(2,'0'),km(d/1000))).join('')+'</div>'
      footer=backHint
    }
    if(this.page==='viewpoint'){
      const site=lookouts[this.site]
      body='<div class="stack"><div class="kicker">'+site.section+' &nbsp; / &nbsp; '+km(site.d/1000)+'</div><div class="subhead">'+site.name+'</div>'+
        '<div class="detail">'+site.description+'</div><br>'+row('siteNow','Start drive','resume')+row('back','Back','left')+'</div>'
      footer=backHint
    }
    if(this.page==='race'){
      const tModes=[0,2,4,5,10]
      const tLabel=p.raceMinutes>0?p.raceMinutes+' min (Distance Rush)':'24 km (Finish First)'
      body='<div class="stack"><div class="kicker">Passo Sera &nbsp; / &nbsp; '+(p.raceMinutes>0?p.raceMinutes+' MIN':km(24))+'</div><div class="subhead">Six cars to '+finishName+'</div>'+
        '<div class="detail">'+(p.raceMinutes>0?'Cover the greatest distance before time runs out!':'Start on throttle. The first car across the line wins.')+' Watch for wet braking zones and slower cars in the tunnels.</div>'+
        raceTable(s,p)+row('raceNow','Start race','chequers')+
        adjust('set-difficulty','Difficulty',difficultyNames[p.difficulty])+
        adjust('set-raceMinutes','Race format',tLabel)+
        row('back','Back','left')+'</div>'
      footer=''
    }
    if(this.page==='standings'){
      body='<div class="stack"><div class="kicker">'+difficultyNames[s.race.difficulty]+' &nbsp; / &nbsp; '+km(24)+'</div><div class="subhead">'+(s.finished?raceResult(s):timeStr(s.timing))+'</div>'+
        raceTable(s,p)+row('back','Back','left')+'</div>'
      footer=backHint
    }
    if(['restart','trial','endTrial','endRace','travel','bookmark'].includes(this.page)){
      const message={
        restart:['Back to the start','This will restart the entire route.','Restart','restartNow'],
        trial:['One road. Six sectors.','Drive all '+km(24)+' to '+finishName+' against the clock. Traffic and cruise are off. Impacts and recoveries add time. The clock starts on throttle.','Start time trial','trialNow'],
        endRace:['Switch to free drive','End this race and continue from here in a repaired car.','Leave race','endRaceNow'],
        endTrial:['Switch to free drive','End this attempt and continue driving from here.','Leave time trial','endTrialNow'],
        bookmark:[sections[Math.floor(mark/STAGE)].name,'Pick up at '+km(mark/1000)+' in the '+car.name+'. You’ll start parked with a repaired car.','Continue drive','bookmarkNow'],
        travel:[sections[this.choice||0].name,'Start a new drive here with your current car and paint.','Start drive','travelNow']
      }[this.page]
      const line=this.app.trial.target(p.rival)
      const rival=line===this.app.trial.best&&line?'Best ghost':line?(p.rival===0?'Auto':'Pace car'):'Off'
      body='<div class="stack"><div class="subhead">'+message[0]+'</div><div class="detail">'+message[1]+'</div>'+
        (this.page==='trial'?stats([['Personal best',p.best?timeStr(p.best):'—']]):'<br>')+
        row(message[3],message[2],'resume')+(this.page==='trial'?adjust('set-rival','Rival',rival+(line?' · '+timeStr(line.duration):'')):'')+row('back','Back','left')+'</div>'
      footer=backHint
    }
    if(this.page==='splits'){
      body='<div class="stack"><div class="kicker">'+(s.competing?'Road race':s.racing?'Time trial':'Free drive')+' &nbsp; / &nbsp; '+car.name+'</div>'+
        this.app.sectors.table(s,this.app.trial,p)+row('back','Back','left')+'</div>'
      footer=backHint
    }
    if(this.page==='finish'&&s.competing){
      const h=s.race.place===1?'Winner':s.race.place+' of '+s.race.total
      labelsMap.finish=h
      const gapHtml=s.race.place>1&&s.race.leaderGapTime!=null?' &nbsp; <small>+'+s.race.leaderGapTime.toFixed(3)+' s</small>':''
      body='<div class="stack"><div class="kicker">'+difficultyNames[s.race.difficulty]+' &nbsp; / &nbsp; '+finishName+' &nbsp; / &nbsp; '+km(24)+'</div>'+
        '<div class="subhead">'+timeStr(s.timing)+gapHtml+'</div>'+
        raceTable(s,p)+row('restartNow','Race again','restart')+times+row('freeNow','Free drive','road')+row('photo','Photo mode','photo')+'</div>'
      footer=hints(['select','Select','Enter'])
    }else if(this.page==='finish'){
      body='<div class="stack"><div class="kicker">'+(s.racing?(this.app.record?'New personal best':'Time trial'):'Drive complete')+'</div><div class="subhead">'+finishName+'</div>'+
        stats([['Distance',km((LENGTH-s.entry)/1000)],['Time',timeStr(s.timing)],['Peak speed',Math.round(s.peak*(p.imperial?.621371:1))+(p.imperial?' mph':' km/h')],s.racing?['Penalties','+'+s.penalty+' s']:['Overtakes',String(s.passes)]])+
        row('restartNow',s.racing?'Retry trial':'Drive again','restart')+times+(s.racing?row('freeNow','Free drive','road'):row('trialNow','Time trial','timer'))+row('photo','Photo mode','photo')+(s.racing?'':row('route','Route map','pin'))+'</div>'
      footer=hints(['select','Select','Enter'])
    }
    if(this.page==='photo'){
      const seated=!!this.orbit.seat
      const title=photoLabels[this.photoIndex]+(seated?' · Drag to look around':' · Drag to orbit')
      const focus=seated?cabinFocus:focusLabels
      this.root.innerHTML='<div class="tip">'+title+' &nbsp; · &nbsp; Scroll or pinch to zoom</div>'+
        '<div class="focusRing"><button data-action="aperture" aria-label="Aperture" title="Aperture (F)">'+icon('iris',18)+apertures[this.orbit.aperture]+'</button>'+
        (this.orbit.aperture?'<button data-action="focus" aria-label="Focus distance" title="Focus distance (G)">'+icon('view',17)+focus[this.orbit.focus]+'</button>':'')+'</div><div class="hints">'+
        ['front','set-sky','download','back'].map((a,i)=>'<button data-action="'+a+'">'+icon(['view','sun','save','close'][i])+' '+['Camera','Light','Save photo','Exit'][i]+'</button>').join('')+'</div>'
    }else{
      const meta=car.name+'<i></i><span class="dim">'+km(s.d/1000)+'</span>'
      this.root.innerHTML='<div class="panel">'+brand+'<h1>'+labelsMap[this.page]+'</h1>'+body+'</div><div class="breadcrumb">'+meta+'</div>'+footer
    }
    if(this.page==='lobby')this.app.duo.bind()
    if(this.page==='mpQuick'||this.page==='mpPrivate'||this.page==='mpLobby')this.app.mp.bind()
    if(this.page==='route')drawRoute(s,p.imperial,mark)
    this.items=Array.from(this.root.querySelectorAll('.row'))
    // Keep headings visible on short screens when opening a page. Otherwise
    // scrolling the first action into view skips the brief above a race grid.
    this.highlight(this.index,false,this.index!==0)
  }
  highlight(i,notify=true,scroll=true){
    if(!this.items?.length)return
    const len=this.items.length
    i=(i+len)%len
    if(i!==this.index&&notify)this.app.audio.cue('tap')
    this.index=i
    this.items.forEach((b,k)=>b.classList.toggle('selected',k===i))
    if(this.page==='settings'){
      const [, ,help]=groups[this.group][1][i]
      const text=this.root.querySelector('.optionHelp')
      if(text)text.textContent=help
    }
    if(scroll&&this.page!=='splits')this.items[i].scrollIntoView({block:'nearest'})
  }
  move(step){
    if(this.page==='photo'){
      if(this.app.saving)return
      this.orbit.pitch+=step*.055
      if(this.orbit.seat)limitView(this.orbit)
      else this.orbit.pitch=clamp(this.orbit.pitch,.034,1.36)
      this.app.invalidate()
    }else if(!this.items?.length||this.page==='splits'){
      const box=this.root.querySelector('.stack')
      if(box)box.scrollTop+=step*64
    }else this.highlight(this.index+step)
  }
  key(code){
    if(this.page==='settings'&&(code==='KeyQ'||code==='KeyE')){
      this.act('tab-'+((this.group+groups.length+(code==='KeyQ'?-1:1))%groups.length))
      return
    }
    if(code==='Escape'||code==='KeyP'&&this.page==='photo'){this.act('back');return}
    if(this.page==='photo'&&(code==='KeyF'||code==='KeyG')){
      this.act(code==='KeyF'?'aperture':'focus');return
    }
    if(code==='KeyC'&&['photo','garage','workshop'].includes(this.page)){
      this.targetOrbit=null
      this.act('front');return
    }
    if(code==='KeyW'&&this.page==='pause'){this.act('resume');return}
    if(code==='ArrowDown'||code==='KeyS')this.move(1)
    if(code==='ArrowUp'||code==='KeyW')this.move(-1)
    if(code==='ArrowLeft'||code==='KeyA')this.act('decrease')
    if(code==='ArrowRight'||code==='KeyD')this.act('increase')
    if(code==='Enter'||code==='Space')this.act(this.page==='photo'?'download':'select')
    if(this.page==='photo'&&(code==='Equal'||code==='NumpadAdd'))this.zoom(-2)
    if(this.page==='photo'&&(code==='Minus'||code==='NumpadSubtract'))this.zoom(2)
  }
  async act(name,step=1){
    const app=this.app,p=app.prefs,s=app.state
    const event=s.racing||s.competing
    if(this.busy||this.page==='photo'&&app.saving&&name!=='back'&&name!=='resume')return
    if(this.page==='settings'&&name==='nextTab')name='tab-'+((this.group+1)%groups.length)
    if(this.page==='settings'&&name.startsWith('tab-')){
      const index=Number(name.slice(4))
      if(groups[index]){
        this.group=index;this.index=0;this.build();app.audio.cue('tap')
      }
      return
    }
    if(name==='save-plate'){
      const el=document.getElementById('plateInput')
      app.progress.setPlate(el?.value||'STRADA')
      app.applyPrefs()
      if(app.mp?.room)app.mp.client.updateProfile(app.mp.profile())
      app.audio.cue('confirm')
      this.build()
      return
    }
    if(name==='flame-color'){
      app.progress.setFlameColor((app.progress.data.flameColor||0)+step)
      app.applyPrefs()
      app.audio.cue('tap')
      this.build()
      return
    }
    if(name==='interior-trim'){
      app.progress.setInterior(app.progress.data.interior+step)
      app.applyPrefs()
      app.audio.cue('tap')
      this.build()
      return
    }
    if(name==='redeem-code'){
      const val=document.getElementById('redeemInput')?.value||''
      const res=app.progress.redeemCode(val)
      app.hud.toast(res.msg,3)
      if(res.ok)app.audio.cue('confirm')
      this.build()
      return
    }
    if(name==='set-raceMinutes'){
      const tModes=[0,2,4,5,10]
      const cur=Math.max(0,tModes.indexOf(p.raceMinutes||0))
      p.raceMinutes=tModes[(cur+step+tModes.length)%tModes.length]
      app.save()
      this.build()
      return
    }
    if(name.startsWith('buy-')){
      const kind=name.slice(4)
      if(PART_ORBITS[kind])this.targetOrbit={...PART_ORBITS[kind]}
      const res=app.progress.buyUpgrade(s.carId,kind,(m,t)=>app.hud.toast(m,t))
      if(!res.ok)app.hud.toast(res.error,2)
      else{
        app.applyPrefs()
        app.hud.toast('Upgraded '+kind+' to Lv '+res.level+'!',2)
      }
      this.build()
      return
    }
    if(name==='copy-fcode'){
      try{await navigator.clipboard.writeText(app.progress.data.friendCode);app.hud.toast('Copied '+app.progress.data.friendCode,2)}catch{app.hud.toast(app.progress.data.friendCode,3)}
      return
    }
    if(name==='add-friend'){
      const c=document.getElementById('friendCodeIn')?.value||''
      const n=document.getElementById('friendNameIn')?.value||''
      const res=app.progress.addFriend(c,n)
      if(!res.ok)app.hud.toast(res.error,2.5)
      else{app.hud.toast('Added '+res.friend.name+'!',2);app.audio.cue('confirm')}
      this.build()
      return
    }
    if(name.startsWith('rm-friend-')){
      app.progress.removeFriend(name.slice(10))
      app.audio.cue('tap')
      this.build()
      return
    }
    if(name.startsWith('avatar-')){
      app.progress.setAvatar(Number(name.slice(7))||0)
      app.audio.cue('tap')
      this.build()
      return
    }
    if(name==='email-signout'){
      app.progress.signOutEmail()
      app.hud.toast('Signed out.',1.8)
      app.audio.cue('back')
      this.build()
      return
    }
    if(name==='google-signin'){
      const email=document.getElementById('gmailIn')?.value||''
      const gname=document.getElementById('gmailNameIn')?.value||''
      const res=app.progress.signInEmail(email,gname)
      if(!res.ok){app.hud.toast(res.error,2.8);return}
      if(res.user.name&&app.mp)app.mp.name=res.user.name
      app.hud.toast('Signed in as '+res.user.email+' ('+res.user.provider+')',2.6)
      app.audio.cue('confirm')
      this.build()
      return
    }
    if(name==='lb-global'||name==='lb-friends'||name==='lb-solo'){
      this.boardTab=name.slice(3)
      this.build()
      if(app.mp?.online&&this.boardTab==='global'){
        app.mp.client.fetchLeaderboard().then(list=>{app.mp.globalTimes=list;if(this.page==='leaderboard')this.build()})
      }else if(app.mp?.online&&this.boardTab==='friends'){
        const codes=[app.progress.data.friendCode,...app.progress.data.friends.map(f=>f.code)]
        app.mp.client.fetchLeaderboard(codes).then(list=>{app.mp.friendTimes=list;if(this.page==='leaderboard')this.build()})
      }
      return
    }
    if(name==='reset-keys'){
      p.keybinds={...DEFAULT_KEYBINDS}
      app.save()
      this.rebinding=null
      app.audio.cue('tap')
      this.build()
      return
    }
    if(name.startsWith('rebind-')){
      const act=name.slice(7)
      this.rebinding=act
      this.build()
      app.input.rebinding=code=>{
        this.rebinding=null
        if(code){p.keybinds[act]=code;app.save();app.audio.cue('confirm')}
        this.build()
      }
      return
    }
    if(name.startsWith('mp-')){
      app.audio.cue('tap')
      const sub=name.slice(3)
      if(sub==='resume'){this.close();return}
      await app.mp.act(sub,step)
      return
    }
    if(name.startsWith('duo-')){
      app.audio.cue('tap')
      await app.duo.act(name.slice(4),step)
      return
    }
    if(name==='lobby'&&(event||s.pair||s.mp||!app.duo.online))return
    if(name==='garage'&&this.page==='mpHub'){
      if(s.mp){app.mp.leaveSession(false)}
      if(s.pair){app.duo.disconnect()}
      if(s.competing||s.racing){s.mode='drive';s.started=false;s.finished=false}
      this.go('garage',s.carId)
      return
    }
    if((s.pair||s.mp)&&['set-traffic','set-sky','set-weather','set-cinematic','set-rival','garage','route','race','trial','restart','restartNow'].includes(name))return
    if(name==='select'){
      if(this.items[this.index])this.act(this.items[this.index].dataset.action,step)
      return
    }
    if(name==='increase'||name==='decrease'){
      const right=name==='increase'
      if(this.page==='garage'){
        const cur=typeof p.paints[s.carId]==='number'?p.paints[s.carId]:0
        this.act('paint-'+((cur+colours.length+(right?1:-1))%colours.length))
      }else if(this.page==='photo'){
        this.orbit.azimuth+=right?.139:-.139;limitView(this.orbit);app.invalidate()
      }else if(this.page==='lobby'&&['duo-car','duo-sector'].includes(this.items[this.index]?.dataset.action))this.act('select',right?1:-1)
      else if(['mpQuick','mpPrivate','mpLobby'].includes(this.page)&&['mp-car','mp-sector','mp-sky','mp-weather','mp-mode'].includes(this.items[this.index]?.dataset.action))this.act('select',right?1:-1)
      else if(this.page==='settings'||this.page==='workshop'&&this.items[this.index]?.dataset.action!=='factory')this.act('select',right?1:-1)
      else if(this.page==='trial')this.act('set-rival',right?1:-1)
      else if(this.page==='race')this.act('set-difficulty',right?1:-1)
      return
    }
    if((name==='repairDrive'||name==='pilotDrive')&&this.page==='pause'){
      this.close()
      app.action(name==='repairDrive'?'recover':'pilot')
      return
    }
    if(name==='back'||name==='resume'){
      app.audio.cue('back')
      if(name==='back')this.back()
      else this.close()
      return
    }
    if(name==='aperture'||name==='focus'){
      if(this.page!=='photo'||app.saving||name==='focus'&&!this.orbit.aperture)return
      const n=name==='focus'?(this.orbit.seat?cabinFocus:focusLabels).length:apertures.length
      this.orbit[name]=(this.orbit[name]+step+n)%n
      this.build();app.invalidate();app.audio.cue('tap');return
    }
    if(name==='front'){
      if(this.page==='photo'){
        if(app.saving)return
        this.photoIndex=(this.photoIndex+1)%photoCount
        this.orbit=photoView(this.photoIndex,s.carId,this.orbit)
        this.build()
      }else this.orbit.azimuth=Math.cos(this.orbit.azimuth)>0?2.385:.759
      app.invalidate();return
    }
    if(name==='download'){
      app.photo();app.audio.cue('confirm');return
    }
    if(name.startsWith('set-')){
      const key=name.slice(4)
      if(lockReason(app,key))return
      if(event&&(key==='traffic'||key==='cinematic'||key==='difficulty')||s.competing&&key==='rival')return
      if(key==='fullscreen'){await app.fullscreen()}
      else if(key==='sfx'||key==='music'){
        p[key]=clamp(Math.round(100*p[key]+step*5),0,100)/100
        p.muted=false
      }else if(labels[key]){
        const n=labels[key].length
        p[key]=(p[key]+step+n)%n
        if(key==='track'){app.audio.switchTrack(p.track);p.muted=false;if(!p.music)p.music=.35}
      }else if(key==='cinematic'){
        if(!event&&!app.reducedMotion.matches)p.cinematic=!p.cinematic
      }else if(key!=='traffic'||!event)p[key]=!p[key]
      app.applyPrefs()
      this.build();app.audio.cue('tap');return
    }
    app.audio.cue('confirm')
    if(event&&s.started&&(name.startsWith('car-')||name.startsWith('paint-')||name.startsWith('order-')||['factory','repaint','garage','workshop'].includes(name)))return
    if(event&&(name.startsWith('site-')||name.startsWith('sector-')||['siteNow','travelNow','bookmarkNow','race','raceNow','lookouts','trialNow'].includes(name)))return
    if(s.competing&&['trial','endTrial','endTrialNow'].includes(name))return
    if(!s.competing&&['endRace','endRaceNow','standings'].includes(name))return
    if(name==='raceNow'){app.restart(0,'race');return}
    if(name==='endRaceNow'){app.restart(s.d,'drive');return}
    if(name.startsWith('car-')){
      const id=Number(name.slice(4))
      this.busy=true
      try{await app.select(id);this.index=id;this.build()}finally{this.busy=false}
      return
    }
    if(name==='factory'||name==='repaint'||name.startsWith('order-')){
      const id=s.carId
      if(name==='factory'){
        p.designs[id]=designFor()
        p.paints[id]=lineup[id].tint
      }else if(name==='repaint'){
        const cur=typeof p.paints[id]==='number'?p.paints[id]:0
        p.paints[id]=(cur+step+colours.length)%colours.length
      }else{
        const slot=Number(name.slice(6)),n=designOptions[slot].length
        p.designs[id][slot]=(p.designs[id][slot]+step+n)%n
      }
      app.setPaint();this.build();return
    }
    if(name.startsWith('paint-')){
      p.paints[s.carId]=Number(name.slice(6))
      app.setPaint();this.build();return
    }
    if(name.startsWith('site-')){
      const i=Number(name.slice(5))
      if(Number.isInteger(i)&&lookouts[i]){this.site=i;this.go('viewpoint')}
      return
    }
    if(name==='siteNow'){
      const site=lookouts[this.site]
      if(site&&this.page==='viewpoint')app.restart(site.d,'drive')
      return
    }
    if(name.startsWith('sector-')){
      this.choice=Number(name.slice(7));this.go('travel');return
    }
    if(name==='trialNow'){app.restart(0,'trial');return}
    if(name==='freeNow'){app.restart(0,'drive');return}
    if(name==='endTrialNow'){s.mode='drive';app.trial.start(s);s.valid=false;s.penalty=0;app.applyPrefs();this.close();return}
    if(name==='restartNow'){app.restart();return}
    if(name==='bookmarkNow'){
      const d=app.journey.option(s)
      if(d)app.restart(d,'drive')
      else this.back()
      return
    }
    if(name==='travelNow'){app.restart(this.choice*STAGE,'drive');return}
    if(name==='garage')this.go(name,s.carId)
    else if(name==='trial'&&s.racing)this.go('endTrial')
    else{
      this.go(name)
      if(name==='leaderboard'&&app.mp?.online){
        app.mp.client.fetchLeaderboard().then(list=>{
          app.mp.globalTimes=list
          if(this.page==='leaderboard')this.build()
        })
        const codes=[app.progress.data.friendCode,...app.progress.data.friends.map(f=>f.code)]
        app.mp.client.fetchLeaderboard(codes).then(list=>{
          app.mp.friendTimes=list
          if(this.page==='leaderboard')this.build()
        })
      }
    }
  }
}

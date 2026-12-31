import {icon} from './icons.js'
import {clamp} from './route.js'

export const touchLabels={
  steering:['Slider','Buttons'],
  reach:['Short','Standard','Long'],
  controlSize:['Small','Medium','Large'],
  contrast:['Subtle','Standard','Strong']
}
export const groups=[
  ['Video',[
    ['quality','Graphics','Higher detail draws more distant trees, rocks and road furniture.'],
    ['dynamic','Adaptive resolution','Adjust resolution while driving to keep the picture moving smoothly.'],
    ['frameLimit','Frame limit','Display follows your screen’s refresh rate.'],
    ['motion','Motion blur','Soften the road and scenery at speed.'],
    ['fps','Show FPS','Display the average frame rate in the corner.'],
    ['fullscreen','Fullscreen','Use the entire screen when supported by the browser.']
  ]],
  ['Driving',[
    ['assist','Handling','Tour helps you hold a line. Sport gives the rear wheels more freedom to slide.'],
    ['gearbox','Transmission','Shift manually with paddles or let the gearbox choose.'],
    ['spoiler','Spoiler aero','Auto adjusts dynamically, Low Drag boosts top speed, High Downforce grips corners.'],
    ['nitroMode','Nitro mode','Hold fires while holding N2O/Shift. Tap latches Nitro ON until empty or tapped again.'],
    ['engineMode','Engine mode','Eco saves smoothness, Sport balances, Race sharpens throttle and power.'],
    ['countdown','Race countdown','Show a 3 s or 5 s Forza-style live launch countdown before races.'],
    ['npcNoRepair','No NPC auto-repair','Damaged traffic cars stay wrecked instead of recovering automatically.'],
    ['traffic','Road traffic','Add passing cars and oncoming traffic in free drive.'],
    ['rival','Time trial rival','Follow your best run or the reference car.'],
    ['cinematic','Crash camera','Briefly slow down the view after a major collision.'],
    ['vibration','Controller vibration','Feel steering load and impacts on supported controllers.']
  ]],
  ['View',[
    ['camera','Camera','Choose where to sit. Cycle cameras while driving with C.'],
    ['hands','Driver gloves','Show the driver’s hands in the cockpit.'],
    ['sky','Lighting','Journey changes the sun as you drive the route.'],
    ['weather','Weather','Rain changes visibility, track temperature and tyre grip.'],
    ['layout','Instruments','Minimal removes the route map and tachometer.'],
    ['imperial','Speed & distance','Use miles and mph or kilometres and km/h.']
  ]],
  ['Audio',[
    ['muted','Sound','Mute or restore the entire mix.'],
    ['sfx','Engine & road','Adjust the engine, traffic, weather and impact sounds.'],
    ['music','Music','Set the volume of the in-car soundtrack.'],
    ['track','Track','Press N while driving to switch tracks.']
  ]],
  ['Touch',[
    ['steering','Steering','Slide to steer precisely, or hold the left and right buttons.'],
    ['reach','Steering travel','Short needs less thumb movement to reach full lock.'],
    ['leftPedals','Pedal side','Swap steering and pedals for left-handed driving.'],
    ['controlSize','Control size','Choose touch targets that fit your hands.'],
    ['contrast','Visibility','Set the contrast of the controls over the road.']
  ]]
]
export function lockReason(app,key){
  const s=app.state,event=s.racing||s.competing
  if((s.pair||s.mp)&&['weather','sky'].includes(key))return 'Set by host'
  if(s.mp&&['traffic','rival','cinematic'].includes(key))return 'Multiplayer'
  if(s.pair&&['traffic','rival','cinematic'].includes(key))return 'Private drive'
  if(event&&['traffic','cinematic'].includes(key)||s.competing&&key==='rival')return s.racing?'Off in trial':'Off in race'
  if(key==='cinematic'&&app.reducedMotion.matches)return 'Reduced motion'
  if(key==='reach'&&app.prefs.steering===1)return 'Slider only'
  if(key==='fullscreen'&&document.fullscreenEnabled===false)return 'Unavailable'
  return ''
}
export function preferenceRows(app,labels,group){
  const p=app.prefs
  const tabs='<div class="settingTabs" role="group" aria-label="Settings categories">'+
    groups.map(([title],i)=>'<button data-action="tab-'+i+'" aria-pressed="'+(i===group)+'">'+title+'</button>').join('')+'</div>'
  const items=groups[group][1].map(([key,title,help])=>{
    const action='set-'+key
    const blocked=lockReason(app,key)
    let control,extra=''
    if(blocked)control='<span class="disabledReason">'+blocked+'</span>'
    else if(key==='sfx'||key==='music'){
      const percent=Math.round(100*p[key])
      return '<label class="row soundLevel" data-action="'+action+'"><span>'+title+'</span><input aria-label="'+title+'" type="range" min="0" max="100" step="1" value="'+percent+'" style="--volume:'+percent+'%"><output>'+percent+'%</output></label>'
    }else if(key in labels||key==='imperial'||key==='leftPedals'){
      const value=key==='imperial'?p.imperial?'mph':'km/h':key==='leftPedals'?p.leftPedals?'Left':'Right':labels[key][p[key]]
      control='<span class="end options">'+icon('minus',18)+'<b>'+value+'</b>'+icon('plus',18)+'</span>'
    }else{
      const on=key==='muted'?!p.muted:key==='fullscreen'?!!document.fullscreenElement:!!p[key]
      control='<span class="switch" aria-hidden="true"></span>'
      extra=' role="switch" aria-checked="'+on+'"'
    }
    return '<button class="row" data-action="'+action+'"'+extra+(blocked?' aria-disabled="true"':'')+'><span>'+title+'</span>'+control+'</button>'
  })
  return tabs+'<nav class="setList" aria-label="'+groups[group][0]+'">'+items.join('')+'</nav><p class="optionHelp"></p>'
}
export function adjustVolume(menu,target,commit){
  const row=target.closest('.soundLevel')
  if(!row)return
  const app=menu.app,name=row.dataset.action.slice(4)
  const value=clamp(Math.round(Number(target.value)),0,100)
  target.style.setProperty('--volume',value+'%')
  row.querySelector('output').textContent=value+'%'
  app.prefs[name]=value/100
  app.prefs.muted=false
  menu.root.querySelector('[data-action="set-muted"]')?.setAttribute('aria-checked','true')
  app.audio.apply()
  if(commit){
    app.hud.updatePrefs(app.prefs)
    app.save()
  }
}

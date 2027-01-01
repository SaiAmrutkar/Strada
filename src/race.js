import {climate} from './climate.js'
import {damp,resetChassis,setRatio,stepChassis,suspension} from './chassis.js'
import {barrierContact,vehicleContact} from './contact.js'
import {lineup,paint} from './motor.js'
import {LENGTH,clamp,curve,smooth} from './route.js'

const {abs,cos,sin,max,min,sign,sqrt}=Math
export const difficultyNames=['Club','Pro','Ace','Legend']
export const raceGrid=[
  {name:'G. Serra',carId:1,tint:1},
  {name:'L. Riva',carId:0,tint:4},
  {name:'N. Bellini',carId:2,tint:3},
  {name:'M. Gallo',carId:1,tint:2},
  {name:'A. Costa',carId:0,tint:6}
]

// Reaction time in s, throttle limit, cornering and braking acceleration
// in m/s², terminal speed in m/s. Pace depends only on the driver, road,
// surface and car. A slower player doesn't slow a clear road ahead.
const drivers=[
  {reaction:.24,power:.693,grip:7.18,brake:5.11,top:48.6,phase:1.6},
  {reaction:.17,power:.757,grip:7.37,brake:5.36,top:48.1,phase:5.8},
  {reaction:.32,power:.859,grip:7.27,brake:5.22,top:46.5,phase:3.3},
  {reaction:.36,power:.769,grip:7.48,brake:5.47,top:50.1,phase:4.7},
  {reaction:.41,power:.708,grip:7.15,brake:5.31,top:49.3,phase:.1}
]

function weather(s,t){
  if(s.weather!=null)climate(t,s.weather,t.d)
  else{
    t.rain=s.rain
    t.wetness=s.wetness
    t.cover=s.cover||0
  }
  t.sampleWater=s.sampleWater
}

// Use the same engine, tyres, gearbox, brakes, active aero and suspension
// as Drive. The speed alias exposes the ordinary traffic collision API.
class Opponent {
  constructor(s,i,level){
    const driver=this.driver=drivers[i]
    const entry=raceGrid[i]
    this.name=entry.name
    this.grid=i+1
    this.variant=this.id=this.carId=entry.carId
    this.tint=entry.tint
    this.car=lineup[this.id]
    this.railPaint=paint(this.tint).toArray()
    this.side=i%2?1:-1
    this.l=this.targetLane=this.lane=this.side*1.67
    this.d=this.before=(2-(i>>1))*17.5
    this.time=this.delay=this.travel=this.commit=0
    this.repairs=0
    // At most one pending independent collision per entrant. Cars outside
    // the camera need no render-time allocation or particle simulation.
    this.lastImpact=null
    this.phase=driver.phase
    this.sign=1
    this.active=true
    this.passed=false
    this.finished=false
    this.finishTime=null
    this.assist='tour'
    this.autopilot=true
    this.manual=false
    this.reaction=driver.reaction*([.71,.52,.36,.22][level]??.71)
    this.power=min(1,driver.power+[0,.217,.31,.38][level])
    this.desired=driver.top+[0,12.6,19.5,25.5][level]
    this.targetSpeed=0
    this.input={throttle:0,turn:0,brake:0,hand:0}
    weather(s,this)
    resetChassis(this)
  }
  get speed(){return this.vel}
  set speed(v){this.vel=v}
  get kmh(){return abs(this.vel)*3.6}
  setRatio(snap){return setRatio(this,snap)}
  event(){}
}

function entry(name,grid,carId,tint,d,car){
  return {name,grid,carId,tint,d,car,player:!car,place:grid,finishTime:null}
}

export function resetRace(s){
  const level=clamp(Math.round(s.difficulty||0),0,difficultyNames.length-1)
  const order=[]
  s.traffic=[]
  s.l=1.67
  for(let i=0;i<raceGrid.length;i++){
    const t=new Opponent(s,i,level)
    s.traffic.push(t)
    order.push(entry(t.name,t.grid,t.id,t.tint,t.d,t))
  }
  const player=entry('You',6,s.carId,null,s.d,null)
  order.push(player)
  s.race={order,player,difficulty:level,total:order.length,place:order.length,
    gap:order[0].d-s.d,ahead:0,behind:null,leaderGapTime:null,elapsed:0,nextPlan:0}
}

// Look ahead far enough to brake for the next turn. Braking distance
// combines the driver's reserve, current grip and a short reaction time.
function pace(t,level){
  const p=t.driver,u=max(0,t.speed)
  const dampness=t.wetness*(1-.53*t.lamps)
  const grip=(p.grip+[0,2.18,3.6,4.9][level])*(1.077-.085*dampness-.025*t.rain)
  const decel=(p.brake+[0,2.12,3.4,4.6][level])*(1.06-.078*dampness)
  const margin=9.7+u*.247
  let limit=t.desired*t.desired
  for(let i=0;i<=246;i+=6){
    const d=t.d+i,k=abs(curve(d))
    if(k<.001)continue
    const style=1+.049*sin(p.phase+d*.00634)+.031*sin(p.phase*2.7+d*.0184)
    limit=min(limit,grip*style/k+2*decel*max(0,i-margin))
  }
  return sqrt(limit)
}

function leadingSpeed(t){
  return t.vel*cos(t.yaw)-t.sideVel*sin(t.yaw)
}
function clearance(other){
  return 2.26+min(.95,1.58*abs(sin(other.yaw)))
}

function openSide(s,t,side,gap,leader){
  for(const row of s.race.order){
    const b=row.car||s
    if(b===t||b===leader||b.finished)continue
    const dz=b.d-t.d
    if(dz< -12-max(0,b.vel-t.vel)*1.3||dz>min(86,gap+14))continue
    if(dz< -5.3&&b.vel<2&&b.l*side<.4)continue
    if(b.l*side<-.68&&(!row.car||b.side!==side))continue
    if(abs(b.l)<.68&&dz>5.6&&abs(b.l-t.l)<2.78)continue
    return false
  }
  return true
}

function plan(s,t){
  const race=s.race,u=max(0,t.speed)
  const free=pace(t,race.difficulty)
  let target=free,side=t.side,leader=null,gap=Infinity,close=false
  for(const row of race.order){
    const b=row.car||s
    if(b===t||b.finished)continue
    const dz=b.d-t.d
    if(dz< -45||dz>132)continue
    const margin=clearance(b)
    if(dz> -21&&dz<44)close=true
    if(dz>0&&dz<gap&&abs(t.l-b.l)<margin+.21){
      leader=b
      gap=dz
    }
  }

  // Commit before drawing alongside. The occupied lane check includes
  // approaching cars from behind and the intended side of other passers.
  if(leader&&t.time>t.commit&&t.d>34&&gap>5.7){
    const v=leadingSpeed(leader),closure=max(0,u-v)
    if(gap<min(125,40+closure*2.07)&&
        (v<free-.86||closure>1.2||leader.wrecked||leader.delay>.12)){
      const choice=abs(leader.l)>.56?-sign(leader.l):side
      if(openSide(s,t,choice,gap,leader)){
        side=choice
        t.commit=t.time+2.42
      }
    }
  }

  // On open road move from the outside entry towards the apex. When
  // someone is alongside, hold a predictable line and leave a car width.
  const apex=curve(t.d+9)*144-curve(t.d+69)*78
  const line=clamp(apex,-1,1)*1.39+.29*side
  const paired=close||t.d<72||t.time<t.commit
  let lane=paired?1.87*side:line
  if(!paired&&abs(t.l)>.83)side=sign(t.l)
  let low=-2.87,high=2.87
  for(const row of race.order){
    const b=row.car||s
    if(b===t||b.finished)continue
    const dz=b.d-t.d
    if(dz< -10||dz>96)continue
    const v=leadingSpeed(b)
    const margin=clearance(b)
    const overlap=abs(t.l-b.l)
    if(dz<8&&dz> -9.8&&overlap>.69){
      side=sign(t.l-b.l)
      lane=side*1.9
      t.commit=max(t.commit,t.time+.64)
      if(side>0)low=max(low,b.l+margin+.3)
      else high=min(high,b.l-margin-.3)
    }else if(dz>0&&abs(b.l)<.79&&v<free-1){
      if(side>0)low=max(low,b.l+margin+.34)
      else high=min(high,b.l-margin-.34)
    }
  }
  // Keep the entire open corridor when two cars split around a stopped
  // vehicle. Neither driver should steer back into it to make room for
  // the car passing on its far side.
  if(low<=high)lane=clamp(lane,low,high)
  lane=clamp(lane,-2.87,2.87)
  for(const row of race.order){
    const b=row.car||s
    if(b===t||b.finished)continue
    const dz=b.d-t.d
    if(dz<=0||dz>139)continue
    const v=leadingSpeed(b),margin=clearance(b),overlap=abs(t.l-b.l)
    const onLine=abs(lane-b.l)<margin
    if(overlap>margin+.08&&!onLine)continue
    // A following driver's service brake retains space for an emergency
    // stop, but releases progressively once a new lane is actually clear.
    const parked=1-smooth(1.6,6,v)
    const delta=dz-5.67-8.12*parked
    const stop=sqrt(max(0,max(0,v)**2+15.2*max(0,delta-u*.28)))
    const follow=max(0,v+(delta-.275*u)*.986)
    // Reserve room to steer from rest. A queued car can creep forward
    // once the other lane clears, even if the obstacle never moves.
    const room=dz-5.25-2.37*max(0,margin+.08-overlap)
    const creep=v>=0&&!onLine&&parked>0?clamp(room*.93,0,4.35)*parked:0
    target=min(target,max(creep,min(stop,follow)))
  }
  t.side=side
  t.targetSpeed=target
  t.targetLane=lane
}

function navigate(t,dt,noRepair=false){
  t.delay=max(0,t.delay-dt)
  const u=t.speed
  const input=t.input
  t.lane=damp(t.lane,t.targetLane,3.8,dt)
  if(t.wrecked&&!noRepair){
    t.wreckTime+=dt
    if(t.wreckTime>3.1&&abs(u)<2)t.yaw=damp(t.yaw,0,3.14,dt)
    // Repairs happen at rest where the car actually came to a stop.
    if(t.wreckTime>=5&&abs(u)<.55){
      resetChassis(t)
      t.repairs++
      t.lastImpact=null
      t.delay=.25
      t.commit=t.time+.91
    }
  }
  const lost=abs(t.yaw)>.42||abs(t.sideVel)>3.42
  const dmgCap=noRepair&&(t.engineDamage||0)>.3?max(6,t.targetSpeed*(1-min(.7,(t.engineDamage||0)))):t.targetSpeed
  const want=lost?min(8.9,dmgCap):dmgCap
  const deficit=want-u
  const waiting=t.time<t.reaction||t.delay>0||t.wrecked
  input.turn=clamp((t.lane-t.l)*.466-t.lat*.108,-.963,.963)
  // Launch at the traction limit, then settle into each driver's own pace.
  const throttle=t.power+(1-t.power)*(1-smooth(42,104,t.d))
  input.throttle=waiting?0:clamp(.19+deficit*.364,0,throttle)
  input.brake=waiting?(u>.1 ? .44:.25):want<.4&&u<1 ? .36:clamp(-deficit*.173,0,.91)
  stepChassis(t,input,dt)
  t.travel+=t.vel*dt
}

function runOff(t,dt){
  // Let the car coast out of the visible finish chute rather than stop
  // on the line. The official distance and time are already locked.
  t.d+=max(1,t.vel)*dt
  t.travel+=t.vel*dt
  t.yaw=damp(t.yaw,0,3.6,dt)
  t.roll=damp(t.roll,0,5.2,dt)
  t.steer=damp(t.steer,0,5.2,dt)
  if(t.d>LENGTH+68)t.active=false
}

function visible(s){
  const near=s.nearby
  near.length=0
  for(const t of s.traffic)if(t.active&&abs(t.d-s.d)<=462)near.push(t)
  near.sort((a,b)=>abs(a.d-s.d)-abs(b.d-s.d))
}

export function stepRace(s,dt){
  const r=s.race
  if(!s.started||!dt){
    if(!dt)standings(s)
    visible(s)
    return
  }
  if(r.elapsed>=r.nextPlan){
    r.nextPlan=r.elapsed+.078
    for(const row of r.order){
      if(row.player||row.finishTime!=null)continue
      weather(s,row.car)
      plan(s,row.car)
    }
  }
  const list=s.traffic
  for(const t of list){
    if(!t.active)continue
    t.before=t.d
    t.time=r.elapsed+dt
    if(t.finished)runOff(t,dt)
    else navigate(t,dt,s.npcNoRepair)
  }
  // Opponents remain fully simulated even kilometres outside the camera.
  for(let i=0;i<list.length;i++){
    const t=list[i]
    if(t.finished)continue
    for(let j=0;j<i;j++){
      const b=list[j]
      if(!b.finished&&abs(t.d-b.d)<5.5)vehicleContact(b,t,false)
    }
    barrierContact(t,false,s.rails)
    suspension(t,dt)
  }
  visible(s)
}

function crossing(body,from,start,dt){
  const speed=max(.01,leadingSpeed(body)/(1-body.l*curve(from)))
  return start+clamp((LENGTH-from)/speed,0,dt)
}

function byPlace(a,b){
  if(a.finishTime!=null||b.finishTime!=null){
    if(a.finishTime==null)return 1
    if(b.finishTime==null)return -1
    return a.finishTime-b.finishTime||a.grid-b.grid
  }
  return b.d-a.d||a.grid-b.grid
}
function standings(s){
  const r=s.race,order=r.order
  for(const row of order)row.d=row.finishTime==null?clamp((row.car||s).d,0,LENGTH):LENGTH
  order.sort(byPlace)
  for(let i=0;i<order.length;i++)order[i].place=i+1
  const i=r.player.place-1
  r.place=i+1
  r.gap=max(0,order[0].d-r.player.d)
  r.ahead=i>0?max(0,order[i-1].d-r.player.d):null
  r.behind=i+1<r.total?max(0,r.player.d-order[i+1].d):null
}

// Commit the standings only after resolving the player and barrier
// impulses, so a last-metre contact is reflected in the result.
export function scoreRace(s,before,dt){
  const r=s.race,order=r.order
  for(const row of order){
    const t=row.car||s
    if(row.finishTime!=null)continue
    if(t.d>=LENGTH&&!t.wrecked){
      row.finishTime=crossing(t,row.player?before:t.before,r.elapsed,dt)
      if(!row.player){
        t.finished=true
        t.finishTime=row.finishTime
      }
    }
  }
  r.elapsed+=dt
  standings(s)
  if(r.player.finishTime!=null){
    r.elapsed=s.runTime=r.player.finishTime
    r.leaderGapTime=max(0,s.runTime-order[0].finishTime)
  }
  for(const t of s.traffic){
    const gain=s.d-t.d
    if(gain< -5.2)t.passed=false
    if(!t.passed&&gain>1.34&&s.d>3&&s.vel>t.speed&&abs(s.l-t.l)>1.84){
      t.passed=true
      s.passes++
      s.event('pass',abs(s.l-t.l))
    }
  }
  visible(s)
}

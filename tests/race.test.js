import test from 'node:test'
import assert from 'node:assert/strict'
import {Drive,TICK} from '../src/drive.js'
import {setup} from '../src/chassis.js'
import {mechanicalDamage,vehicleContact} from '../src/contact.js'
import {raceGrid,difficultyNames} from '../src/race.js'
import {clamp,curve,heading,LENGTH,noise,smooth} from '../src/route.js'

const {abs,cos,hypot,max,min,sin,sqrt}=Math
function race(car=0,level=0,weather=1){
  const events=[]
  const s=new Drive((kind,x)=>{events.push({kind,x,time:s.runTime,d:s.d})})
  s.trafficEnabled=false
  s.assist='tour'
  s.select(car)
  s.weather=weather
  s.difficulty=level
  s.reset(0,'race')
  return {s,events}
}
function report(s){
  return s.traffic.map(t=>[t.grid,t.d,t.l,t.speed,t.sideVel,t.yaw,t.gear,t.targetLane,
    t.targetSpeed,t.throttle,t.brake,t.ride.wheels[0].rotorC,t.delay,t.repairs])
}
function near(a,b,tolerance=1e-8){
  assert.ok(abs(a-b)<=tolerance,a+' deviates from '+b+' by more than '+tolerance)
}
function advance(s,seconds,controls){
  for(let i=0;i<Math.round(seconds/TICK);i++)s.tick(controls)
}

test('race grid, staging, selections, start and separate drive and trial state',()=>{
  const {s,events}=race(1,1)
  s.reset(20000,'race')
  assert.equal(s.d,0)
  assert.equal(s.racing,false)
  assert.equal(s.competing,true)
  assert.equal(s.race.difficulty,1)
  assert.deepEqual(difficultyNames,['Club','Pro','Ace','Legend'])
  assert.deepEqual(s.race.order.map(row=>row.grid),[1,2,3,4,5,6])
  assert.equal(s.race.player,s.race.order[5])
  assert.equal(s.race.player.carId,1)
  assert.equal(s.race.place,6)
  assert.equal(s.race.gap,35)
  assert.equal(s.race.ahead,0)
  assert.equal(s.race.behind,null)
  assert.equal(s.race.total,6)
  assert.equal(s.traffic.length,5)
  assert.equal(s.nearby.length,5)
  assert.equal(new Set(s.traffic.map(t=>t.tint)).size,5)
  for(const [i,t] of s.traffic.entries()){
    assert.equal(t.sign,1)
    assert.equal(t.name,raceGrid[i].name)
    assert.equal(t.tint,raceGrid[i].tint)
    assert.equal(t.id,raceGrid[i].carId)
    assert.equal(t.variant,t.id)
    assert.equal(t,s.race.order[i].car)
    assert.equal(t.speed,0)
    assert.equal(t.d,(2-(i>>1))*17.5)
    assert.equal(t.l,i%2?s.l:-s.l)
  }
  assert.equal(s.toggleCruise(),false)
  const grid=report(s)
  advance(s,1,{turn:1,brake:1,hand:1})
  assert.equal(s.d,0)
  assert.equal(s.vel,0)
  assert.equal(s.started,false)
  assert.equal(s.runTime,0)
  assert.deepEqual(report(s),grid)
  s.select(2)
  assert.equal(s.race.player.carId,2)
  advance(s,1.3,{throttle:.79})
  assert.equal(events.filter(e=>e.kind==='start').length,1)
  assert.equal(s.started,true)
  assert.ok(s.traffic.every(t=>t.speed>0))
  s.select(1)
  assert.equal(s.carId,2)
  assert.equal(s.toggleCruise(),false)
  near(s.race.elapsed,s.runTime)
  s.reset(0,'trial')
  assert.equal(s.racing,true)
  assert.equal(s.competing,false)
  assert.equal(s.race,null)
  assert.equal(s.traffic.length,0)
  s.reset(5000,'drive')
  assert.equal(s.racing,false)
  assert.equal(s.competing,false)
  assert.equal(s.race,null)
  assert.equal(s.d,5000)
  assert.equal(s.toggleCruise(),true)
})

test('fixed steps, grouped updates and race restart give identical standings and dynamics',()=>{
  const {s}=race(2)
  function play(group){
    s.reset(0,'race')
    for(let i=0;i<195;i++){
      const input={throttle:i<126 ? .72:.22,brake:i>=138 ? .1:0,turn:.05*sin(i*.063)}
      for(let j=0;j<4;j+=group)s.tick(input,TICK*group)
      const dist=s.nearby.map(t=>abs(s.d-t.d))
      assert.deepEqual(dist,[...dist].sort((a,b)=>a-b))
    }
    return [report(s),s.race.order.map(row=>row.grid),s.runTime,s.d,s.vel,s.l]
  }
  const first=play(1)
  assert.deepEqual(play(4),first)
  assert.deepEqual(play(1),first)
})

test('opponents away from the player follow their own pace, even when off camera',()=>{
  const a=race(0,0).s,b=race(0,0).s,pro=race(0,1).s
  for(const s of [a,b,pro]){
    s.tick({throttle:.1})
    advance(s,8)
    assert.ok(s.d<1)
  }
  // Both positions are clear of the field and outside any interaction range.
  b.d=2000
  b.updateTraffic(0)
  for(const s of [a,b,pro])advance(s,17)
  assert.deepEqual(report(a),report(b))
  assert.equal(a.nearby.length,0)
  assert.equal(b.nearby.length,0)
  assert.ok(a.traffic.every(t=>t.active&&t.d>600))
  assert.ok(pro.race.order[0].d>a.race.order[0].d+42)
})

test('all five opponents route around a stopped player in either lane and over the centre line',()=>{
  for(const l of [0,1.79,-1.79]){
    const {s,events}=race()
    s.tick({throttle:.1})
    s.d=330
    s.l=l
    s.updateTraffic(0)
    const passed=new Set()
    let nearest=Infinity
    for(let i=0;i<22/TICK;i++){
      s.tick()
      for(const t of s.traffic)if(abs(t.d-s.d)<4.4){
        nearest=min(nearest,abs(t.l-s.l))
        passed.add(t.grid)
      }
    }
    assert.ok(nearest>2.3)
    assert.equal(passed.size,5)
    assert.ok(s.traffic.every(t=>t.d>s.d+18))
    assert.ok(!events.some(e=>e.kind==='impact'))
    assert.equal(s.race.place,6)
  }
})

function momentum(t){
  const a=heading(t.d)+t.yaw,m=t.car.weight
  return [m*(cos(a)*t.vel-sin(a)*t.sideVel),m*(sin(a)*t.vel+cos(a)*t.sideVel)]
}
function energy(t){
  return .5*t.car.weight*(t.vel*t.vel+t.sideVel*t.sideVel+setup[t.carId].inertia*t.rot*t.rot)
}
test('offset player collision conserves world momentum and records loss including yaw energy',()=>{
  const {s}=race()
  s.tick({throttle:.1})
  Object.assign(s,{d:98,vel:34,sideVel:2.53,l:.5,yaw:0,rot:0})
  const t=s.traffic[0]
  Object.assign(t,{d:102.27,speed:11,l:.96,yaw:heading(98)-heading(102.27)})
  const p=momentum(s),q=momentum(t),before=energy(s)+energy(t)
  vehicleContact(s,t)
  const hit=s.contact
  assert.ok(hit.traffic)
  assert.equal(hit.other,t)
  assert.equal(hit.critical,false)
  assert.equal(hit.penalty,0)
  near(hit.slipSpeed,2.53)
  near(hit.closing,23)
  near(hit.energyJ,before-energy(s)-energy(t),1e-6)
  assert.ok(hit.energyJ>150000)
  assert.ok(hit.normalImpulse>15500)
  assert.ok(hit.tangentImpulse>0&&hit.tangentImpulse<=.367*hit.normalImpulse)
  near(hypot(hit.normalImpulse,hit.tangentImpulse),s.car.weight*hit.deltaV)
  near(s.car.weight*hit.deltaV,t.car.weight*hit.otherDeltaV)
  for(let i=0;i<2;i++)near(p[i]+q[i],momentum(s)[i]+momentum(t)[i],1e-6)
  assert.ok(hit.point[2]<-2&&hit.otherPoint[2]>2)
  assert.ok(s.pitchRate<-.5&&t.pitchRate>.5)
  assert.ok(s.rollRate<-.15&&t.rollRate>.15)
  assert.ok(s.heaveRate>0&&t.heaveRate>0)
  assert.ok(t.engineDamage>s.engineDamage)
})

test('local wheel damage changes only the struck tyre, with powertrain damage and service recovery',()=>{
  const {s}=race()
  s.tick({throttle:.1})
  mechanicalDamage(s,0,[.93,.55,-1.202],12)
  assert.ok(s.tyreDamage[1]>.8)
  assert.equal(s.tyreDamage[0],0)
  assert.equal(s.tyreDamage[2],0)
  assert.ok(s.tyreDamage[3]<.1)
  s.vel=22
  s.tick()
  const [left,right]=s.ride.wheels
  assert.ok(right.grip<.6&&left.grip>.9)
  assert.ok(right.drag>left.drag+1)
  const nose=s.engineDamage
  mechanicalDamage(s,0,[0,.55,2.1],13)
  assert.ok(s.engineDamage>.65&&s.engineDamage>nose*2)
  s.recover()
  assert.equal(s.engineDamage,0)
  assert.deepEqual(s.tyreDamage,[0,0,0,0])
  assert.equal(s.wrecked,false)
  assert.equal(s.penalty,0)
})

test('rail and vehicle have independent hit cooldowns, but a severe impulse always registers',()=>{
  const {s,events}=race()
  s.tick({throttle:.1})
  const vehicle=s.traffic[2]
  for(let i=0;i<6;i++){
    s.impact(2,1)
    s.notifyContact({...s.contact,traffic:true,other:vehicle})
  }
  assert.equal(events.filter(e=>e.kind==='impact').length,2)
  s.impact(18,1)
  assert.equal(s.wrecked,true)
  assert.equal(events.filter(e=>e.kind==='impact').length,3)
  s.recover()
  assert.equal(s.hitHistory.size,0)
})

test('a major collision disables both cars, rival comes to rest then repairs in place',()=>{
  const {s}=race()
  s.tick({throttle:.1})
  Object.assign(s,{d:400,vel:48,l:.5})
  const t=s.traffic[0]
  for(const q of s.traffic)q.d+=1300
  Object.assign(t,{d:404.27,speed:0,l:.5})
  s.updateTraffic(0)
  vehicleContact(s,t)
  assert.ok(s.wrecked&&t.wrecked&&s.contact.critical)
  assert.ok(t.engineDamage>.9)
  let last=t.d,step=0,stop=false
  for(let i=0;i<900;i++){
    s.tick({throttle:1})
    if(t.wrecked&&abs(t.speed)<.55)stop=true
    step=max(step,abs(t.d-last))
    last=t.d
  }
  assert.ok(stop)
  assert.ok(step<.4)
  assert.equal(t.repairs,1)
  assert.ok(!t.wrecked&&t.speed>10)
  assert.equal(t.engineDamage,0)
  assert.deepEqual(t.tyreDamage,[0,0,0,0])
  assert.equal(s.wrecked,true)
  assert.equal(s.throttle,0)
  const wreckSite=s.d
  s.recover()
  assert.ok(s.d<=wreckSite&&s.vel===0)
  assert.equal(s.wrecked,false)
  advance(s,1,{throttle:1})
  assert.ok(s.vel>4)
})

test('cars crossing on one tick use substep timing to determine the winner and lock the result',()=>{
  for(const ahead of [true,false]){
    const {s,events}=race()
    s.tick({throttle:.1})
    Object.assign(s,{d:LENGTH-(ahead ? .14:.2),vel:40,sector:5,runTime:650})
    s.race.elapsed=650
    for(const [i,t] of s.traffic.entries())Object.assign(t,{d:LENGTH-70-i*21,speed:40})
    const t=s.traffic[0]
    Object.assign(t,{d:LENGTH-(ahead ? .2:.14),l:-1.87})
    s.updateTraffic(0)
    s.tick()
    assert.ok(s.finished&&t.finished)
    assert.equal(s.race.place,ahead?1:2)
    assert.equal(s.race.player.finishTime,s.runTime)
    near(s.runTime,650+(ahead ? .14:.2)/40,.00012)
    near(s.race.leaderGapTime,ahead?0:.0015,.00012)
    assert.equal(s.race.order[2].finishTime,null)
    assert.equal(events.filter(e=>e.kind==='finish').length,1)
    const final=report(s)
    advance(s,.2,{throttle:1})
    assert.deepEqual(report(s),final)
  }
})

// Reference lap with ordinary steering, throttle and braking only. This
// driver takes the open side and brakes for the next visible corner.

function pilot(fast=1){
  let lane=1,hold=0
  return s=>{
    const v=s.vel
    let requested=51+fast*6.2
    for(let i=0;i<220;i+=7){
      const k=max(.0001,abs(curve(s.d+i)))
      requested=min(requested,sqrt((8.65+fast*1.35)/k+max(0,i-23)*(12.5+fast*1.4)))
    }
    let left=Infinity,right=Infinity
    for(const t of s.nearby){
      if(t.finished)continue
      const gap=t.d-s.d
      if(gap< -8)continue
      if(t.l<.49)left=min(left,gap)
      if(t.l>-.49)right=min(right,gap)
    }
    if(s.runTime>hold){
      if(lane===1&&right<45&&left>right+6){lane=-1;hold=s.runTime+1.35}
      if(lane===-1&&left<45&&right>left+6){lane=1;hold=s.runTime+1.35}
    }
    let target=1.84*lane
    for(const t of s.nearby){
      if(t.finished)continue
      const dz=t.d-s.d
      if(dz< -6||dz>82)continue
      if(abs(t.l)<.8&&dz<36)target=lane*2.7
      if(dz>0&&min(abs(t.l-s.l),abs(t.l-target))<2.38)
         requested=min(requested,max(0,t.speed+(dz-10.55)*.76))
    }
    const error=requested-v
    const turn=(target-s.l)*.466-s.lat*.108+.42*v*v*curve(s.d+.12*v)/12
    return {turn:clamp(turn,-1,1),throttle:clamp(.24+error*.36,0,1),brake:clamp(-error*.17,0,.8)}
  }
}

test('24 km wet Club race with five persistent entrants, clean overtakes and a player win',()=>{
  const {s,events}=race(0,0,0)
  s.sampleWater=(l,d)=>smooth(-.2,.3,noise(l*1.3,d*.37))
  const driver=pilot(1)
  const entrants=[...s.traffic]
  const last=entrants.map(t=>t.d)
  let maxStep=0,peakHeat=0,peakBrake=0
  s.tick({throttle:.1})
  for(let i=0;i<920/TICK&&!s.finished;i++){
    s.tick(driver(s))
    for(let j=0;j<5;j++){
      const t=entrants[j]
      maxStep=max(maxStep,abs(t.d-last[j]))
      last[j]=t.d
      peakHeat=max(peakHeat,t.ride.wheels[0].rotorC)
      peakBrake=max(peakBrake,t.brake)
    }
  }
  assert.equal(s.finished,true)
  assert.equal(s.d,LENGTH)
  assert.equal(s.race.place,1)
  assert.equal(s.race.player,s.race.order[0])
  assert.equal(s.race.leaderGapTime,0)
  assert.equal(s.race.ahead,null)
  assert.ok(s.race.behind>1)
  assert.ok(s.runTime>600&&s.runTime<720)
  assert.ok(s.peak>160&&s.passes>=5)
  assert.equal(s.sectorTimes.length,6)
  assert.equal(events.filter(e=>e.kind==='split').length,5)
  assert.equal(events.filter(e=>e.kind==='finish').length,1)
  assert.equal(events.filter(e=>e.kind==='pass').length,s.passes)
  assert.equal(events.filter(e=>e.kind==='impact').length,0)
  assert.ok(maxStep<.68)
  assert.ok(peakBrake>.3&&peakHeat>100)
  for(const [i,t] of entrants.entries()){
    assert.equal(t,s.traffic[i])
    assert.ok(t.d>18000&&t.d<LENGTH)
    assert.equal(t.repairs,0)
    assert.equal(t.finishTime,null)
  }
})

test('Pro rivals finish 24 km on their own clocks and never respawn for a stopped player',()=>{
  const {s,events}=race(2,1,0)
  s.sampleWater=(l,d)=>smooth(-.2,.3,noise(l*1.3,d*.37))
  s.tick({throttle:.1})
  const entrants=[...s.traffic]
  for(let i=0;i<800/TICK&&entrants.some(t=>t.active);i++)s.tick()
  assert.ok(s.d<1&&!s.finished)
  assert.equal(s.nearby.length,0)
  assert.equal(s.traffic.length,5)
  assert.equal(s.race.place,6)
  assert.equal(s.race.player.finishTime,null)
  assert.equal(s.race.leaderGapTime,null)
  assert.equal(s.race.gap,LENGTH-s.d)
  assert.ok(!events.some(e=>e.kind==='finish'))
  let time=0
  for(const row of s.race.order.slice(0,5)){
    const t=row.car
    assert.ok(entrants.includes(t)&&t.finished&&!t.active)
    assert.equal(t.repairs,0)
    assert.equal(t.finishTime,row.finishTime)
    assert.ok(row.finishTime>time&&row.finishTime<770)
    assert.equal(row.d,LENGTH)
    assert.ok(t.d>LENGTH+68&&t.d<LENGTH+69)
    time=row.finishTime
  }
  const winner=s.race.order[0].finishTime
  assert.ok(winner>570&&winner<675)
  // A late finisher closes the event without changing any official AI times.
  const times=entrants.map(t=>t.finishTime)
  Object.assign(s,{d:LENGTH-.1,vel:32,sector:5})
  s.updateTraffic(0)
  s.tick()
  assert.ok(s.finished)
  assert.equal(s.race.place,6)
  assert.deepEqual(entrants.map(t=>t.finishTime),times)
  near(s.race.leaderGapTime,s.runTime-winner)
  assert.equal(events.filter(e=>e.kind==='finish').length,1)
})

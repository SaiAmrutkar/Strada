import {lineup} from './motor.js'
import {resetRide,sampleRide} from './ride.js'
import {stepAero,stepBrakes} from './thermals.js'
import {bank,clamp,curve,grade,heading,mix,smooth,tunnelShade,LENGTH} from './route.js'

const {abs,atan,atan2,cos,exp,max,min,sign,sin,sqrt,tanh}=Math
export const damp=(a,b,g,t)=>mix(a,b,1-exp(-g*t))
const GRAVITY=9.81
// Distances in metres, inertia per kg in m², redline speeds by gear in km/h.
// front and drive give the front axle's share of static weight and torque.
// aero adds vertical load in g per (m/s)², delivery is throttle lag in s.
// spring scales the body resonance, preserving the damping ratio.
export const setup=[
  {wb:2.54,radius:.352,front:.421,height:.465,inertia:1.55,drive:.34,
    nose:2.24,tail:2.274,redline:7850,gears:[72,113,159,204,248,283,318],
    corner:11.2,aero:.000143,delivery:.104,spring:1,brakes:.604,lock:.487,boost:.994},
  {wb:2.77,radius:.364,front:.438,height:.412,inertia:1.624,drive:0,
    nose:2.305,tail:2.36,redline:8850,gears:[89,132,180,228,273,313,349],
    corner:12.4,aero:.000196,delivery:.068,spring:1.115,brakes:.615,lock:.441,boost:.969},
  {wb:2.49,radius:.334,front:.484,height:.528,inertia:1.47,drive:0,
    nose:2.215,tail:2.208,redline:7440,gears:[82,133,191,243,292],
    corner:10.1,aero:.000089,delivery:.235,spring:.873,brakes:.646,lock:.524,boost:.941}
]

export function setRatio(s,snap){
  const cfg=setup[s.carId]
  const gears=cfg.gears
  const speed=s.kmh
  let next=s.vel<-.08||s.reverseHold>.39?-1:clamp(s.gear,1,gears.length)
  if(!snap&&s.manual&&!s.autopilot&&next>0){
    // The automatic clutch selects first again at a complete stop.
    // Buffer a single paddle pull through the previous torque cut. Check
    // the speed at engagement, as a locked wheel may already have recovered.
    if(speed<3.7&&s.throttle<.03&&s.brake>.09)next=1
    if(s.request&&s.shift<=0){
      const selected=next+s.request
      if(selected>=1&&selected<=gears.length){
        const fraction=speed/gears[selected-1]
        if(s.request<0&&fraction>.985)s.event('shiftLimit')
        else if(s.request<0||fraction>.13)next=selected
      }
      s.request=0
    }
  }else{
    s.request=0
    const point=.819+.15*s.throttle
    while(next>0&&next<gears.length&&speed>gears[next-1]*point)next++
    while(next>1&&speed<gears[next-2]*(.585+.172*s.throttle))next--
  }
  if(next!==s.gear&&(snap||next===-1||s.gear===-1||s.shift<=0)){
    if(!snap&&speed>12&&next>0){
      const length=next>s.gear?[.151,.092,.243][s.carId]:.126
      s.shiftFrom=s.gear
      s.shift=s.shiftLength=length
      s.downshift=next<s.gear
      s.event('shift',next-s.gear)
    }
    s.gear=next
  }
  return speed/(s.gear===-1?48:gears[s.gear-1])*cfg.redline
}

// Longitudinal requests are accelerations before the combined-slip constraint.
function powertrain(s,cfg,dt){
  const u=s.vel, speed=abs(u), hand=s.hand
  if(s.reverseHold>.39){
    if(s.throttle>.18||s.brake<.125||s.wrecked)s.reverseHold=0
  }else if(!s.wrecked&&s.brake>.47&&speed<.16&&s.throttle<.05&&hand<.1&&s.d>.04){
    s.reverseHold+=dt
  }else s.reverseHold=0
  s.shift=max(0,s.shift-dt)
  const coupled=s.setRatio(s.wrecked)
  const back=s.gear<0
  const rev=cfg.redline
  const throttle=back?(s.reverseHold>.39?s.brake:0):s.throttle
  const brake=s.wrecked ? .845:back?(s.reverseHold<.39?max(.22,s.throttle):0):s.brake
  s.brakeLight=s.wrecked?1:back?(s.throttle>.18?s.throttle:0):s.brake
  s.reverseLight=back&&!s.wrecked?1:0
  const engOn=s.engineOn!==false
  const idle=engOn?917+sin(8.7*s.time)*27+sin(14.5*s.time)*14+
    s.engineDamage*(sin(31.3*s.time)*65+sin(11.9*s.time)*42):0
  const clutch=engOn?max(idle,idle+throttle*(2230+hand*2290)-speed*119):0
  const revFlare=engOn?s.tcs*210+hand*throttle*1248:0
  const paddle=s.manual&&!s.autopilot&&!s.wrecked&&!back
  const match=paddle&&s.downshift&&s.shift>0?sin(Math.PI*s.shift/s.shiftLength):0
  const rpm=s.wrecked||!engOn?idle:clamp(max(clutch,coupled+revFlare+match*267),810,rev)
  s.rpm=damp(s.rpm,rpm,s.shift>0?24:14,dt)
  const load=s.rpm/rev
  const opening=!engOn?0:paddle?max(throttle*(1-smooth(.968,1.,max(load,coupled/rev))),match*.15)
    :throttle*(1-smooth(.952,1.008,load))
  const boostLag=opening>s.driveLoad?1/cfg.delivery:20
  s.driveLoad=damp(s.driveLoad,opening,boostLag,dt)
  const shiftCut=s.shift>0?smooth(1,.77,s.shift/s.shiftLength)*smooth(.03,.59,s.shift/s.shiftLength):0
  const torque=(.735+.465*sin(clamp((load+.13)*2.522,0,Math.PI)))*cfg.boost
  const engModeMult=s.engineMode===0?.82:s.engineMode===2?1.12:1
  const hp=s.car.power*(s.engineMult||1)*engModeMult
  const power=hp*745.7*.893/s.car.weight
  const coupledSpeed=cfg.gears[max(0,s.gear-1)]/3.6
  const topSpeed=s.car.speed*(s.engineMult||1)*(engModeMult>1?1.04:engModeMult<1?.94:1)
  const baseDemand=back?-s.driveLoad*5.31*smooth(11.9,10.43,speed):
    s.driveLoad*power*torque/coupledSpeed*(1-.83*shiftCut)*smooth(topSpeed+2,topSpeed-5,s.kmh)
  // Strong, unmistakable Nitro kick adds pure longitudinal force without distorting throttle or gears!
  const boostForce=s.boostActive&&!back&&!s.wrecked?10.5*(s.turboMult||1)*smooth(s.car.speed+58,s.car.speed+28,s.kmh):0
  const demand=baseDemand+boostForce
  const spoilerDrag=s.spoilerMode===1?.86:s.spoilerMode===2?1.22:1
  const drag=power/(s.car.speed/3.6)**3*speed*speed*.89*spoilerDrag+s.ride.wingDragN/s.car.weight
  const rolling=.129+.005*speed+s.ride.drag
  // A loaded steel rail or rubbed sidewall consumes power while contact
  // lasts. Distorted panels continue to add drag until the car is repaired.
  const scrub=s.scrape*(.34+.076*speed+(.00083+.00126*s.grinding)*speed*speed)
  const bent=s.bodyWear*(.271+.000546*speed*speed)
  const resist=drag+rolling+scrub+bent+(1-throttle)*(.373+.692*load)+hand*.29
  const force=s.wrecked?0:demand*(1-.839*brake)*(1-.454*s.engineDamage)
  const overrun=paddle?(1-throttle)*.511*load*load+smooth(1,1.049,coupled/rev)*1.71:0
  return [force,brake,resist+overrun]
}

// Forces in the wheel frame, divided by vehicle mass (m/s²). Each contact
// has its own friction circle, so a saturated inside tyre cannot borrow
// cornering force from the far side of the car. A soft casing and a lifted
// tread build cornering force more slowly as slip angle increases.
function tire(w,request,flex,slide,capacity,priority,modulation,lock){
  const grip=w.capacity=capacity*w.load*w.grip
  const raw=tanh(flex*(1-.261*w.skim-.349*(1-w.pressure)))*slide
  const reserve=priority*raw
  const limit=grip*modulation*sqrt(max(0,1-reserve*reserve))
  const x=w.fx=clamp(request,-limit,limit)
  const room=sqrt(max(0,grip*grip-x*x))
  const y=w.fy=clamp(grip*raw,-room,room)*(1-.71*lock)
  w.contactUse=sqrt(x*x+y*y)/grip
}

// Equal torque at light load. As the tyres approach saturation, distribute
// pressure and drive torque to the planted wheel, retaining the inside
// wheel's own braking and combined slip limits. The contact split excludes
// ordinary cornering weight transfer, which the yaw model already sees.
function axle(l,r,request,alpha,capacity,corner,priority,modulation,lock,braking){
  const left=l.load*l.grip,right=r.load*r.grip
  const use=smooth(.41,.881,abs(request)/(capacity*(left+right)))
  let share=mix(.5,left/(left+right),use)
  if(braking&&(l.fade||r.fade)){
    const a=share*(1-l.fade),b=(1-share)*(1-r.fade)
    share=a/(a+b)
  }
  const flex=corner*alpha,slide=1-.137*smooth(.156,.61,abs(alpha))
  tire(l,request*share,flex,slide,capacity,priority,modulation,lock)
  tire(r,request*(1-share),flex,slide,capacity,priority,modulation,lock)
  const x=l.fx+r.fx,y=l.fy+r.fy
  const shortfall=abs(request-x)
  const loss=shortfall>.01?clamp(shortfall/max(1,abs(request)),0,1):0
  const split=l.fx-r.fx-x*use*(l.load-r.load)/(l.load+r.load)
  return [x,y,loss,split,abs(x)>.001?l.fx/x:share,use]
}

export function resetChassis(s){
  Object.assign(s,{
    vel:0,sideVel:0,lat:0,yaw:0,rot:0,steer:0,slide:0,angle:0,wheel:0,
    gear:1,rpm:934,shift:0,shiftLength:0,request:0,downshift:false,driveLoad:0,throttle:0,brake:0,hand:0,reverseHold:0,
    brakeLight:0,reverseLight:0,frontWheel:0,rearWheel:0,
    pitch:0,roll:0,heave:0,shake:0,slip:0,camYaw:0,camRoll:0,lamps:0,
    ax:0,ay:0,normalG:1,abs:0,tcs:0,pitchRate:0,rollRate:0,heaveRate:0,
    scrape:0,grinding:0,damage:0,bodyWear:0,alignment:0,hitTimer:0,contact:null,wrecked:false,wreckTime:0,incident:null,
    curb:0,steerDemand:0,frontSlip:0,rearSlip:0,slipRatio:0,
    engineDamage:0,tyreDamage:[0,0,0,0]
  })
  resetRide(s)
}

// Coordinates use forward and right. Positive yaw and wheel lock turn right.
// Relative yaw rotates the body from the centreline tangent. Turning on a
// banked curve changes this tangent even with both wheels pointed straight.
export function stepChassis(s,input,dt){
  const cfg=setup[s.carId],car=lineup[s.carId]
  const auto=s.autopilot,tour=s.assist==='tour'
  const pilot=auto||tour
  const hand=s.wrecked?0:clamp(+input.hand||0,0,1)
  const turn=s.wrecked?0:clamp(+input.turn||0,-1,1)
  const engineOn=s.engineOn!==false
  const rawGas=s.wrecked||!engineOn?0:clamp(+input.throttle||0,0,1)
  if(s.boostCharge===undefined)s.boostCharge=1
  const drifting=abs(s.vel)>9.5&&(abs(s.slide||0)>.08||s.hand>.2||abs(s.rearSlip||0)>.18)&&!s.wrecked
  s.drifting=drifting
  const boostActive=!!(input.boost&&!s.wrecked&&engineOn&&rawGas>.05&&s.boostCharge>.02)
  if(boostActive)s.boostCharge=max(0,s.boostCharge-dt*.20)
  else s.boostCharge=min(1,s.boostCharge+dt*(drifting?.24:s.drafting?.14:.065)*(s.turboMult||1))
  s.boostActive=boostActive
  // Keep throttle cleanly in [0,1] so gears 1->2->3 shift naturally under Nitro!
  const gas=rawGas
  const stop=s.wrecked ? .83:clamp(+input.brake||0,0,1)
  s.throttle=damp(s.throttle,clamp(gas,0,1),gas>s.throttle?19:31,dt)
  s.hand=damp(s.hand,hand,hand>s.hand?13:8,dt)
  s.brake=damp(s.brake,stop,26,dt)
  s.angle=damp(s.angle,turn,auto?19:pilot?(turn===0?15.5:turn*s.angle<0?16:12.2):(turn===0?16.5:turn*s.angle<0?18.5:14.2),dt)
  const u=s.vel,v=s.sideVel,r=s.rot,speed=abs(u)
  const slope=grade(s.d)
  const incline=bank(s.d)-.00234*s.l
  const k=curve(s.d)
  const rRoad=heading(s.d)
  const cy=cos(s.yaw),sy=sin(s.yaw)
  const pitchGrade=(grade(s.d+2)-grade(s.d-2))*.25
  const vertical=clamp(1+speed*speed*pitchGrade/GRAVITY,.69,1.251)
  s.normalG=damp(s.normalG,vertical,8,dt)
  s.lamps=tunnelShade(s.d)
  const wet=s.wetness*(1-.54*s.lamps)
  const coefficient=car.grip*(1.274-.221*wet)*(pilot?1.065:1)*(s.tyreMult||1)
  stepAero(s,dt)
  const wingDown=s.ride.wingDownN/car.weight
  const spoilerStatic=s.spoilerMode===2?.00018:s.spoilerMode===1?-.00004:0
  const aeroBonus=max(0,(s.aeroMult||1)-1)*.00014
  const g=GRAVITY*(s.normalG+(cfg.aero+spoilerStatic+aeroBonus)*speed*speed)+wingDown
  // The moving blade is 0.67 m behind the rear axle, about 1.07 m high.
  // Its additional force changes the balance as well as total tyre load.
  const aft=wingDown*(cfg.front+.67/cfg.wb)
  const dragMoment=s.ride.wingDragN/car.weight*1.07
  const transfer=clamp((s.ax*cfg.height+dragMoment)/(cfg.wb*g),-.255,.243)
  const weightF=clamp(cfg.front-aft/g-transfer,.241,.782)
  const lateralTransfer=clamp(abs(s.ay)/GRAVITY*.035,0,.063)
  const ride=sampleRide(s,cfg,dt,speed,cy,sy,weightF,g)
  const [drive,brake,resistance]=powertrain(s,cfg,dt)
  const capacity=coefficient*g*(1-lateralTransfer)
  const front=capacity*ride.front,rear=capacity*ride.rear,grip=front+rear
  const a=cfg.wb*(1-cfg.front),b=cfg.wb*cfg.front
  const dir=u<-.01?-1:1
  const beta=atan2(v,max(2.4,speed))
  const course=s.yaw+dir*beta
  const reverse=dir<0
  const inputMax=min(speed*(auto?.887:.915)*cfg.lock/cfg.wb,grip*(auto?1.06:pilot?1.15:1.28)/max(3,speed))
  const preview=curve(s.d+u*(auto ? .138:.103))
  // Keep autopilot rock-steady while yielding smoothly whenever a human actively steers to dodge/carve.
  const driverOverride=(!auto&&abs(turn)>.08)?.55:1
  const feed=auto?1:(s.racing?(tour ? .25:.13):(tour ? .62:.30))*driverOverride
  const rFeed=preview*u*feed/max(.82,1-s.l*preview)
  const straighten=auto?clamp(speed*.53,.06,3.92):clamp(speed*.44,.06,pilot?2.95:2.25)
  const headingError=clamp(course,-.47,.47)
  // Fade centerline assist at low speed, large spin angles, or right after impact
  // so post-crash recovery turns smoothly instead of fighting the driver's wheel.
  const recoveryFade=auto?1:smooth(2.5,9.5,speed)*(1-smooth(.45,1.05,abs(course)))*(s.hitTimer>.05?.25:1)
  const aimAssist=reverse?0:(rFeed-straighten*headingError)*recoveryFade
  const demand=(s.angle+s.alignment)*inputMax*dir+(1-.727*s.hand)*aimAssist
  const target=clamp(demand,-inputMax*1.215,inputMax*1.215)
  const low=1-smooth(3,10,speed)
  // Geometric lock, slip compensation, then a stabilizing rack correction.
  const kinematic=atan(cfg.wb*target/max(.61,speed))*dir
  const slipComp=target*speed*.00176*dir
  const rateComp=clamp((target-r)*.098*dir,-.104,.104)
  const manual=s.angle*cfg.lock
  const desired=mix(kinematic+slipComp+rateComp,manual,low)
  // The driver can smoothly oppose a damaged rack while steering clear of barriers.
  const rackPull=ride.rack*(abs(turn)>.15?.55:1)
  s.steerDemand=clamp((s.wrecked?0:desired)+rackPull,-cfg.lock,cfg.lock)
  s.steer=damp(s.steer,s.steerDemand,pilot?19.5:24.5,dt)
  const sd=sin(s.steer),cd=cos(s.steer)
  const fwdFront=u*cd+(v+a*r)*sd
  const frontSlip=atan2(u*sd-(v+a*r)*cd,max(5.5,abs(fwdFront)))
  const rearSlip=atan2(b*r-v,max(5.5,speed))
  s.frontSlip=frontSlip
  s.rearSlip=rearSlip
  // A tyre sliding broadside with almost no forward motion uses its
  // friction to arrest lateral slip even with the brakes fully applied.
  const rolling=abs(v)>.31?min(1,speed/(.64*abs(v))):1
  const brakeDemand=brake*16.42*rolling*(s.brakeMult||1)
  const fBias=mix(cfg.brakes,weightF,.536)
  const stopF=brakeDemand*fBias*(1-ride.frontFade)
  const serviceR=brakeDemand*(1-fBias)*(1-ride.rearFade)
  const stopR=serviceR+s.hand*11*rolling
  const driveF=drive*cfg.drive,driveR=drive*(1-cfg.drive)
  const priority=brake>.052 ? .78:pilot ? .93:.79
  const rearPriority=brake>.052 ? .968:priority
  // ABS backs pressure off before lock-up, retaining a steering margin
  // under full braking. Wet surfaces need a larger margin.
  const modulation=1-brake*(.058+.074*wet)
  const [fl,fr,rl,rr]=ride.wheels
  const [fx0,fy0,lossF,splitF,shareF,frontUse]=axle(fl,fr,driveF-dir*stopF,frontSlip,
    capacity,cfg.corner,priority,modulation,0,stopF>abs(driveF))
  const [fx1,fy1,lossR,splitR,shareR,rearUse]=axle(rl,rr,driveR-dir*stopR,rearSlip,
    capacity,cfg.corner*1.082,rearPriority*(1-s.hand),modulation,s.hand,serviceR>abs(driveR))
  const fx=fx0*cd-fy0*sd,fy=fy0*cd+fx0*sd
  const ax=fx+fx1, ay=fy+fy1
  const groundX=-GRAVITY*(slope*cy+incline*sy)*smooth(0,1.6,speed)
  const groundY=GRAVITY*(slope*sy-incline*cy)*smooth(.37,3.5,speed)
  const longitudinal=ax+groundX-dir*resistance
  const lateral=ay+groundY
  // A wetter or softer right shoulder tugs the car to the right while
  // coasting. Under hard braking the higher-grip side can pull it back.
  // ABS and the steering assist damp the imbalance without removing it.
  const split=splitF*cd+splitR
  // Use only the achieved share of braking force. Drag, grade and later
  // collision impulses cannot heat the discs or introduce pad imbalance.
  const brakeF=clamp(dir*(driveF-fx0),0,stopF)
  const brakeR=clamp(dir*(driveR-fx1),0,stopR)
  const splitLimit=(ride.fadeBiasF||ride.fadeBiasR) ? .31:1.75
  const imbalance=clamp(split,-splitLimit,splitLimit)
  const roadMoment=(dir*ride.pull+imbalance*ride.track*.5)*(pilot ? .283:.555)*smooth(2,9,speed)
  const yawMoment=(a*fy-b*fy1+roadMoment)/cfg.inertia
  const stability=((pilot?3.83:2.47)+4.78*brake)*(1-.878*s.hand)*smooth(3,13,speed)*(s.suspMult||1)
  const yawSafe=clamp(grip/max(6,speed),.138,2.1)
  const counter=beta*stability*(1.62+smooth(.07,.184,abs(beta))*2.21)
  const corrective=clamp((target-r)*stability+counter,-3.83,3.83)
  const spin=clamp((abs(r)-yawSafe*1.24)*5.58,0,6.6)*sign(r)
  const yawAcc=yawMoment+corrective-spin*(1-.63*s.hand)
  const maxSpin=auto ? .32:.986
  // Stability control arrests a developing spin before the car can face
  // backwards in this road corridor, but leaves the driven axle free to slip.
  const arrest=smooth(maxSpin*.561,maxSpin,abs(s.yaw))*smooth(.2,3,speed)
  let nextR=clamp(r+(yawAcc-sign(s.yaw)*arrest*14)*dt,-3.15,3.15)
  // Integrate momentum in the original frame, then rotate it into the
  // new body frame. An Euler approximation to the rotation added kinetic
  // energy during high-rate spins, especially at the first contact.
  const turnStep=.5*(r+nextR)*dt,c=cos(turnStep),sn=sin(turnStep)
  const ahead=u+longitudinal*dt,across=v+lateral*dt
  let nextU=ahead*c+across*sn
  let nextV=across*c-ahead*sn
  // At walking speed the longitudinal direction is governed by the clutch.
  if(u>=0&&s.gear>0&&nextU<0||u<=0&&s.gear<0&&nextU>0)nextU=0
  if(speed<.137&&gas<.01&&s.reverseHold<=.39)nextU=0
  if((s.hand>.73||hand>.78)&&speed<.31)nextU=0
  if(s.wrecked&&speed<.171||s.d===0&&nextU<0)nextU=0
  if(speed<7){
    const slowR=nextU*Math.tan(s.steer)/cfg.wb
    // At low road speed the tyres follow the rack only once lateral
    // velocity and rotation are also close to the rolling solution.
    // A broadside impact on a parked car must still slide on its tyres.
    const residual=abs(nextV-slowR*b)+.68*abs(nextR-slowR)
    const calm=(1-smooth(1.3,7,speed))*(1-smooth(.22,1.16,residual))*(1-exp(-dt*24))
    nextR=mix(nextR,slowR,calm)
    nextV=mix(nextV,slowR*b,calm)
  }
  // Static friction cancels the brake reaction of a turned, parked
  // wheel. A real lateral impact still moves the body out of this state.
  if(nextU===0&&abs(v)<.07&&abs(r)<.065)nextR=nextV=0
  nextV*=exp(-(arrest*7.3+(s.wrecked ? .14:0))*dt)
  const engModeCap=s.engineMode===0?.94:s.engineMode===2?1.04:1
  const topCap=(car.speed*(s.engineMult||1)*engModeCap+(s.boostActive?50:0))/3.6
  s.vel=clamp(nextU,min(-12.1,u),max(u,topCap))
  s.sideVel=clamp(nextV,-39,39)
  s.rot=nextR
  const forward=s.vel*c-s.sideVel*sn,right=s.vel*sn+s.sideVel*c
  s.lat=forward*sy+right*cy
  const progress=(forward*cy-right*sy)/(1-s.l*k)
  s.d=clamp(s.d+progress*dt,0,LENGTH)
  s.l+=s.lat*dt
  if(s.d===0&&s.vel<0)s.vel=0
  s.yaw+=.5*(r+s.rot)*dt-(heading(s.d)-rRoad)
  // Net acceleration loads the suspension. A parked car stays level.
  s.ax=damp(s.ax,clamp((forward-u)/dt,-17,13),13,dt)
  s.ay=damp(s.ay,clamp((right-v)/dt,-23,23),11,dt)
  s.slide=damp(s.slide,-beta,14,dt)
  const wheelForward=s.vel*cd+(s.sideVel+a*s.rot)*sd
  stepBrakes(s,dt,brakeF,brakeR,dir*.5*(fwdFront+wheelForward),
             dir*.5*(u+s.vel),dir*.5*(r+s.rot),cd,frontUse,rearUse,shareF,shareR)
  const frontSpeed=wheelForward/(cfg.radius-.012)*(1-.073*s.abs+cfg.drive*s.tcs*.08)
  const rearSpeed=s.vel/cfg.radius*(1-.075*s.abs+.081*s.tcs)*(1-s.hand)
  s.frontWheel=(s.frontWheel+frontSpeed*dt)%(Math.PI*2)
  s.rearWheel=(s.rearWheel+rearSpeed*dt)%(Math.PI*2)
  s.wheel=s.rearWheel
  const boost=max(lossF,lossR)
  s.abs=damp(s.abs,brake>.28&&speed>3?clamp(boost*2.6,0,1):0,23,dt)
  s.tcs=damp(s.tcs,brake<.1&&gas>.1&&s.hand<.5&&speed>.18?clamp(boost*1.6,0,1):0,15,dt)
  const slip=max(abs(rearSlip),abs(frontSlip))
  const scrub=smooth(.083,.276,slip)
  const lock=s.hand*smooth(2,18,speed)
  s.slipRatio=max(scrub,lock,s.tcs*.24,s.abs*.27)
  const motion=smooth(.3,3.5,speed+abs(v))
  s.slip=damp(s.slip,clamp(motion*(s.slipRatio+ride.shoulder*.09+s.scrape*.45),0,1),20,dt)
}

// Exact underdamped response to a held target. Contact impulses add to
// the incoming velocity. Taking extra solver steps near a collision then
// leaves the body resonance and settling time unchanged.
function spring(s,position,velocity,target,stiffness,halfDamping,rate,dt,lo,hi){
  const k=stiffness*rate*rate,decay=halfDamping*rate
  const frequency=sqrt(k-decay*decay)
  const envelope=exp(-decay*dt)
  const c=envelope*cos(frequency*dt),q=envelope*sin(frequency*dt)/frequency
  const x=s[position]-target,v=s[velocity]
  const next=target+(c+decay*q)*x+q*v
  const speed=(c-decay*q)*v-k*q*x
  s[position]=clamp(next,lo,hi)
  // A hard stop absorbs outward travel without trapping a returning spring.
  s[velocity]=(next>=hi&&speed>0||next<=lo&&speed<0)?0:speed
}

export function suspension(s,dt){
  const cfg=setup[s.carId]
  const ride=s.ride,rate=cfg.spring
  const wingG=ride.wingDownN/(s.car.weight*GRAVITY)
  const pitch=clamp(s.ax*(cfg.height*.00621)+ride.pitch+.015*wingG,-.048,.033)
  const roll=clamp(s.ay*(cfg.height*.00581)+ride.roll,-.072,.072)
  // The downforce already in the grip model compresses the suspension
  // gradually. The stiffer track car supports more load per mm of travel.
  const sink=min(.014,.013*(cfg.aero*s.vel*s.vel+wingG)/(rate*rate))
  const heave=clamp((1-s.normalG)*.067+ride.heave-sink,-.032,.024)
  spring(s,'pitch','pitchRate',pitch,338,13,rate,dt,-.075,.075)
  spring(s,'roll','rollRate',roll,302,12,rate,dt,-.126,.126)
  spring(s,'heave','heaveRate',heave,248,9.5,rate,dt,-.046,.044)
  s.camYaw=damp(s.camYaw,clamp(s.yaw-.39*s.slide,-.623,.623),7.52,dt)
  s.camRoll=damp(s.camRoll,clamp(s.ay*.00107,-.032,.032),5.41,dt)
  const scrape=s.scrape*.018*sin(s.time*62.9)
  s.shake=s.damage*.064*sin(s.time*82.3)+scrape+ride.vibration
}

import {altitude,clamp,mix,smooth,tunnelShade} from './route.js'

const {abs,exp,max}=Math

// Effective thermal capacities per front/rear disc (J/K), friction-track
// fraction, track-to-core conductance (W/K), duct factor, radiating area ×
// emissivity (m²) and pad fade curve (°C, °C, maximum loss). These are
// game tunings for the three sizes of drilled rotor in coachwork.py.
export const brakeSets=[
  {front:4650,rear:4070,skin:.148,link:237,duct:1,area:.082,soft:433,hot:698,loss:.49},
  {front:5090,rear:4550,skin:.167,link:316,duct:1.26,area:.091,soft:527,hot:799,loss:.43},
  {front:3220,rear:2900,skin:.132,link:172,duct:.81,area:.061,soft:395,hot:623,loss:.533}
]

function ambient(s,height,shade){
  // Cool the air with elevation, rain, cloud cover and tunnel shade.
  return 23-.0065*height-1.85*s.wetness-3.1*s.rain-2.2*(s.cover||0)-1.4*shade
}

export function resetRotors(s){
  const ride=s.ride
  ride.ambientC=ambient(s,altitude(s.d),tunnelShade(s.d))
  ride.frontFade=ride.rearFade=ride.fadeBiasF=ride.fadeBiasR=0
  for(const w of ride.wheels){
    // Surface and rotor bulk temperature in °C, accumulated energy deposited
    // in the disc in joules, smooth incandescence and hydraulic torque loss.
    w.rotorC=w.coreC=ride.ambientC
    w.brakeJ=w.rotorGlow=w.fade=0
  }
}

// Axle work is distributed by brake pressure at low load. As the tyres
// approach saturation ABS directs more usable effort to the loaded side.
function leftShare(l,r,use){
  const a=1-l.fade,b=1-r.fade
  const x=a*l.load*l.grip,y=b*r.load*r.grip
  return x+y>0?mix(a/(a+b),x/(x+y),use):a/(a+b)
}

// Each short step consists of two half-steps of external heat flow around
// one exact exchange between the two solid masses. The internal exchange
// conserves energy even when collision detection subdivides a tick.
function advanceDisc(w,dt,pack,capacity,watts,air,flow,spray,rain,water,glowRate){
  const {skin,link,area}=pack
  const face=capacity*skin,bulk=capacity-face
  const before=w.rotorC,dry=1.97+flow*.47
  const mist=rain+spray*(water+46*w.film)
  // Estimate the track temperature at mid-step to evaluate the nonlinear
  // radiative and spray losses, even as the brakes are heating rapidly.
  const flux=watts-link*(before-w.coreC)-(dry+mist)*(before-air)
  const mid=before+.5*dt*flux/face
  const surf=mid+273.15,env=air+273.15
  const radiation=5.6704e-8*area*(surf+env)*(surf*surf+env*env)
  // Duct air passes through the vented core. Spray cools the exposed
  // face first and a vapour film limits quenching at high temperature.
  const wet=mist*(1-.51*smooth(270,610,mid))
  const outer=dry+radiation+wet
  const inner=2.37+flow*.53+mist*.126
  const halfFace=exp(-.5*dt*outer/face)
  const halfCore=exp(-.5*dt*inner/bulk)
  const heat=watts*(1-halfFace)/outer
  let x=(w.rotorC-air)*halfFace+heat
  let y=(w.coreC-air)*halfCore
  const exchange=(x-y)*(1-exp(-link*dt*(1/face+1/bulk)))
  x-=exchange*(1-skin)
  y+=exchange*skin
  w.rotorC=air+x*halfFace+heat
  w.coreC=air+y*halfCore
  w.brakeJ+=watts*dt
  w.rotorGlow=mix(w.rotorGlow,smooth(420,820,.5*(before+w.rotorC)),glowRate)
  if(w.rotorGlow<1e-6)w.rotorGlow=0
  // A brief hot surface flash can be visible without soaking the pads.
  const pad=.424*w.rotorC+.576*w.coreC
  w.fade=pack.loss*smooth(pack.soft,pack.hot,pad)
}

// Inputs are achieved braking force per kg after tyre saturation, rolling
// speeds in the direction of travel (m/s), signed turn rate in that frame
// and axle utilisation. Impact, engine drag, locked sliding rubber and
// road slope must not become rotor heat. Pads retain the other 10% of work.
// Prefer the actual torque split from the four contact patches. A brake
// bench without a tyre solve can supply axle utilisation instead.
export function stepBrakes(s,dt,front,rear,speedF,speedR,turn,steerCos,useF,useR,frontLeft,rearLeft){
  const ride=s.ride,pack=brakeSets[s.carId]
  const [fl,fr,rl,rr]=ride.wheels
  const shareF=frontLeft??leftShare(fl,fr,useF),shareR=rearLeft??leftShare(rl,rr,useR)
  const forceF=front*s.car.weight*.9*(1-.073*s.abs)
  const forceR=rear*s.car.weight*.9*(1-.075*s.abs)*(1-s.hand)
  const deltaR=turn*ride.track*.5,deltaF=deltaR*steerCos
  const speed=abs(speedR)
  const air=ride.ambientC
  const flow=pack.duct*.917*speed**.814
  const spray=smooth(.3,21,speed)
  const water=2.6*s.wetness*(1-.64*s.lamps)+11.4*s.rain
  const glowRate=1-exp(-dt*12.7)
  const frontDuct=flow*1.12,rearDuct=flow*.88
  advanceDisc(fl,dt,pack,pack.front,forceF*shareF*max(0,speedF+deltaF),air,frontDuct,spray,s.rain,water,glowRate)
  advanceDisc(fr,dt,pack,pack.front,forceF*(1-shareF)*max(0,speedF-deltaF),air,frontDuct,spray,s.rain,water,glowRate)
  advanceDisc(rl,dt,pack,pack.rear,forceR*shareR*max(0,speedR+deltaR),air,rearDuct,spray,s.rain,water,glowRate)
  advanceDisc(rr,dt,pack,pack.rear,forceR*(1-shareR)*max(0,speedR-deltaR),air,rearDuct,spray,s.rain,water,glowRate)
  ride.frontFade=(fl.fade+fr.fade)*.5
  ride.rearFade=(rl.fade+rr.fade)*.5
  ride.fadeBiasF=(fl.fade-fr.fade)/(2-fl.fade-fr.fade)
  ride.fadeBiasR=(rl.fade-rr.fade)/(2-rl.fade-rr.fade)
}

// The Corsa's hydraulic response matches aero.js. Stroke and brake are
// commanded motion in [0,1]. Geometry damage can reduce wingTravel. The
// fixed-wing cars carry their existing baked-in aerodynamic coefficients.
export function resetWing(s){
  const ride=s.ride
  ride.wingTravel=1
  ride.wingStroke=s.carId===0?smooth(16,40,s.vel):0
  ride.wingAttack=s.carId===0?smooth(.55,.95,s.brake)*smooth(19,33,s.vel):0
  ride.wingBrake=ride.wingStroke*ride.wingAttack
  ride.wingDragN=ride.wingDownN=0
}

export function stepAero(s,dt){
  const ride=s.ride,height=altitude(s.d)
  ride.ambientC=ambient(s,height,s.lamps)
  const mode=s.spoilerMode||0
  const density=1.225*(288.15/(ride.ambientC+273.15))*(1-.000118*height)
  const pressurePa=.5*density*max(0,s.vel)**2
  const aeroUp=s.aeroMult||1
  if(s.carId!==0){
    // Fixed-wing cars (Falco R, Strale 82) still respond realistically to Low Drag vs High Downforce trim!
    const trimDown=mode===1?-.08:mode===2?.24:0
    const trimDrag=mode===1?-.055:mode===2?.145:0
    ride.wingDownN=max(0,pressurePa*trimDown*aeroUp)
    ride.wingDragN=pressurePa*trimDrag
    return
  }
  const autoCruise=smooth(16,40,s.vel)
  const autoPressure=smooth(.55,.95,s.brake)*smooth(19,33,s.vel)
  // Actual physical rear wing response follows the player's spoiler mode choice
  const cruise=mode===1?.06:mode===2?1:autoCruise
  const pressure=mode===1?0:autoPressure
  const stroke=ride.wingStroke,attack=ride.wingAttack
  const travel=Number.isFinite(ride.wingTravel)?clamp(ride.wingTravel,0,1):1
  ride.wingStroke=mix(stroke,cruise,1-exp(-dt*(cruise>stroke?10.0:7.5)))
  ride.wingAttack=mix(attack,pressure,1-exp(-dt*(pressure>attack?12.5:8.5)))
  if(ride.wingStroke<1e-5)ride.wingStroke=0
  if(ride.wingAttack<1e-5)ride.wingAttack=0
  ride.wingBrake=ride.wingStroke*ride.wingAttack
  // Additional effective lift/drag areas in m². Low Drag cuts drag for faster
  // acceleration & top speed; High Downforce raises cornering load & aero drag.
  const blade=ride.wingStroke*travel,brake=ride.wingBrake*travel
  const spoilerBoost=mode===1?.45:mode===2?1.85:1
  const trimDrag=mode===1?-.048:mode===2?.125:0
  ride.wingDownN=pressurePa*(.128*blade+.308*brake)*spoilerBoost*aeroUp
  ride.wingDragN=pressurePa*((.018*blade+.051*brake+.049*brake*brake)*(mode===1?.55:mode===2?1.45:1)+trimDrag)
}

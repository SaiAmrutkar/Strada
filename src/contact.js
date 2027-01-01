import {lineup} from './motor.js'
import {setup} from './chassis.js'
import {impactRide} from './ride.js'
import {LENGTH,RAIL,PAVE,heading,curve,roadPoint,blend,bridges,tunnels,clamp,smooth} from './route.js'

const {sin,cos,hypot,abs,max,min,sign,PI}=Math
export const WRECK_DELTA_V=15

// Chamfered corner envelopes project the coachwork, with mirrors excluded.
// The solver uses (north,east) in metres and kg. A body's local frame uses
// (forward,right). At the renderer boundary only, convert to (x, y, z).
const hulls=setup.map((cfg,i)=>{
  const w=lineup[i].edge-.011,n=cfg.nose-.028,b=cfg.tail-.018
  const shoulder=i===0 ? .178:i===1 ? .137:.091
  return [[n,-w+shoulder],[n,w-shoulder],[n-.298,w],[-b+.232,w],[-b,w-shoulder],[-b,-w+shoulder],[-b+.232,-w],[n-.298,-w]]
})

function proxy(s,isPlayer){
  const pos=roadPoint(s.d,s.l)
  const id=isPlayer?s.carId:s.id
  const angle=heading(s.d)+s.yaw+(!isPlayer&&s.sign<0?PI:0)
  const c=cos(angle),r=sin(angle),u=isPlayer?s.vel:s.speed,v=s.sideVel
  const mass=lineup[id].weight
  return {s,id,isPlayer,x:-pos.z,y:pos.x,c,r,im:1/mass,ii:1/(mass*setup[id].inertia),
    vx:c*u-r*v,vy:r*u+c*v,omega:s.rot}
}
function move(a,x,y){
  const s=a.s,theta=heading(s.d),cs=cos(theta),sn=sin(theta)
  const d=(cs*x+sn*y)/max(.8,1-s.l*curve(s.d))
  s.l+=-sn*x+cs*y
  const entrant=a.isPlayer||s.ride
  s.d=clamp(s.d+d,entrant?0:-96,entrant?LENGTH:LENGTH+42)
  s.yaw+=theta-heading(s.d)
}
function faceContact(a,b){
  const shapeA=hulls[a.id].map(([x,y])=>[a.c*x-a.r*y,a.r*x+a.c*y])
  const shapeB=hulls[b.id].map(([x,y])=>[b.c*x-b.r*y+b.x-a.x,b.r*x+b.c*y+b.y-a.y])
  let depth=Infinity,nx=0,ny=0,borderA=0,borderB=0
  // Separating axes of the two convex, non-rotationally symmetric bodies.
  for(const shape of [shapeA,shapeB]){
    const orientation=shape===shapeA?1:-1
    for(let i=0;i<shape.length;i++){
      const p=shape[i],q=shape[(i+1)%shape.length]
      const dx=q[0]-p[0],dy=q[1]-p[1],length=hypot(dx,dy)
      const x=orientation*dy/length,y=-orientation*dx/length
      let hi=-Infinity,lo=Infinity
      for(const [u,v] of shapeA)hi=max(hi,u*x+v*y)
      for(const [u,v] of shapeB)lo=min(lo,u*x+v*y)
      if(hi<=lo)return null
      if(hi-lo<depth){
        depth=hi-lo;nx=x;ny=y;borderA=hi;borderB=lo
      }
    }
  }
  // The overlap of the two exposed support features determines the contact
  // patch. A square-on impact uses the middle of the bumper. The lever
  // arm in an offset hit generates yaw on both cars.
  let loA=Infinity,hiA=-Infinity,loB=Infinity,hiB=-Infinity
  const skin=.047+depth*.113
  for(const [x,y] of shapeA){
    if(x*nx+y*ny<borderA-skin)continue
    const t=-ny*x+nx*y
    loA=min(loA,t);hiA=max(hiA,t)
  }
  for(const [x,y] of shapeB){
    if(x*nx+y*ny>borderB+skin)continue
    const t=-ny*x+nx*y
    loB=min(loB,t);hiB=max(hiB,t)
  }
  const along=(max(loA,loB)+min(hiA,hiB))*.5
  const across=(borderA+borderB)*.5
  return {nx,ny,depth,x:across*nx-along*ny,y:across*ny+along*nx}
}
function local(a,x,y,nx,ny){
  return {
    point:[-a.r*x+a.c*y,.549+(a.id===2 ? .013:0),-(a.c*x+a.r*y)],
    normal:[-a.r*nx+a.c*ny,0,-(a.c*nx+a.r*ny)]
  }
}
// A direct strike through the wheel arch can collapse a tyre while a
// bumper hit spreads through the crash structure. Rear and mid-engine cars
// protect the powertrain better against nose impacts than rear intrusions.
// Each blow consumes a fraction of the remaining integrity.
export function mechanicalDamage(s,id,point,dv){
  if(dv<=1.35)return
  const [x,,z]=point,edge=lineup[id].edge
  const corner=smooth(.29,.91,abs(x)/edge)
  const severity=smooth(1.35,13.4,dv)
  const tyres=s.tyreDamage??=[0,0,0,0]
  for(let i=x>0?1:0;i<4;i+=2){
    const axle=s.ride?.wheels[i].z??(i<2?-1.24:1.36)
    // The solver touches a bumper corner before the tyre. As the end
    // structure collapses it drives the liner into the near shoulder.
    // Door hits and a small nudge have no longitudinal crush travel.
    const crush=Math.sign(z)===Math.sign(axle)?.67*smooth(5.2,12.25,dv)*smooth(.56,1.58,abs(z)):0
    const proximity=1-smooth(.22,1.61,abs(z-axle)-crush)
    // No failure at the opposite axle from a localized wheel-arch hit.
    const hit=clamp(corner*severity*1.154*proximity,0,1)
    tyres[i]+=(1-tyres[i])*hit
  }
  const zone=.284+.716*smooth(-.86,id===1 ? .71:1.15,z)
  const damage=smooth(2.85,17.2,dv)*zone*(1-.231*corner)
  s.engineDamage=1-(1-(s.engineDamage||0))*(1-damage)
}

function kinetic(a){
  const s=a.s,u=a.isPlayer?s.vel:s.speed
  return .5*((u*u+s.sideVel*s.sideVel)/a.im+s.rot*s.rot/a.ii)
}

// Race entrants keep one small local contact record. Do not copy another
// actor's state or notify the player's camera, score, sound or controls.
// Adjacent solver steps on a rail leave the dominant strike intact.
function recordsImpact(s,dv,scrape){
  if(s.lastImpact===undefined||s.wrecked||s.finished||dv<(scrape ? .836:1.946))return false
  const prev=s.lastImpact
  return !prev||s.time-prev.time>.369||dv>prev.deltaV*1.38||dv>=WRECK_DELTA_V
}

function apply(a,x,y,jx,jy){
  const s=a.s
  const u=(a.c*jx+a.r*jy)*a.im
  const v=(-a.r*jx+a.c*jy)*a.im
  // Apply equal and opposite impulses before the tyre solver takes over.
  // Per-body velocity clamps here would lose momentum on oblique impacts.
  if(a.isPlayer)s.vel+=u
  else s.speed+=u
  s.sideVel+=v
  const lateral=-a.r*x+a.c*y,fore=a.c*x+a.r*y
  const cfg=setup[a.id]
  const side=clamp(lateral/lineup[a.id].edge,-1,1)
  const end=clamp(fore/(fore<0?cfg.tail:cfg.nose),-1,1)
  const roll=(v*.123-abs(u)*side*.038)*(cfg.height/.465)
  const pitch=(u*.061-abs(v)*end*.037)*(cfg.height/.465)
  if(a.isPlayer||s.ride){
    impactRide(s,cfg,roll,pitch,fore,side,u,v)
    s.rollRate=clamp(s.rollRate+roll,-1.96,1.96)
    s.pitchRate=clamp(s.pitchRate+pitch,-1.29,1.29)
    s.heaveRate=clamp(s.heaveRate+abs(v)*.038+abs(u)*.019,-.79,.79)
  }else{
    s.pitch=clamp(s.pitch+pitch*.046,-.062,.062)
    s.roll=clamp(s.roll+roll*.043,-.093,.093)
  }
  mechanicalDamage(s,a.id,[lateral,0,-fore],hypot(u,v))
  s.rot=clamp(s.rot+(x*jy-y*jx)*a.ii,-3.36,3.36)
}
function solve(a,b,{nx,ny,depth,x,y},railSide,rails,station){
  const mb=b?.im||0,ib=b?.ii||0
  const im=a.im+mb
  const bx=b?x+a.x-b.x:0,by=b?y+a.y-b.y:0
  const shift=min(.325,depth+.00057)
  move(a,-nx*shift*a.im/im,-ny*shift*a.im/im)
  if(b)move(b,nx*shift*mb/im,ny*shift*mb/im)
  const vx=a.vx-y*a.omega-(b?b.vx-by*b.omega:0)
  const vy=a.vy+x*a.omega-(b?b.vy+bx*b.omega:0)
  const closing=vx*nx+vy*ny
  if(closing<=.001)return
  const crossA=x*ny-y*nx,crossB=bx*ny-by*nx
  const kN=im+crossA*crossA*a.ii+crossB*crossB*ib
  const e=(b ? .168:.21)*smooth(.34,2.52,closing)*(1-.69*smooth(4,23,closing))
  const targetN=(1+e)*closing
  const alongA=x*nx+y*ny,alongB=bx*nx+by*ny
  const kT=im+alongA*alongA*a.ii+alongB*alongB*ib
  const kNT=crossA*alongA*a.ii+crossB*alongB*ib
  const mu=b ? .367:.265
  const speedTangent=-vx*ny+vy*nx
  // Rotating a body about a bumper also changes the tangential speed
  // at contact. Solve the coupled normal/tangent impulse before applying
  // the Coulomb limit. A sliding patch still satisfies restitution.
  let impulse=(targetN*kT-speedTangent*kNT)/(kN*kT-kNT*kNT)
  let friction=(speedTangent-kNT*impulse)/kT
  if(abs(friction)>mu*impulse){
    const ratio=sign(speedTangent-kNT*targetN/kN)*mu
    impulse=targetN/(kN+kNT*ratio)
    friction=impulse*ratio
  }
  const jx=impulse*nx-friction*ny,jy=impulse*ny+friction*nx
  const speed=a.isPlayer?a.s.vel:a.s.speed
  const deltaV=hypot(jx,jy)*a.im,otherDeltaV=hypot(jx,jy)*mb
  const scrape=abs(speedTangent)>3.26&&closing<.365*abs(speedTangent)
  const recordA=!a.isPlayer&&recordsImpact(a.s,deltaV,scrape)
  const recordB=!a.isPlayer&&b&&recordsImpact(b.s,otherDeltaV,scrape)
  const otherSpeed=recordB?b.s.speed:0
  const energyBefore=a.isPlayer||recordA||recordB?kinetic(a)+(b?kinetic(b):0):0
  apply(a,x,y,-jx,-jy)
  if(b){
    apply(b,bx,by,jx,jy)
    // A racing driver keeps driving through a light bumper rub. Restarting
    // a full brake reaction at every tiny contact pins both cars together.
    if(b.s.ride){
      b.s.delay=max(b.s.delay,1.14*smooth(2.65,13.2,otherDeltaV))
    }else{
      b.s.delay=max(b.s.delay,clamp(otherDeltaV*.059,.21,1.72))
      b.s.brake=1
      if(otherDeltaV>=4.5)b.s.damagedStop=true
    }
    if(otherDeltaV>=WRECK_DELTA_V)b.s.wrecked=true
  }
  if(rails&&railSide)rails.strike(station,railSide,deltaV,speed,scrape,a.s.railPaint)
  if(!a.isPlayer){
    if(a.s.ride)a.s.delay=max(a.s.delay,1.14*smooth(2.65,13.2,deltaV))
    else{
      if(b||deltaV>.58)a.s.delay=max(a.s.delay,.29)
      if(deltaV>=4.5)a.s.damagedStop=true
    }
    if(deltaV>=WRECK_DELTA_V)a.s.wrecked=true
    if(recordA||recordB){
      const dx=b?nx*depth*.5:0,dy=b?ny*depth*.5:0
      const first=local(a,x+dx,y+dy,nx,ny)
      const second=b?local(b,bx-dx,by-dy,-nx,-ny):null
      const pair={traffic:!!b,closing,scrape,slipSpeed:speedTangent,normalImpulse:impulse,
        tangentImpulse:friction,energyJ:max(0,energyBefore-kinetic(a)-(b?kinetic(b):0))}
      if(recordA)a.s.lastImpact={...pair,...first,time:a.s.time,speed,deltaV,
        otherPoint:second?.point,otherGrid:b?.s.grid,critical:deltaV>=WRECK_DELTA_V}
      if(recordB)b.s.lastImpact={...pair,...second,time:b.s.time,speed:otherSpeed,deltaV:otherDeltaV,
        otherPoint:first.point,otherGrid:a.s.grid,critical:otherDeltaV>=WRECK_DELTA_V}
    }
    return
  }
  const s=a.s
  if(scrape)s.scrape=max(s.scrape,clamp(abs(speedTangent)*.046,0,1))
  const fresh=!s.contact||s.contact.other!==(b?.s??null)||railSide&&railSide!==s.contact.side
  if(deltaV<.145&&!(scrape&&fresh))return
  const dx=b?nx*depth*.5:0,dy=b?ny*depth*.5:0
  const {point,normal}=local(a,x+dx,y+dy,nx,ny)
  const other=b?local(b,bx-dx,by-dy,-nx,-ny):null
  if(b?.s.remote&&s.pair?.host){
    // Solve the pair once in the host's clock. Carry the reaction impulse
    // in the other car's body frame so the guest can apply it after a turn.
    s.pair.strike(b.s,other,point,normal,
      (b.c*jx+b.r*jy)*mb,(-b.r*jx+b.c*jy)*mb,
      impulse,friction,speedTangent,closing,max(0,energyBefore-kinetic(a)-kinetic(b)))
  }
  const side=railSide||(abs(normal[0])>.34?sign(normal[0]):sign(point[0])||1)
  const energyJ=max(0,energyBefore-kinetic(a)-(b?kinetic(b):0))
  s.notifyContact({
    force:clamp(.065+deltaV/12.3,.065,1),side,traffic:!!b,point,normal,
    energyJ,normalImpulse:impulse,tangentImpulse:friction,slipSpeed:speedTangent,
    speed,deltaV,other:b?b.s:null,otherPoint:other?.point||null,
    otherNormal:other?.normal||null,otherDeltaV,scrape,closing,
    critical:deltaV>=WRECK_DELTA_V&&!s.wrecked
  })
}

export function receiveReaction(s,t,hit){
  const [,,u,v,x,z,nx,nz,ox,oz,onx,onz,normalImpulse,tangentImpulse,slipSpeed,closing,energyJ]=hit
  const p=proxy(s,true),speed=s.vel
  apply(p,-p.c*z-p.r*x,-p.r*z+p.c*x,(p.c*u-p.r*v)/p.im,(p.r*u+p.c*v)/p.im)
  const side=abs(nx)>.34?sign(nx):sign(x)||1
  const deltaV=hypot(u,v)
  const scrape=abs(slipSpeed)>3.26&&closing<.365*abs(slipSpeed)
  if(scrape)s.scrape=max(s.scrape,clamp(abs(slipSpeed)*.046,0,1))
  s.notifyContact({
    force:clamp(.065+deltaV/12.3,.065,1),side,traffic:true,point:[x,.549,z],normal:[nx,0,nz],
    speed,deltaV,energyJ,normalImpulse,tangentImpulse,slipSpeed,closing,scrape,other:t,
    otherPoint:[ox,.549,oz],otherNormal:[onx,0,onz],otherDeltaV:deltaV*lineup[s.carId].weight/lineup[t.id].weight,
    critical:deltaV>=WRECK_DELTA_V&&!s.wrecked
  })
}

export function vehicleContact(player,traffic,isPlayer=true){
  if(abs(player.d-traffic.d)>5.49||abs(player.l-traffic.l)>5.07)return
  const a=proxy(player,isPlayer),b=proxy(traffic,false)
  const hit=faceContact(a,b)
  if(hit)solve(a,b,hit,0)
}

export function roadWidth(d,side,rails){
  const deck=blend(d,bridges,6)
  const tunnel=blend(d,tunnels,7)
  const ordinary=side<0?RAIL-.033:PAVE+.135
  return ordinary+deck*(PAVE+.057-ordinary)+tunnel*(4.405-ordinary)+(rails?.offset(d,side)??0)
}
export function barrierContact(s,isPlayer=true,rails=s.rails){
  const side=s.l<0?-1:1
  if(abs(s.l)<1.747)return
  const width=roadWidth(s.d,side,rails)
  const id=isPlayer?s.carId:s.id
  const v=s.yaw+(!isPlayer&&s.sign<0?PI:0),c=cos(v),r=sin(v)
  const upright=lineup[id].edge*abs(c)
  if(abs(s.l)+upright+2.42*abs(r)+.071<min(PAVE+.057,width))return
  // Arc curvature makes the rail stand closer to the front and rear
  // corners on the outside of a bend. Test each chamfer against that arc.
  const k=curve(s.d),scale=1/max(.8,1-k*s.l),arc=k*scale
  let extent=-Infinity,px=0,py=0,count=0
  for(const [x,y] of hulls[id]){
    const f=c*x-r*y,l=r*x+c*y
    const gap=side*(l-.5*arc*f*f)+width-roadWidth(s.d+f*scale,side,rails)
    if(gap>extent+.019)count=px=py=0
    if(gap>=extent-.019){
      px+=f;py+=l;count++
      extent=max(extent,gap)
    }
  }
  const depth=abs(s.l)+extent-width
  if(depth<=0||!count)return
  const a=proxy(s,isPlayer)
  const f=px/count,l=py/count
  const angle=heading(s.d),dx=cos(angle),dy=sin(angle)
  // At a bridge approach the curb tapers into the lane. Include its
  // slope in the contact normal, so the nose meets the taper first.
  const along=s.d+f*scale
  const slope=(roadWidth(along+.5,side,rails)-roadWidth(along-.5,side,rails))*scale
  const at=heading(along)+side*Math.atan(slope)
  const nx=-sin(at)*side,ny=cos(at)*side
  solve(a,null,{nx,ny,depth:depth/hypot(1,slope),x:dx*f-dy*l,y:dy*f+dx*l},side,rails,along)
}

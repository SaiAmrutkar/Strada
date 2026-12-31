// The Corsa's liftWing() in art/coachwork.py is packed in assembly order.
// Identify its vertex spans once, before damage can deform the body. The
// blade, stays, seals and pinned hinges are all part of one indexed draw.
function locateWing(data){
  if(data.lite||data.id!==0)return
  const {position,finish}=data.body.attributes
  const p=position.array,f=finish.array
  let i=0
  while(i<position.count&&!(f[2*i]===0&&p[3*i+1]>.97&&p[3*i+2]>1.8))i++
  // The wheel and brake draws share this material and start their IDs at 0.
  if(i===position.count||i<data.wheel.attributes.position.count||
     i<(data.calipers?.position.length??0)/3)return
  let valid=true
  function group(material,count){
    const first=i
    for(;i<first+count;i++)if(f[i*2]!==material)valid=false
    return first
  }
  function support(){
    const arm=group(14,606),base=group(2,1008)
    group(14,1008) // shoe
    const hinge=group(14,384),studs=group(17,76)
    const lower=group(17,37),upper=group(17,37)
    return {arm,base,hinge,studs,lower,upper,end:i}
  }
  const first=group(0,798) // hollow foil and left tip
  const left=support()
  group(0,21) // right tip
  const right=support()
  group(14,231) // lining
  group(15,99)  // trailing strip
  // Leave older or re-topologised shells fixed.
  if(valid)return {first,left,right,end:i}
}

function rigShader(source,{first,left:L,right:R,end}){
  // Keep the drop and carbon texture coordinates in rest space. Only the
  // following world normal, world point and clip point use the posed surface.
  const face=/vFace\s*=\s*normal\s*;/.exec(source)
  if(!face)return
  const split=face.index+face[0].length
  const tail=source.slice(split).replace(/\bposition\b/g,'aeroPoint').replace(/\bnormal\b/g,'aeroNormal')
  return /*glsl*/`
uniform vec4 wingPose, wingPins;
void liftWing(inout vec3 p,inout vec3 n){
  if(wingPose.y==0.)return;
  int i=gl_VertexID;
  if(i<${first}||i>=${end})return;
  if(i>=${R.arm})i-=${R.arm-L.arm};
  if(i>=${L.arm}&&i<${L.end}){
    // Both arms telescope above the shoe. No vertices in the free span
    // straddle this cut, including when a small dent reaches the mounts.
    if(i<${L.base}){
      if(p.y<.99)return;
    }else if(i<${L.hinge}||(i>=${L.studs}&&i<${L.lower}))return;
    if(i>=${L.lower}){
      p.yz+=(i<${L.upper})?wingPins.xy:wingPins.zw;
      return;
    }
  }
  mat2 pitch=mat2(wingPose.x,-wingPose.y,wingPose.y,wingPose.x);
  p.yz=pitch*p.yz+wingPose.zw;
  n.yz=pitch*n.yz;
}
${source.slice(0,split)}
  vec3 aeroPoint=position,aeroNormal=normal;
  liftWing(aeroPoint,aeroNormal);${tail}`
}

function smooth(a,b,x){
  const u=Math.min(1,Math.max(0,(x-a)/(b-a)))
  return u*u*(3-2*u)
}

// A measured hinge line in Y-up game coordinates. Made noticeably more
// expressive so switching Auto / Low Drag / High Downforce visibly moves
// the rear wing up, back, and into an aggressive air-brake angle.
function poseWing(pose,pins,stroke,airBrake){
  const angle=.15*stroke+.31*airBrake
  const c=Math.cos(angle),s=Math.sin(angle)
  const dy=1.028*(1-c)-2.00783*s+.135*stroke+.018*airBrake
  const dz=2.00783*(1-c)+1.028*s+.032*stroke
  pose[0]=c;pose[1]=s;pose[2]=dy;pose[3]=dz
  // Each pin centre is attached to the same triangle on either side of
  // the stay. Use its barycentric contribution from the two moving corners
  // so the circular steel heads translate without stretching.
  pins[0]=.37293*((c-1)*1.03345+s*1.98987+dy)
  pins[1]=.37293*((c-1)*1.98987-s*1.03345+dz)
  pins[2]=.70335*((c-1)*1.03279+s*2.00182+dy)
  pins[3]=.70335*((c-1)*2.00182-s*1.03279+dz)
}

// A bent linkage loses travel. With 16 mm of permanent deflection the
// mechanism jams and the damage solver alone determines the final shape.
function clearance(rest,current,rig){
  if(rest===current)return 1
  let peak=0
  for(let i=3*rig.first;i<3*rig.end;i++){
    peak=Math.max(peak,Math.abs(current[i]-rest[i]))
    if(peak>=.016)return 0
  }
  return 1-smooth(.002,.016,peak)
}

export function attachAero(car,sharedLayout){
  const rig=locateWing(car.data)
  // The garage prelinks one player vertex layout. Stationary wings
  // bind a permanent identity pose. The uniform guard skips even the
  // vertex ID check, so the Corsa ranges never address another body.
  const layout=rig||(!car.data.lite&&sharedLayout&&locateWing(sharedLayout))
  if(!layout)return
  const source=rigShader(car.material.vertexShader,layout)
  if(!source)return
  car.material.vertexShader=source
  const pose=new Float32Array([1,0,0,0]),pins=new Float32Array(4)
  car.material.uniforms.wingPose={value:pose}
  car.material.uniforms.wingPins={value:pins}
  if(!rig)return
  const rest=car.data.body.attributes.position.array
  let previous,revision,travel=1,last,stroke=0,attack=0
  return function updateAero(state){
    const {time,vel,brake}=state
    if(!Number.isFinite(time))return
    const attr=car.shell.geometry.attributes.position
    if(attr!==previous||attr.version!==revision){
      previous=attr;revision=attr.version
      travel=clearance(rest,attr.array,rig)
    }
    const ride=state.ride
    if(ride && Number.isFinite(ride.wingStroke)&&Number.isFinite(ride.wingBrake)){
      // The physics integrator runs faster than the displayed frames.
      // Both the air load and linkage use this exact actuator state.
      ride.wingTravel=travel
      poseWing(pose,pins,ride.wingStroke*travel,ride.wingBrake*travel)
      return
    }
    const cruise=smooth(16,40,vel||0)
    const pressure=smooth(.55,.95,brake||0)*smooth(19,33,vel||0)
    // Use the simulation clock so menu or photo passes never advance the
    // actuator. A new car or a route reset starts at the appropriate pose.
    if(last===undefined||time<last){
      stroke=cruise;attack=pressure
    }else{
      const dt=time-last
      stroke+=(cruise-stroke)*(1-Math.exp(-dt*(cruise>stroke?4.7:2.9)))
      attack+=(pressure-attack)*(1-Math.exp(-dt*(pressure>attack?11:5)))
    }
    last=time
    if(stroke<1e-5)stroke=0
    if(attack<1e-5)attack=0
    poseWing(pose,pins,stroke*travel,stroke*attack*travel)
  }
}

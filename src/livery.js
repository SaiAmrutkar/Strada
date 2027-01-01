// Small, per-car paint orders. All measurements in the graphics below are
// in metres in the car's undeformed Blender coordinates. No decal textures.
export const liveries=['Plain','Twin stripe','Targa','Tricolore']
export const finishes=['Gloss','Satin','Pearl']
export const rims=['Factory','Silver','Bronze','Graphite','Satin Gold','Chrome','Obsidian']
export const designOptions=[liveries,finishes,rims]
export const raceNumbers=['24','68','82']
// Indexed by the starting slot, never by the live running order. The
// two Falcos and the two Corsas each have different stripe layouts.
const gridDesigns=[
  [0,0,0], // Ordinary road traffic
  [2,0,2], // Serra, vermilion and gold
  [1,2,1], // Riva, pearl with twin graphite stripes
  [3,0,2], // Bellini, green and tricolore
  [1,0,3], // Gallo, yellow and graphite
  [3,2,3], // Costa, blue pearl and tricolore
]
export function gridDesign(grid){
  return Number.isInteger(grid)&&gridDesigns[grid]||gridDesigns[0]
}
export function designFor(saved){
  return designOptions.map((choices,i)=>{
    const choice=saved?.[i]
    return Number.isInteger(choice)&&choice>=0&&choice<choices.length?choice:0
  })
}
export function normalizedPaint(colours,i,value){
  if(typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value))return value.toLowerCase()
  return Number.isInteger(value)&&value>=0&&value<colours.length?value:i
}
export const liveryShader=/*glsl*/`
uniform vec4 coachFinish;
vec3 forgedRim(float tone){
  if(tone<1.5)return vec3(.438,.447,.457);
  if(tone<2.5)return vec3(.517,.309,.137);
  if(tone<3.5)return vec3(.069,.073,.079);
  if(tone<4.5)return vec3(.72,.52,.16);
  if(tone<5.5)return vec3(.82,.84,.87);
  return vec3(.022,.024,.028);
}
float inkBand(float d,float mid,float halfWidth,float aa){
  return 1.-smoothstep(halfWidth-aa,halfWidth+aa,abs(d-mid));
}
#ifndef LITE
float numeralStroke(vec2 p,vec2 a,vec2 b){
  vec2 line=b-a;
  vec2 nearPt=a+clamp(dot(p-a,line)/dot(line,line),0.,1.)*line;
  return length(p-nearPt);
}
// Enamel racing plates, painted numerals with a slight slant.
float raceNumeral(vec2 p,float digit){
  p.x-=p.y*.152;
  if(digit==2.){
    vec2 k=p-vec2(0.,.041);
    float d=length(k);
    float c=abs(d-.038);
    if(k.y<0.&&k.x<0.)c=length(k+vec2(.038,0.));
    if(k.y<-.024)c=length(k-vec2(.029,-.024));
    float ramp=numeralStroke(p,vec2(.029,.017),vec2(-.039,-.069));
    float line=numeralStroke(p,vec2(-.039,-.069),vec2(.043,-.069));
    return min(c,min(ramp,line))-.0145;
  }
  if(digit==4.){
    float stem=numeralStroke(p,vec2(.023,-.076),vec2(.023,.073));
    float rise=numeralStroke(p,vec2(-.049,-.027),vec2(.016,.075));
    float line=numeralStroke(p,vec2(-.049,-.027),vec2(.044,-.027));
    return min(stem,min(rise,line))-.0145;
  }
  float ring=abs(length(p+vec2(0.,.035))-.041);
  if(digit==6.){
    float ramp=numeralStroke(p,vec2(-.034,-.012),vec2(.024,.073));
    return min(ring,ramp)-.014;
  }
  return min(ring,abs(length(p-vec2(0.,.041))-.036))-.014;
}
vec3 roundel(vec3 c,vec2 p,float aa){
  float r=length(p);
  if(r>.213+aa)return c;
  const vec3 ivory=vec3(.967,.933,.815);
  const vec3 ink=vec3(.036,.054,.071);
  float outer=1.-smoothstep(.203-aa,.203+aa,r);
  float rim=inkBand(r,.188,.005,aa);
  float id=coachFinish.w;
  float number=p.x<0.?(id<.5?2.:id<1.5?6.:8.):(id<.5?4.:id<1.5?8.:2.);
  p.x+=p.x<0.?.065:-.065;
  float printMask=1.-smoothstep(-aa,aa,raceNumeral(p,number));
  return mix(c,mix(ivory,ink,max(rim,printMask)),outer);
}
#endif
vec3 racingPaint(vec3 c,vec3 p){
  float aa=clamp(max(length(dFdx(p)),length(dFdy(p)))*.57,.00044,.073);
  const vec3 red=vec3(.876,.059,.014);
  const vec3 white=vec3(.944,.923,.848);
  const vec3 black=vec3(.023,.032,.048);
  const vec3 brass=vec3(.925,.653,.238);
  const vec3 green=vec3(.013,.427,.207);
  vec3 stripe=dot(c,vec3(.263,.656,.081))>.55?black:white;
  float x=abs(p.x),y=p.y,z=p.z;
  float livery=coachFinish.x;
  float rocker=y-.267-.036*smoothstep(-.7,.98,z);
  if(livery<1.5){
    float mask=max(inkBand(x,.099,.083,aa),inkBand(x,.209,.007,aa));
    mask=max(mask,inkBand(rocker,0.,.022,aa)*smoothstep(.703,.773,x));
    c=mix(c,stripe,mask);
  }else if(livery<2.5){
    float lane=abs(p.x-.234);
    c=mix(c,black,inkBand(lane,0.,.14,aa));
    c=mix(c,brass,max(inkBand(lane,.151,.006,aa),inkBand(p.x,.322,.018,aa)));
    if(x>.63){
      float slope=z-.372-.88*(y-.407);
      float side=smoothstep(.706,.808,x)*(1.-smoothstep(.91,1.08,y));
      float ribbon=max(inkBand(rocker,.021,.065,aa),inkBand(slope,.23,.15,aa)*smoothstep(-.055,.03,rocker));
      c=mix(c,black,ribbon*side);
      float pin=max(inkBand(slope,.021,.022,aa)*smoothstep(.061,.101,rocker),inkBand(rocker,.109,.007,aa));
      c=mix(c,brass,pin*side);
    }
    #ifndef LITE
      if(x>.742&&abs(z+.148)<.263)c=roundel(c,vec2(-sign(p.x)*(z+.148),y-.563),aa);
      if(z<-.98&&p.x<-.13&&y>.491)c=roundel(c,vec2(-p.x-.378,z+1.529)*1.107,aa);
    #endif
  }else{
    // One uninterrupted forty-five millimetre stripe per colour.
    float s=p.x;
    float w=.045;
    float mask=inkBand(s,0.,w*1.5,aa);
    if(x>.77){
      s=rocker-.013;
      w=.023;
      mask=inkBand(s,0.,w*1.5,aa)*smoothstep(.77,.85,x);
    }
    vec3 tricolor=mix(green,white,smoothstep(-w*.5-aa,-w*.5+aa,s));
    tricolor=mix(tricolor,red,smoothstep(w*.5-aa,w*.5+aa,s));
    c=mix(c,tricolor,mask);
  }
  return c;
}
`

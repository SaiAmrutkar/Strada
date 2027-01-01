import * as T from 'three'
import {asset,binary} from './asset.js'
import {CabinLight,cabinSun} from './cabin-light.js'
import {seatCamera} from './photo-views.js'
import {common} from './light.js'
import {clamp,heading} from './route.js'
import {makeInstruments,mechanicalReadings,paddleTravel,auxiliarySweep,consoleTravel,clutchTravel} from './cockpit-dials.js'
import {makeGrip} from './cockpit-hands.js'
import {makeHide} from './cockpit-grain.js'
import {createGlassState,weatherVertex,weatherPane} from './cockpit-weather.js'

const vert=common+weatherVertex+/*glsl*/`
  attribute vec3 finish;
  uniform vec4 palms[2],sleeves[2],gripShade;
  uniform vec2 gripCurve;
  uniform vec3 wrists[2];
  uniform vec4 dialAngle;
  uniform vec2 shiftPull;
  uniform vec4 controls;
  uniform float clutch;
  vec3 twist(vec3 p,vec4 q){return p+2.*cross(q.xyz,cross(q.xyz,p)+q.w*p);}
  varying vec2 st;
  varying vec3 localPos, worldPos, worldNormal, ray;
  varying float occ;
  varying float sunlight;
  flat varying int surface;
  #ifdef CABIN_PANE
  uniform vec3 cabinEye;
  uniform float cabinStep;
  varying vec4 dashReturn;
  // Reflect each vertex of the curved windscreen onto the actual top
  // roll of the dashboard. The coordinates follow dashboard.xsec() in
  // the modeller, so the demister slots move with the viewer.
  vec4 dashboardReflection(){
    vec3 incoming=safeNorm(position-cabinEye);
    vec3 r=reflect(incoming,normal);
    vec2 hit=position.xz+r.xz*((position.y-.782)/max(.21,-r.y));
    float v=hit.x/.811;
    float depth=-hit.y+.102*v*v-.024*cos(v*8.4823);
    float pad=smoothstep(.587,.748,depth)*(1.-smoothstep(.916,1.08,depth));
    pad*=1.-smoothstep(.749,.956,abs(v));
    float edge=1.-abs(dot(incoming,normal));
    float brightness=.791+.792*sunlight*max(.18,sun.y);
    float film=pad*(.023+.026*edge*edge)*(1.-under);
    return vec4(v,depth-.889+.121*v*v,brightness,film);
  }
  #endif
  vec3 rollPointer(vec3 d,vec2 cs){
    // Chart plane matches the 0.348 radian tilt of the instrument carrier.
    vec3 up=vec3(0.,cos(.348),-sin(.348));
    vec2 v=vec2(d.x,dot(d,up));
    vec2 change=mat2(cs.x,-cs.y,cs.y,cs.x)*v-v;
    return d+vec3(change.x,0.,0.)+up*change.y;
  }
  void main(){
    #ifdef CABIN_DEPTH
    // Opaque enamel lives on the switch cap beneath these masked quads.
    // Their transparent areas must never cast a rectangular shadow.
    if(finish.x==22.||finish.x==53.){
      gl_Position=vec4(0.,0.,2.,1.);
      return;
    }
    #endif
    vec3 displaced,posedNormal=normal;
    int role=int(finish.z+.5);
    occ=finish.y;
    if((finish.x>=45.&&finish.x<=53.)||finish.x==57.||finish.x==69.){
      int side=position.x>0.?1:0;
      float t=clamp((-.028-position.y)/.083,0.,1.);
      float arm=t*t*(3.-2.*t);
      vec4 palm=palms[side];
      vec4 pose=normalize(mix(palm,sleeves[side],arm));
      vec3 joint=vec3(sign(position.x)*.214,-.054,.074);
      vec3 offset=position-joint;
      float curve=gripCurve[side];
      if(abs(curve)>.00001&&position.y>-.087){
        // Follow the local bend of the hoop from the little finger to
        // the index. Account for the shear when lighting the leather.
        float reach=position.y>0.?.044:.028;
        float t=min(1.,abs(position.y)/reach);
        float u=min(1.,(position.y+.087)/.043);
        float s=t*t*(3.-2.*t),w=u*u*(3.-2.*u);
        offset.x+=curve*s*w;
        float slope=6.*(sign(position.y)*w*t*(1.-t)/reach+s*u*(1.-u)/.043);
        posedNormal.y-=curve*slope*normal.x;
      }
      displaced=wrists[side];
      if(position.y<-.028){
        // Integrate the wrist's turn along its centreline. Rotating every
        // sleeve ring around a single point kinks the cuff under full lock.
        // The finger joints stay anchored to the rim above the little finger.
        vec3 line=vec3(sign(position.x)*.272,-1.,.364);
        float distanceFromWrist=-position.y-.054;
        float handLength=.083*(t-t*t*t*(1.-.5*t))-.026;
        float armLength=distanceFromWrist-handLength;
        offset-=line*distanceFromWrist;
        displaced+=twist(line,palm)*handLength+twist(line,sleeves[side])*armLength;
        float lift=smoothstep(.02,.138,wrists[side].y);
        displaced.xy+=vec2(sign(position.x)*min(.034,.213*armLength),-.018*arm)*lift;
      }
      displaced+=twist(offset,pose);
      if(modelID<1.5&&position.z<.002&&abs(displaced.x)<.161&&displaced.y>-.062&&displaced.y<.094){
        // The index and middle fingers pull the blade. As the wheel turns,
        // the stationary paddle can also press the other finger pads.
        // Work in the pitched column frame, where Z points at the driver.
        float x=abs(displaced.x),y=displaced.y;
        float pull=side==0?shiftPull.x:shiftPull.y;
        float travel=pull*smoothstep(.081,.134,x);
        float reach=smoothstep(-.062,-.048,y)*(1.-smoothstep(.079,.094,y));
        float contact=reach*smoothstep(.094,.106,x)*(1.-smoothstep(.143,.161,x));
        float curl=role>=7?(1.-smoothstep(.143,.17,abs(position.x)))*(1.-smoothstep(-.032,.002,position.z)):0.;
        // Include the raised enamel inset. Ease the hide onto its face,
        // allowing 1.2 mm of softness at the point of contact.
        y-=modelID<.5?.003:.008;
        float cap=smoothstep(.022,.034,y)*(1.-smoothstep(.060,.071,y))*(1.-smoothstep(.132,.14,x));
        float depth=-.03822+.00144*cap+.00979*travel*(1.-curl)-displaced.z;
        float compression=.5*(depth+sqrt(depth*depth+5.33e-7));
        displaced.yz+=contact*(vec2(modelID<.5?-.00024:.00014,.00979)*travel*curl+vec2(0.,compression));
      }
      posedNormal=twist(posedNormal,pose);
      bent=0.;
    }else if(role>=11){
      bent=0.;
      displaced=position;
      if(role==14){
        float extension=(position.y-.347)*4.;
        displaced.xz+=controls.zw*clamp(extension,0.,1.);
        if(extension>0.&&extension<1.)
          posedNormal.y-=4.*dot(controls.zw,normal.xz);
      }else{
        float a=role==11?.225*controls.x:role==12?.172*controls.y:.316*clutch;
        vec2 axis=vec2(.475,-.611);
        mat2 pedal=mat2(cos(a),sin(a),-sin(a),cos(a));
        displaced.yz=axis+pedal*(position.yz-axis);
        posedNormal.yz=pedal*normal.yz;
      }
    }else if(role==9||role==10){
      bent=0.;
      int slot=role-9;
      vec4 f=wingRig[slot];
      mat2 spin=mat2(f.x,-f.y,f.y,f.x);
      displaced=position;
      displaced.xz=spin*position.xz+f.zw;
      posedNormal.xz=spin*normal.xz;
      if(wingRise[slot]<-1.)displaced=vec3(0.,0.,1.);
      else displaced.y+=wingRise[slot];
    }else if(role>0){
      bent=0.;
      if(role<=2){
        float pull=role==1?shiftPull.x:shiftPull.y;
        displaced=position+vec3(0.,.0024,.0095)*pull*smoothstep(.081,.134,abs(position.x+.345));
      }else{
        float a=role==3?dialAngle.x:role==4?dialAngle.y:role==5?dialAngle.z:dialAngle.w;
        float x=role==3?151.:role==4?-151.:role==5?-386.:386.;
        vec3 axis=vec3(-.345,.812,-.583);
        if(modelID>1.5)axis+=vec3(x/2400.,-.012,0.);
        else if(role==4||role==5)axis.x+=role==4?-.125:.125;
        vec2 cs=vec2(cos(a),sin(a));
        displaced=axis+rollPointer(position-axis,cs);
        posedNormal=rollPointer(normal,cs);
      }
    }else{
      int id=int(finish.x+.5);
      displaced=movePanel(position,id,uv);
      // Only the wheel uses column-local coordinates in this branch.
      if(abs(position.z)<.08&&abs(position.y)<.22&&abs(position.x)<.22){
        vec2 l=position.xy-gripShade.xy,r=position.xy-gripShade.zw;
        occ*=.577+.423*smoothstep(.0008,.0048,min(dot(l,l),dot(r,r)));
      }
      if(sweep>0.&&id>=40&&id<=43){
        float a=sweep*((id==40||id==42)?1.584:1.271);
        vec3 axis=vec3(0.,-.83,.55776);
        posedNormal=normal*cos(a)+cross(axis,normal)*sin(a)+axis*dot(axis,normal)*(1.-cos(a));
      }
      if(id==18&&bent>.006&&abs(normal.y)>.21){
        float amount=bent;
        vec3 dx=vec3(.003,-.003*normal.x/normal.y,0.);
        vec3 dz=vec3(0.,-.003*normal.z/normal.y,.003);
        vec3 x1=movePanel(position+dx,id,uv)-displaced;
        vec3 z1=movePanel(position+dz,id,uv)-displaced;
        posedNormal=normalize(cross(z1,x1));
        bent=amount;
      }
    }
    vec4 p=modelViewMatrix*vec4(displaced,1.);
    #ifndef CABIN_DEPTH
    localPos=position;
    worldPos=(modelMatrix*vec4(displaced,1.)).xyz;
    worldNormal=mat3(modelMatrix)*posedNormal;
    ray=transpose(mat3(viewMatrix))*p.xyz;
    vec3 n=dot(worldNormal,ray)>0.?-worldNormal:worldNormal;
    sunlight=surfaceLight(worldPos,safeNorm(n));
    surface=int(finish.x+.5);
    #ifdef CABIN_PANE
    dashReturn=surface==26&&cabinStep>0.?dashboardReflection():vec4(0.);
    #endif
    st=uv;
    #endif
    gl_Position=projectionMatrix*p;
  }
`
const interfaces=/*glsl*/`
  varying vec2 st;
  varying vec3 localPos, worldPos, worldNormal, ray;
  varying float occ;
  flat varying int surface;
  uniform sampler2D beads;
  uniform samplerCube probe;
  uniform mat3 carInverse;
  uniform float modelID, damp;
  uniform vec4 crashLight;
  float fifth(float x){return x*x*x*x*x;}
`
const cabin=/*glsl*/`
  uniform vec3 paintRGB, tunnelHue, cabinEye, brakeIndicators;
  uniform vec4 wingRig[2];
  uniform vec4 controls,dialAngle;
  uniform float odometer;
  varying float bent;
  varying float sunlight;
  uniform sampler2D instruments, navigation, engraving, rearView, hideMap;
  uniform vec4 interiorTrim;
  uniform float chronoTime, driveLoad, lateralG, rainRate;
  uniform float revs;
  vec3 rear(bool wing,vec3 V,vec3 N){
    vec2 p=st-.5;
    bool left=localPos.x<0.;
    vec2 center=wing?vec2(left?.707:.293,.486):vec2(.5,.501);
    vec2 scale=wing?vec2(.44,.77):vec2(.853,.795);
    vec2 uv=center+vec2(-p.x,p.y)*scale*(1.+dot(p,p)*(wing?.128:.055));
    float live=1.;
    if(wing){
      // The image swings through twice the hinge angle. Reproject within
      // the shared 33-degree rear view and blend into the environment when
      // a bent casing points beyond the edges of the camera's frustum.
      vec2 hinge=wingRig[left?0:1].xy;
      if(abs(hinge.y)>.0001){
        float c=hinge.x*hinge.x-hinge.y*hinge.y,s=2.*hinge.x*hinge.y;
        float x=(.5-uv.x)*2.07349;
        float z=c-x*s;
        uv=.5+vec2(-(c*x+s)/2.07349,uv.y-.5)/max(.01,z);
        vec2 edge=min(uv,1.-uv);
        live=smoothstep(.0,.053,min(edge.x,min(edge.y,z)));
      }
    }
    vec3 env=textureLod(probe,reflect(-V,N),2.).rgb;
    vec3 col=mix(env*.805,texture2D(rearView,uv).rgb,live);
    float rim=min(.5-abs(p.x),.5-abs(p.y));
    col*=wing?vec3(.785,.859,.923):vec3(.893,.911,.924);
    col=mix(col,col*.37,smoothstep(.417,.524,abs(p.x))*.73);
    col+=.042*(1.-smoothstep(.0,.012,rim));
    col+=vec3(.019,.024,.027)+.034*env;
    if(wing){
      vec4 drops=texture2D(beads,st*vec2(.42,.215));
      col=mix(col,col*.38+pow(abs(drops.g-.5)*2.,3.)*.8,drops.b*damp*.48);
      float ownSide=(left?p.x:-p.x)-.411-(p.y+.37)*.132;
      float flank=live*smoothstep(-.012,.003,ownSide)*(1.-smoothstep(-.17,.109,p.y));
      vec3 body=paintRGB*(.396-.183*p.y)+col*.181;
      body+=.138*(1.-smoothstep(.001,.014,abs(ownSide-.017)));
      col=mix(col,body,flank);
    }else{
      // The glass is seen through the sloped backlight.
      float deck=smoothstep(.351,.46,-p.y+.162*p.x*p.x);
      float frame=smoothstep(.397,.483,p.y+.344*p.x*p.x);
      col=mix(col,vec3(.041,.045,.053),max(deck,frame)*.864);
    }
    return col;
  }
  float pointer(vec2 p,float a,float reach,float width){
    vec2 d=vec2(cos(a),sin(a));
    float l=clamp(dot(p,d),-.071,reach);
    float feather=max(.005,fwidth(p.y));
    return 1.-smoothstep(width,width+feather,length(p-d*l));
  }
  vec3 supplementary(int m){
    vec2 p=st-.5;
    float mark=texture2D(engraving,(st+vec2(float(m-54),1.))/8.,-.37).r;
    vec3 tint=m==54?vec3(.952,.96,.972):vec3(1.,.809,.527);
    float r=length(p);
    float grain=cos(r*309.)*(1.-smoothstep(.012,.029,fwidth(r)));
    vec3 col=vec3(.055,.058,.063)+vec3(.056,.051,.041)*(1.-2.*r)+.006*grain+mark*tint;
    float value=m==55?driveLoad:sat(.5+.25*lateralG);
    // The engravings use canvas Y-down coordinates. The needle pivots in
    // Y-up panel space. The neutral lateral-load mark is at twelve o'clock.
    float a=m==54?1.57079633-chronoTime*.104719755:
                  mix(-${auxiliarySweep[0].toFixed(8)},-${auxiliarySweep[1].toFixed(8)},value);
    if(m==54){
      float minutes=1.57079633-chronoTime*.00174533;
      // Keep the minute hand inside the numeral ring. The seconds hand
      // is a slender open-work needle, with its painted end on the ticks.
      col*=1.-.45*pointer(p-vec2(.014,-.017),minutes,.183,.017);
      col=mix(col,vec3(.864,.826,.756),pointer(p,minutes,.188,.011));
    }
    float rim=m==54?1.-smoothstep(.187,.222,r)+smoothstep(.366,.392,r):1.;
    float width=m==54?.0034+.0043*rim:.0085;
    col*=1.-.41*pointer(p-vec2(.009,-.014),a,.394,width+.003);
    float hand=pointer(p,a,m==54?.426:.4,width);
    float thru=1.-.61*mark*(1.-rim);
    col=mix(col,mix(vec3(.9,.26,.127),vec3(1.,.201,.071),rim),hand*thru);
    // Swaged centre boss and its polished highlight on the upper edge.
    float edge=1.-smoothstep(.032,.050,r);
    float crown=1.-smoothstep(.01,.025,r);
    vec3 boss=mix(vec3(.169,.146,.114),tint,smoothstep(.002,.034,p.y-p.x*.47));
    col=mix(col,mix(boss,vec3(.061,.067,.074),crown),edge);
    return col;
  }
  // The index floats a few millimetres above the dial. Project the arm
  // and its counterweight onto the print before adding the lens reflection.
  float pointerShadow(vec2 p,float a,bool tip){
    vec2 axis=vec2(cos(a),-sin(a));
    p-=vec2(.024,-.043);
    float reach=clamp(dot(p,axis),tip?.667:-.159,.951);
    float distance=length(p-axis*reach);
    float w=mix(.041,.015,reach);
    return 1.-smoothstep(w-.014,w+.055,distance);
  }
  // The lens is part of the dial shader. For each round instrument reconstruct
  // its local glass curvature from the same millimetre centres as the lathe.
  vec3 instrumentGlass(vec3 screen,int m,vec3 V,vec3 N,float fresnel){
    bool classic=modelID>1.5;
    bool watch=m>=54;
    bool roundDial=m==20&&(classic||modelID<.5);
    vec2 p=2.*(st-.5);
    float angle=0.;
    bool tip=false;
    if(roundDial){
      p*=vec2(480.,180.);
      if(classic){
        bool smallGauge=abs(p.x)>310.;
        angle=smallGauge?(p.x<0.?dialAngle.z:dialAngle.w):(p.x<0.?dialAngle.y:dialAngle.x);
        p.x-=sign(p.x)*(smallGauge?386.:151.);
        p/=smallGauge?71.:137.;
      }else if(abs(p.x)>177.){
        angle=p.x<0.?dialAngle.y:dialAngle.z;
        p.x-=sign(p.x)*300.;
        p/=108.;
      }else{
        angle=dialAngle.x;
        p/=158.;
        tip=true;
      }
    }
    float r=watch||roundDial?length(p):max(abs(p.x),abs(p.y));
    bool dome=(watch||roundDial)&&r<1.;
    vec3 E=carInverse*V;
    // A weak anti-reflective blue film catches the side windows. The crown
    // bows the source reflection and the deep return shades the upper rim.
    vec3 bulge=vec3(p.x,p.y*.94,-p.y*.341)*(dome?.123:.008);
    vec3 coated=safeNorm(N+transpose(carInverse)*bulge);
    vec3 rayOut=reflect(-V,coated);
    vec3 reflection=textureLod(probe,rayOut,2.1).rgb;
    vec3 window=carInverse*rayOut;
    float high=smoothstep(.08,.996,p.y+.196*p.x-.21*E.x);
    float shade=dome?smoothstep(.741,.993,r):smoothstep(.867,1.,r);
    float lens=(dome?.73:.379)+high*.51;
    float falloff=1.-shade*(.231+.327*high);
    float key=under*.79+dusk*(1.-under)*.224;
    float luminance=m==21?.997:1.017;
    if(classic)luminance=m==21?1.042:1.;
    float h=p.y+.204*p.x+.17*E.x-.184*E.y+(dome?.184:0.)*r*r;
    float slash=smoothstep(.066,.145,h)*(1.-smoothstep(.155,.596,h));
    float ar=1.-smoothstep(.018,.064,abs(h-.773));
    vec3 film=vec3(.066,.082,.107)*(high*.41+slash*.38+ar*.29)*lens;
    // The light reflected from the rear glass moves across each bowed
    // lens independently as the view passes from one seat to the other.
    float horizon=window.y+.085*window.x-.052+.044*window.x*window.x;
    float flare=smoothstep(-.046,.029,horizon)*(1.-smoothstep(.049,.192,horizon));
    flare*=1.-smoothstep(.414,.81,abs(window.x));
    film+=reflection*(.029+.284*fresnel+.039*high+.067*flare);
    film+=mist*(.031+.037*high)*flare*lens;
    if(dome){
      // A silver crescent from the rolled glass edge under the leather brow.
      float lip=1.-smoothstep(.006,.026,abs(r-.926));
      float side=smoothstep(.24,.91,abs(p.x-.15*E.x));
      float edge=1.-smoothstep(.005,.023,abs(r-.965));
      film+=vec3(.116,.134,.15)*lip*smoothstep(-.23,.714,p.y-.47*p.x);
      film+=vec3(.154,.136,.112)*edge*side;
      film*=1.-.42*smoothstep(.487,.981,p.y+.17*E.y);
      if(roundDial){
        float ghost=pointerShadow(p,angle,tip);
        float spindle=tip?0.:1.-smoothstep(.093,.195,length(p-vec2(.025,-.054)));
        screen*=1.-.505*max(ghost,spindle);
        // A turned track at the outer edge catches oblique light.
        float edgeLight=smoothstep(.756,.911,r)*(1.-smoothstep(.921,.969,r));
        film+=vec3(.042,.038,.031)*edgeLight*sat(.5-.35*p.y+.45*p.x);
      }
    }
    if(roundDial&&r>=1.)film*=.284;
    vec3 glow=classic?vec3(1.,.693,.337):vec3(.527,.779,.941);
    return screen*falloff*luminance+film*(1.-.86*key)
          +glow*(.005+.019*key)*(1.-smoothstep(.88,1.,r));
  }
  // Navigation stays free of duplicated speed, gear and status overlays.
  // Oblique steering is the moment the driver needs an unbroken route.
  float glazingLight(vec3 p,vec3 S){
    // Intersect a sun ray with the sloping windshield and door aperture.
    // Only the interior receives these soft occluders.
    float t=(.773+.666*(p.z+1.02)-p.y)/max(.01,S.y-.666*S.z);
    vec3 f=p+S*t;
    float w=.815-.191*clamp((f.y-.773)/.554,.0,1.);
    float windscreen=(1.-smoothstep(w-.055,w+.015,abs(f.x)))
                    *(1.-smoothstep(1.238,1.311,f.y))*smoothstep(.753,.833,f.y);
    float x=sign(S.x);
    float u=(.806+.355*(.83-p.y)-p.x*x)/max(.01,abs(S.x)+.355*S.y);
    vec3 door=p+S*u;
    float side=smoothstep(-.61,-.508,door.z-(door.y-.83)*1.319)
               *smoothstep(.775,.871,door.y)*(1.-smoothstep(1.205,1.274,door.y));
    return max(windscreen,side);
  }
  // Intersect the reflected ray with the sloping windscreen, side opening
  // and rear light. Distances are left in homogeneous form so there is no
  // division at a grazing angle. The width is the reflected lobe's spread.
  vec3 reflectedOpenings(vec3 p,vec3 r,float spread){
    float k=r.y-.666*r.z;
    float toGlass=.773+.666*(p.z+1.02)-p.y;
    vec2 f=p.xy*k+r.xy*toGlass;
    float front=min(min(f.y-.79*k,1.287*k-f.y),
                    .804*k-abs(f.x)-.303*(f.y-.79*k));
    float sx=abs(r.x);
    vec2 d=p.zy*sx+r.zy*(.75-sign(r.x)*p.x);
    float rake=d.x+.59*sx-1.11*(d.y-.806*sx);
    float side=min(min(d.y-.798*sx,1.251*sx-d.y),min(rake,.683*sx-d.x));
    vec2 b=p.xy*r.z+r.xy*(1.09-p.z);
    float back=min(min(b.y-.814*r.z,1.183*r.z-b.y),.616*r.z-abs(b.x));
    vec3 edge=vec3(front,side,back);
    vec3 view=smoothstep(vec3(-spread),vec3(spread),edge);
    vec3 lit=view*vec3(1.,.98,.581);
    float open=max(lit.x,max(lit.y,lit.z));
    // Thin polished margins pick up the sky. Satin finishes see a wider
    // band and a softer return from the paint on the opposite door.
    float margin=max(front,max(side,back));
    float rail=1.-smoothstep(.0,spread*.82,abs(margin-.371*spread));
    float sideGlow=smoothstep(.04,.77,-r.x)*lit.y;
    return vec3(open,rail*open,sideGlow);
  }
  // Soft return from the nearest part of a backlit fascia. Both panels
  // are recessed, so the light cannot spill behind the carrier.
  float panelBounce(vec3 toPanel,vec3 n,float radius){
    toPanel.x-=clamp(toPanel.x,-radius,radius);
    float falloff=sq(sat(1.-5.86*dot(toPanel,toPanel)));
    falloff*=1.-smoothstep(.0,.034,toPanel.z);
    return falloff*(.132+sat(dot(n,safeNorm(toPanel))));
  }
  vec3 shiftStrip(){
    // One fibre optic set into smoked glass across the crown. The taper
    // grows continuously from the centre. It never flickers at redline.
    float x=abs(st.x-.5)*2.;
    float y=abs(st.y-.5);
    float r=length(vec2(max(0.,x-.944)*5.97,y));
    float face=1.-smoothstep(.26,.497,r);
    float bar=1.-smoothstep(.079,.247,r);
    float on=smoothstep(.555,.74,revs);
    float travel=.108+.856*smoothstep(.57,.917,revs);
    float lit=on*(1.-smoothstep(travel-.041,travel+.025,x));
    vec3 tone=mix(vec3(1.,.633,.247),vec3(1.,.117,.027),smoothstep(.871,.937,revs));
    float ridge=1.-smoothstep(.0,.118,abs(st.y-.806));
    vec3 glass=vec3(.043,.047,.051)+face*vec3(.017,.026,.032)+.105*ridge;
    return glass+tone*((.869*bar+.31*face)*lit+.041*bar);
  }
  void main(){
    int m=surface;
    if(m>=40&&m<=44)m=m<42?4:3;
    if(m==53)m=22;
    vec3 V=-safeNorm(ray);
    vec3 N=safeNorm(worldNormal);
    if(dot(V,N)<0.)N=-N;
    vec3 R=reflect(-V,N);
    float nv=sat(dot(V,N));
    float fr=fifth(1.-nv);
    if(m==20||m==21){
      vec3 screen=m==20?texture2D(instruments,st,-.39).rgb:texture2D(navigation,st,-.26).rgb;
      gl_FragColor=vec4(instrumentGlass(screen,m,V,N,fr),.04);
      return;
    }
    if(m==22){
      float a=texture2D(engraving,st,-.413).r;
      vec2 key=floor(st*8.);
      bool badge=key.y==7.&&key.x<5.;
      float edge=clamp(.61*fwidth(a),.078,.257);
      float threshold=badge?.336:.263;
      float ink=smoothstep(threshold-edge,threshold+edge,a);
      if(ink<.081)discard;
      vec3 letters=surface==53?vec3(.749,.716,.652)*(.59+.41*occ):
                   mix(vec3(.851,.868,.866),vec3(.981,.846,.658),under*.67);
      if(modelID>1.5)letters=vec3(.881,.758,.519);
      if(badge&&surface==22)letters*=key.x==4.?.492:.817;
      if(all(equal(key,vec2(3.))))letters=vec3(1.,.254,.147);
      gl_FragColor=vec4(letters*(.79+.209*occ)*ink,.04);
      return;
    }
    if(m>=54&&m<=56){gl_FragColor=vec4(instrumentGlass(supplementary(m),m,V,N,fr),.04);return;}
    if(m==23){gl_FragColor=vec4(shiftStrip(),.04);return;}
    if(m==24||m==25){gl_FragColor=vec4(rear(m==25,V,N),.04);return;}
    if(m>=70&&m<=73){
      float state=m==70?brakeIndicators.x:m==71?brakeIndicators.y:m==72?brakeIndicators.z:rainRate;
      vec3 lens=m==73?vec3(.373,.84,1.):m==72?vec3(1.,.181,.065):vec3(1.,.621,.165);
      vec2 p=abs(st-.5);
      float rim=smoothstep(.271,.502,length(vec2(max(0.,p.x-.395)*4.2,p.y)));
      float led=smoothstep(.025,.324,state);
      float line=1.-smoothstep(.012,.188,abs(st.y-.755));
      vec3 body=vec3(.032,.036,.038)+lens*(.027+led*.834)*(1.-.42*rim);
      gl_FragColor=vec4(body+.083*fr+(.05+.124*led)*line,.04);
      return;
    }

    bool classic=modelID>1.5;
    bool track=modelID>.5&&!classic;
    vec3 base=vec3(.157,.162,.169);
    float spec=.064,smoothness=.21,metal=0.,grain=1.;
    bool suede=m==2||m==15||m==46||m==50||m==67;
    bool leather=(m>=45&&m<=47)||m==0||m==1||m==14||m==35||m==37||m==59||m==68||m==69||m==75||m==80||suede;
    bool exterior=m==18;
    bool brushed=m==6||m==8||m==31||m==58||m==64||m==76||m==79;
    vec3 thread=classic?vec3(.81,.573,.343):track?vec3(.812,.151,.078):vec3(.834,.643,.415);
    vec3 lacquer=classic?vec3(.514,.226,.103):track?vec3(.758,.091,.045):vec3(.794,.405,.064);
    if(m==0)base=classic?vec3(.429,.241,.131):vec3(.127,.125,.12);
    else if(m==1)base=vec3(.199,.201,.205);
    else if(m==2)base=vec3(.155,.153,.149);
    else if(m==3){base=vec3(.056,.065,.072);spec=.027;}
    else if(m==4)base=vec3(.184,.19,.198);
    else if(m==5){base=vec3(.038,.042,.048);spec=.219;smoothness=.878;grain=.1;}
    else if(m==6||m==31){base=vec3(.622,.631,.635);metal=.763;spec=.671;smoothness=m==6?.567:.817;grain=.28;}
    else if(m==7){base=vec3(.794,.795,.771);metal=.967;spec=.917;smoothness=.935;grain=.14;}
    else if(m==8||m==29){base=vec3(.302,.308,.317);metal=.652;spec=.457;smoothness=.63;grain=.59;}
    else if(m==9){base=vec3(.144,.151,.159);spec=.177;smoothness=.755;grain=.4;}
    else if(m==10){base=lacquer;spec=.127;smoothness=.791;}
    else if(m==11||m==12){base=thread;spec=.065;smoothness=.327;}
    else if(m==13){base=vec3(.449,.242,.124);spec=.182;smoothness=.758;}
    else if(m==14){base=vec3(.533,.345,.197);}
    else if(m==15){base=classic?vec3(.508,.306,.179):vec3(.227,.224,.219);}
    else if(m==16||m==36){base=vec3(.169,.173,.18);spec=.101;smoothness=.499;}
    else if(m==17){base=vec3(.053,.06,.062);spec=.012;}
    else if(m==18){base=paintRGB;spec=.206;smoothness=.949;grain=.173;}
    else if(m==28){base=vec3(.967,.202,.045);spec=.138;smoothness=.632;}
    else if(m==30){base=vec3(.126,.133,.141);spec=.114;smoothness=.456;grain=.571;}
    else if(m==32){base=vec3(.086,.098,.107);}
    else if(m==33){base=vec3(.493,.172,.074);spec=.166;smoothness=.85;}
    else if(m==34){base=vec3(.845,.829,.751);spec=.156;smoothness=.831;grain=.1;}
    else if(m==35){base=classic?vec3(.543,.316,.172):vec3(.153,.155,.159);}
    else if(m==37){base=vec3(.138,.137,.14);}
    else if(m==38){base=vec3(.034,.042,.049);spec=.014;}
    else if(m==39){gl_FragColor=vec4(.58,.972,.643,.04);return;}
    else if(m==45)base=classic?vec3(.319,.171,.098):vec3(.128,.134,.139);
    else if(m==46)base=classic?vec3(.401,.239,.14):vec3(.179,.183,.186);
    else if(m==47){
      // The shield and wrist closure use different pieces of the hide.
      // A negative U marks the overlapping closure, wrapped from the
      // thumb side. The folded end is the only coloured part of the glove.
      if(st.x<0.){
        float tab=smoothstep(.048,.05,-st.x+.323*st.y);
        vec3 fold=classic?vec3(.393,.204,.096):track?vec3(.469,.071,.044):vec3(.329,.197,.107);
        base=mix(classic?vec3(.178,.088,.052):vec3(.083,.088,.093),fold,tab);
      }else{
        base=classic?vec3(.252,.124,.065):track?vec3(.101,.107,.116):vec3(.136,.138,.141);
        base*=.823+.177*smoothstep(.00073,.00412,st.x);
      }
    }
    else if(m==48)base=classic?vec3(.701,.486,.302):thread*(track?.848:.713);
    else if(m==49)base=vec3(.805,.784,.737);
    else if(m==50)base=classic?vec3(.148,.133,.127):vec3(.109,.116,.127);
    else if(m==51)base=classic?vec3(.764,.519,.313):vec3(.437,.439,.446);
    else if(m==52)base=vec3(.077,.085,.091);
    else if(m==57){base=classic?vec3(.775,.543,.346):vec3(.629,.577,.502);spec=.043;}
    else if(m==58){base=vec3(.728,.584,.387);metal=.752;spec=.724;smoothness=.728;grain=.24;}
    else if(m==59){base=classic?vec3(.486,.248,.117):vec3(.553,.322,.167);}
    else if(m==60){base=track?vec3(.527,.076,.031):classic?vec3(.438,.271,.118):vec3(.656,.414,.184);spec=.114;smoothness=.647;}
    else if(m==61||m==62){
      vec3 ink=m==62?vec3(1.,.199,.068):classic?vec3(.954,.86,.682):vec3(.939,.923,.852);
      // The selected R/N/D letter on the tunnel is coupled to the
      // position of the moving selector. The other marks are enamel.
      if(!classic&&localPos.x<-.025&&abs(localPos.y-.4512)<.00065&&abs(localPos.z+.236)<.033){
        float selected=1.-step(.009,abs(localPos.z+.236-.024*sign(controls.w)));
        ink=mix(vec3(.489,.507,.52),track?vec3(1.,.271,.112):vec3(1.,.759,.39),selected);
      }
      gl_FragColor=vec4(ink*(.797+.203*nv),.04);return;
    }
    else if(m==63){base=vec3(.054,.058,.063);spec=.174;smoothness=.847;grain=.142;}
    else if(m==64){base=vec3(.613,.602,.578);metal=.811;spec=.473;smoothness=.567;grain=.368;}
    else if(m==65){base=vec3(.349,.215,.132);spec=.169;smoothness=.689;}
    else if(m==66){base=vec3(.529,.503,.479);metal=.571;spec=.478;smoothness=.528;}
    else if(m==67){base=vec3(.183,.181,.178);}
    else if(m==68)base=classic?vec3(.251,.134,.069):vec3(.112,.111,.116);
    else if(m==69)base=classic?vec3(.163,.088,.054):vec3(.076,.081,.087);
    else if(m==74){base=vec3(.055,.399,.225);spec=.194;smoothness=.837;grain=.082;}
    else if(m==75){base=vec3(.369,.203,.121);grain=.679;}
    else if(m==76){base=vec3(.772,.739,.692);metal=.729;spec=.479;smoothness=.467;grain=.392;}
    else if(m==77){base=vec3(.748,.084,.049);spec=.139;smoothness=.704;grain=.089;}
    else if(m==78){base=vec3(.032,.039,.042);spec=.009;smoothness=.146;grain=.638;}
    else if(m==79){base=vec3(.746,.719,.685);metal=.884;spec=.69;smoothness=.748;grain=.161;}
    else if(m==80){base=vec3(.14,.138,.136);grain=.896;}
    else base=vec3(.21);
    if(leather&&m!=47&&interiorTrim.w>0.01)base=mix(base,interiorTrim.rgb,interiorTrim.w);
    if(surface==40||surface==41){
      base=vec3(.104,.112,.119);spec=.092;smoothness=.493;grain=.13;
    }
    if(surface==42||surface==43){
      base=vec3(.039,.042,.044);spec=.019;smoothness=.211;grain=.31;
    }

    vec3 trimPos=carInverse*ray+cabinEye;
    float below=1.-smoothstep(.42,.745,trimPos.y);
    // Hide, veneer and carbon are developed in metres in the modeller.
    // The full hoop and sweep over the dash retain their grain density
    // through every bend and around the far side of the steering rim.
    vec2 p=leather||m==9||m==13||m==65?st:localPos.xy+localPos.z*vec2(.462,.836);
    // The classic shift knob is turned from solid stock. Growth rings
    // curve through the blank and continue into the darker collar.
    if((m==13||m==65)&&classic&&abs(localPos.z+.236)<.044&&abs(localPos.x)<.034&&localPos.y>.548){
      vec3 cut=localPos-vec3(0.,.603,-.236);
      vec2 rings=vec2(dot(cut.xz,vec2(-.701,.713)),cut.y)+vec2(.042,.069);
      p=vec2(dot(cut.xz,vec2(.713,.701)),length(rings))+vec2(-.171,.491);
    }
    if(exterior)p=localPos.xz+localPos.y*vec2(.287,-.468);
    float footprint=max(length(dFdx(p)),length(dFdy(p)));
    float sharp=1.-smoothstep(.0015,.0041,footprint);
    float scale=m>=45&&m<=47?14.36:suede?11.47:m==80?8.08:m==75?8.89:m==0?11.13:9.33;
    vec4 relief=exterior?texture2D(beads,p*1.693):
                         texture2D(hideMap,p*(leather?scale:6.84),-.22);
    float fleck=(relief.a-.5)*grain*(1.-.647*below);
    if(leather){
      // Construct a cotangent frame from eye-relative positions. Bumps follow
      // the moving grip without losing precision near the end of the road.
      vec3 rx=cross(dFdy(ray),N),ry=cross(N,dFdx(ray));
      vec2 dx=dFdx(p),dy=dFdy(p);
      vec3 tanU=rx*dx.x+ry*dy.x,tanV=rx*dx.y+ry*dy.y;
      float invScale=inversesqrt(max(1.e-19,max(dot(tanU,tanU),dot(tanV,tanV))));
      vec2 crease=(relief.rg-.5)*(suede?.128:.248);
      float height=relief.b-.742;
      if(suede){
        // The apparent shade of brushed microfibre reverses when it
        // is viewed against the nap, over a much larger scale than a pore.
        vec2 nap=texture2D(fields,p*vec2(4.21,3.54)).rg-.5;
        float brush=.62*nap.x+.38*nap.y;
        float tilt=dot(V,tanV)*invScale;
        base*=1.+fleck*.918+.155*height+brush*((m==50||m==15?.33:.72)-.35*tilt);
        smoothness=.169+.09*brush;
        spec=.06*(1.+.47*fleck+.51*brush);
        crease+=.107*nap;
      }else{
        base*=1.+fleck*.36+height*(m==80?.539:.348);
        smoothness=(m==35?.322:m==0?.489:.384)+.129*height;
        spec=(m==35?.068:.078)*(1.+.584*height+.308*fleck);
      }
      if(m==75){
        // Polished leather at nine and three, a subtler burnish over the crown.
        float wear=smoothstep(.621,.944,abs(localPos.x)/max(.01,length(localPos.xy)));
        float patina=texture2D(fields,p*vec2(1.924,4.311)).b-.5;
        smoothness+=.198+wear*.091+.096*patina;
        spec*=1.564+.431*wear+.59*patina;
        crease*=.826-.179*wear;
        base*=.889+wear*.101+.364*patina;
      }else if(m==80){
        smoothness-=.067;
        spec*=.759;
        crease*=1.13;
      }
      // Tumbled solid hides share the fine grain field. Vary their nap
      // with use, avoiding regular punched marks on the glove and bolster.
      if(m==47||m==59){
        smoothness+=m==59?.054:.037;
        crease*=.667;
        spec*=m==59?.83:.916;
      }else if(m==69){
        smoothness=.264;
        spec*=.43;
      }
      N=safeNorm(N+(tanU*crease.x+tanV*crease.y)*invScale);
      R=reflect(-V,N);
      nv=sat(dot(V,N));
      fr=fifth(1.-nv);
    }else if(m==9){
      // A fine 2/2 twill under clear resin. Soften the anisotropic thread
      // contrast before the weave gets small enough to alias in motion.
      vec2 uv=mat2(.806,-.592,.592,.806)*p*396.;
      vec2 frac=fract(uv);
      float crosswise=mod(floor(uv.x)+floor(uv.y),4.);
      float woven=sin((crosswise<2.?frac.x:frac.y)*3.14159);
      float sheen=(crosswise<2.?.706:1.192)*(.72+.28*woven);
      float focus=1.-smoothstep(.00081,.00226,footprint);
      vec2 xx=dFdx(uv),yy=dFdy(uv);
      float skew=2.*abs(xx.x*yy.y-xx.y*yy.x)/max(.000001,dot(xx,xx)+dot(yy,yy));
      focus*=smoothstep(.106,.693,skew)*(1.-.325*below);
      base*=mix(.895,sheen,focus);
      spec*=mix(1.,.704+.336*sheen,focus);
    }else if(m==13||m==65){
      // Fibres follow the figure of the walnut, with buried latewood
      // bands and a long satin reflection from the clear surface above it.
      vec2 figure=textureLod(fields,p*vec2(1.37,1.94),3.7).rg-.5;
      vec2 flow=p+vec2(.036*figure.x,.0136*figure.y+.0114*figure.x);
      vec2 ribbon=texture2D(fields,flow*vec2(1.088,13.3)).ba-.5;
      float phase=flow.y*198.+.754*ribbon.x+1.41*figure.y+1.227*figure.x;
      float band=1.-smoothstep(.032,.197,abs(fract(phase)-.5));
      band=mix(.22,band,1.-smoothstep(.151,.493,fwidth(phase)));
      float pore=texture2D(hideMap,flow*vec2(.748,5.86)).a-.5;
      float timber=1.+dot(figure,vec2(.849,.537))+dot(ribbon,vec2(.554,.399));
      float tone=timber+.321*sharp*pore-(.141+.167*ribbon.y)*band;
      base*=clamp(mix(1.,tone,classic?1.:.74),.394,1.704);
      base.gb*=1.+.107*figure.x-.084*band;
      spec*=.857+.173*ribbon.x+.101*pore;
    }else if(m==16||m==36||m==66){
      vec2 g=st*(m==66?vec2(22.,20.):classic?vec2(29.,16.):vec2(23.,20.));
      // Preserve the mean open area of the grille as the individual holes
      // get too small to resolve. A hex punch distinguishes the track bezel.
      float width=max(length(dFdx(g)),length(dFdy(g)));
      float focus=1.-smoothstep(.243,.682,width);
      g.x+=mod(floor(g.y),2.)*.5;
      vec2 q=abs(fract(g)-.5);
      float d=track&&m==16?max(q.x,dot(q,vec2(.5,.866))):length(q);
      float gap=mix(.309,1.-smoothstep(.194,.422,d),focus);
      float radial=length(st-.5);
      float rings=.834+(m==66?.166:.041)*focus*cos(109.*radial);
      base*=(1.-gap*.873)*rings;
      spec*=1.-gap*.948;
    }else if(m==29){
      vec2 cut=abs(fract(vec2(p.x+p.y,p.x-p.y)*307.)-.5);
      float diamond=smoothstep(.02,.337,min(cut.x,cut.y));
      base*=.774+sharp*.483*diamond;
      spec*=.675+sharp*.569*diamond;
    }else if(brushed){
      // Low-amplitude directional scuffing. A wrapped microtexture is
      // prefiltered by the texture unit, including at a grazing angle.
      float ordinate=p.y+.049*abs(p.x)+p.x*p.x*.187;
      // The centre casting on the classic is turned on a lathe, unlike
      // the lengthwise brushing on the stamped spokes around it.
      if(classic&&abs(localPos.z)<.061&&length(localPos.xy)<.0525)
        ordinate=length(localPos.xy);
      vec2 cut=vec2(p.x*.894,ordinate*7.7);
      float grainLine=texture2D(hideMap,cut*vec2(2.83,1.21),-.19).a-.5;
      float abrasion=.219*fleck+.337*sharp*grainLine;
      base*=1.+abrasion*.827;
      spec*=1.+abrasion*1.379;
    }else base*=1.+fleck*.149;

    float drip=relief.b*max(damp,rainRate);
    if(exterior){
      vec3 A=safeNorm(cross(N,abs(N.y)<.8?vec3(0,1,0):vec3(1,0,0)));
      N=safeNorm(N+(A*(relief.r-.5)+cross(N,A)*(relief.g-.5))*drip*.72);
      R=reflect(-V,N);
      base*=1.-drip*.17;
    }
    vec3 toSun=carInverse*sun;
    vec3 toSky=carInverse*R;
    float thru=exterior?1.:glazingLight(trimPos,toSun);
    float nl=max(dot(N,sun),0.);
    float trans=1.;
    if(!exterior&&thru>.001&&sunlight>.003)trans=sunThroughTrim(trimPos,carInverse*N,nl);
    float lit=sunlight*(exterior?1.:.032+thru*.933*trans);
    float nh=sat(dot(N,safeNorm(sun+V)));
    float shine=pow(nh,10.+128.*smoothness)*.44+pow(nh,32.+840.*smoothness*smoothness)*(.16+.96*smoothness);
    vec3 glint=textureLod(probe,R,5.37-4.987*smoothness).rgb;
    vec3 ambient=ambientLight(N,worldPos);
    float cabinLustre=0.;
    if(!exterior){
      // Only a small part of the overhead world probe is visible from
      // the driver’s seat. Clip it against the actual window openings in
      // car space. Satin metal gets a soft return from the surround while
      // polished edges retain a sharper, much brighter reflection.
      float spread=.024+.226*sq(1.-smoothness)+(leather?.143:brushed?.057:0.);
      vec3 aperture=reflectedOpenings(trimPos,toSky,spread);
      float skyWindow=aperture.x;
      float rise=smoothstep(-.074,.304,toSky.y);
      float day=1.-under*.918;
      vec3 luminous=mix(mist,vec3(.986,.948,.894),.423-.214*rainCloud);
      vec3 lining=classic?vec3(.145,.076,.042):track?vec3(.038,.037,.036):vec3(.061,.049,.037);
      vec3 roofReturn=mix(lining,vec3(.086,.082,.078),smoothstep(.15,.83,toSky.y));
      glint=glint*(.043+skyWindow*(.754+.131*rise));
      float windowReturn=(.115+.221*rise)*skyWindow+.152*aperture.z;
      float rail=(leather?.045:brushed?.29:.563)*aperture.y;
      glint+=day*(roofReturn*(1.-skyWindow)+luminous*(windowReturn+rail));
      if(brushed){
        // The roughened grain spreads the image of the sky across a
        // narrow facet. The lower edge takes a little of the warm trim.
        float lower=1.-smoothstep(-.426,.301,toSky.y);
        vec3 fill=mix(luminous*.139,lining*1.63,lower);
        glint+=day*fill*(.733+.327*abs(toSky.x));
        glint*=mix(vec3(.741,.762,.794),vec3(.938,.901,.857),lower);
      }
      if(m==58)glint*=vec3(1.,.817,.526);
      if(m==65||m==13)glint*=vec3(.953,.872,.789);
      vec3 localN=carInverse*N;
      float left=sat(dot(localN,normalize(vec3(-.808,.521,.26))));
      float fill=sat(dot(localN,normalize(vec3(.163,.86,-.607))));
      float right=sat(dot(localN,normalize(vec3(.848,.418,.14))));
      float depth=smoothstep(.513,.946,trimPos.y);
      float driver=1.-smoothstep(-.44,.453,trimPos.x);
      float nearSide=mix(right,left,driver);
      float farSide=mix(left,right,driver);
      ambient*=.614+.192*nl+.87*nearSide+.487*fill+.337*depth+.328*farSide;
      ambient+=mix(vec3(.11,.082,.068),vec3(.107,.124,.147),nearSide)*(.69+.291*nearSide)*day;
      ambient*=mix(vec3(1.),vec3(1.071,1.,.934),day*(1.-.542*rainCloud));
      // The left door insert and right side of the tunnel return a little of
      // their colour into the lower dash. Both die away under the top pad.
      float bounce=sat(.39-.69*localN.y)*(.24+.87*abs(localN.x))*(1.-.821*under);
      ambient+=bounce*(classic?vec3(.19,.109,.066):track?vec3(.057,.053,.051):vec3(.111,.071,.047));
      if(m==78)ambient*=.49;
      if(leather){
        float volume=.565*nearSide+.454*fill+.294*farSide;
        float sheen=sq(1.-nv)*(.604+.396*volume);
        float reflected=skyWindow*(.244+.756*volume);
        float rollover=sq(max(nearSide,.724*farSide))*sqrt(max(.0,1.-nv));
        float gloss=suede?.089:m==75?.103:m==80?.062:.057;
        if(suede)reflected*=.23;
        // The soft image of the sky at the top of the windscreen catches
        // the raised profile of a rolled hide. Use its angular size to
        // soften the hot spot, leaving only a grazing sheen on suede.
        vec3 localV=carInverse*V;
        vec3 pole=normalize(vec3(-.338,.535,-.775));
        float nhGlass=sat(dot(localN,safeNorm(localV+pole)));
        float specGlass=sq(sq(sq(sq(nhGlass))));
        float polish=m==75?.264:suede?.038:m==0?.113:.089;
        float bloom=mix(specGlass,sq(sq(specGlass)),.585);
        bloom*=.712+.611*sat(1.-nv);
        float wind=smoothstep(-.116,.168,toSky.y)*(1.-smoothstep(.324,.795,toSky.y));
        wind*=smoothstep(.237,.891,-toSky.z)*(.237+.763*skyWindow);
        bloom+=wind*(suede?.56:1.04);
        ambient+=luminous*(.287*bloom+.098*sq(nearSide))*day;
        if(m==45){
          // Supple top leather around the joints catches a narrow return
          // from the side window. The adjacent suede saddle stays matte.
          gloss=.102;
          reflected*=.69+.67*max(left,right);
        }
        cabinLustre=gloss*(1.249*sheen+.738*reflected+1.374*rollover)*(1.-.862*under);
        cabinLustre+=polish*bloom*(.64+.47*depth)*day*(1.-.289*rainCloud);
        ambient*=.846+.281*volume+.127*depth;
      }
    }
    float coat=mix(spec,exterior?.917:max(.18+.614*smoothness,metal),fr);
    vec3 col=base*(ambient+keyLight*nl*lit)*(1.-metal*.526);
    col+=glint*coat+keyLight*lit*spec*shine;
    if(leather)col=(col+mix(mist,vec3(.963,.93,.888),.402)*cabinLustre)*(1.+fleck*.155);
    if(m==11||m==12||m==57)col+=base*.161;
    if(m==48||m==49)col+=base*.083;
    if(m==60&&!classic)col+=base*(.379+.596*under+.199*dusk);
    if(exterior){
      col+=keyLight*(pow(nh,720.)*1.5+drip*pow(nh,146.)*2.9)*lit;
      col*=1.-(.14+.237*relief.a)*smoothstep(.237,.91,bent);
    }
    if(!exterior){
      // The centre tunnel leaves a channel of sky between the seats.
      // Its edges and the deep return under the dash cut that bounce
      // before it reaches the pedal box, especially at the bulkhead.
      float across=abs(trimPos.x);
      float well=smoothstep(.103,.263,across)*(1.-smoothstep(.37,.612,trimPos.y));
      float toe=1.-smoothstep(-.794,-.164,trimPos.z);
      float pad=smoothstep(.61,.837,across)*smoothstep(.341,.621,trimPos.y);
      float lap=.147*below+.129*(1.-smoothstep(.184,.433,trimPos.y));
      col*=1.-lap-.347*toe*well-.081*pad;
      float knees=1.-smoothstep(.024,.621,length(vec2(across-.392,trimPos.z+.485)*vec2(1.61,.91)));
      float underGlow=well*knees*(.071+.298*dusk+.133*under+.066*rainCloud);
      vec3 lightBar=classic?vec3(.634,.294,.13):track?vec3(.614,.112,.049):vec3(.906,.574,.319);
      col+=underGlow*lightBar*(base+.046)*(.591+.277*max(.0,N.y));
      float night=max(under,.407*dusk);
      if(night>.004){
        vec3 n=carInverse*N;
        vec3 cluster=vec3(-.345,classic?.800:.812,-.583);
        vec3 centre=classic?vec3(.084,.752,-.467):track?vec3(.182,.733,-.509):vec3(.126,.749,-.502);
        float dialLight=panelBounce(cluster-trimPos,n,.136);
        float mapLight=panelBounce(centre-trimPos,n,.079);
        vec3 light=classic?vec3(1.,.693,.337)*(dialLight+.574*mapLight):
                    vec3(.823,.892,.932)*dialLight+vec3(.471,.665,.733)*mapLight;
        col+=light*night*.064*(base+.179);
      }
      vec3 heat=crashLight.xyz-worldPos;
      col+=vec3(.921,.322,.076)*(base+.126)*crashLight.w/(2.4+dot(heat,heat));
    }
    if(under>.01){
      // Tunnel lamps are centred four metres into each eight-metre bay.
      float station=odometer+dot(worldPos-playerPos,playerDir);
      float lamp=.5-.5*cos(.7853981634*station);
      float facing=sat(.49+.51*N.y);
      vec3 glow=tunnelHue*under;
      col+=glow*base*(.188+.349*lamp)*(.43+.61*facing)*(exterior?1.18:.683);
      if(R.y>.1&&coat>.079){
        vec3 spot=worldPos-playerPos+R*((6.28+playerPos.y-worldPos.y)/R.y);
        float side=abs(dot(spot,vec3(-playerDir.z,0.,playerDir.x)));
        float d=abs(mod(odometer+dot(spot,playerDir),8.)-4.);
        float intensity=exp(-2.39*abs(side-2.42)-1.44*max(.0,d-1.));
        col+=glow*intensity*coat*smoothstep(.113,.365,R.y)*(exterior?1.48:.384);
      }
    }
    float cavity=m>=45&&m<=53?.299:m==78?.083:.166;
    col*=mix(cavity,1.,occ);
    gl_FragColor=vec4(max(col,vec3(.009)),.04);
  }
`

const pane=weatherPane+/*glsl*/`
  varying vec4 dashReturn;
  void main(){
    vec4 film=glazing(surface==27,-safeNorm(ray));
    if(dashReturn.w>.0001){
      // The glass returns a soft, oblique image of the dashboard. Keep it
      // behind the opaque ceramic border, droplets and fractured laminate.
      vec2 p=abs(dashReturn.xy);
      float slot=smoothstep(.035,.084,p.x)*(1.-smoothstep(.589,.647,p.x));
      slot*=1.-smoothstep(.006,.032,p.y);
      vec3 tint=modelID>1.5?vec3(.454,.272,.146):vec3(.156,.161,.169);
      vec3 pad=tint*dashReturn.z*(1.-.741*slot);
      float a=dashReturn.w*(1.-film.a);
      film.rgb=mix(film.rgb,pad,a/(film.a+a));
      film.a+=a;
    }
    gl_FragColor=film;
  }
`
export const cockpitShaders={
  light:{vertexShader:'#define CABIN_DEPTH\n'+vert,fragmentShader:'void main(){gl_FragColor=vec4(0.);}'},
  trim:{vertexShader:vert,fragmentShader:common+interfaces+cabinSun+cabin},
  glass:{vertexShader:'#define CABIN_PANE\n'+vert,fragmentShader:common+interfaces+pane}
}

export function unpackCockpits(buffer){
  const bytes=new DataView(buffer)
  const rigged=bytes.getUint32(0)===0x434b5033
  if(!rigged&&bytes.getUint32(0)!==0x434b5032)throw Error('Rebuild driver compartments from art/cockpit.py')
  let offset=4
  function readMesh(){
    const n=bytes.getUint32(offset,true),count=bytes.getUint32(offset+4,true)
    offset+=8
    const positions=new Float32Array(3*n)
    const normals=new Int8Array(3*n)
    const uv=new Float32Array(2*n)
    const finish=new Float32Array(3*n)
    for(let i=0;i<n;i++,offset+=16){
      for(let j=0;j<3;j++){
        positions[i*3+j]=bytes.getInt16(offset+2*j,true)/12000
        normals[i*3+j]=bytes.getInt8(offset+6+j)
      }
      const m=bytes.getUint8(offset+9)
      finish[i*3]=m
      finish[i*3+1]=bytes.getUint8(offset+14)/255
      finish[i*3+2]=bytes.getUint8(offset+15)
      uv[i*2]=bytes.getInt16(offset+10,true)/8192
      uv[i*2+1]=bytes.getInt16(offset+12,true)/(m===12||m===57?64:8192)
    }
    const mesh=new T.BufferGeometry()
    mesh.setAttribute('position',new T.BufferAttribute(positions,3))
    mesh.setAttribute('normal',new T.BufferAttribute(normals,3,true))
    mesh.setAttribute('uv',new T.BufferAttribute(uv,2))
    mesh.setAttribute('finish',new T.BufferAttribute(finish,3))
    mesh.setIndex(new T.BufferAttribute(new Uint16Array(buffer,offset,count),1))
    offset+=count*2
    return mesh
  }
  return Array.from({length:3},()=>{
    const [x,y,z,phi]=Array.from({length:4},(_,j)=>bytes.getFloat32(offset+j*4,true))
    offset+=16
    return {x,y,z,phi,cabin:readMesh(),wheel:readMesh(),glass:readMesh(),gloves:rigged?readMesh():null}
  })
}
// Reuse the moving trim's vertices and bone uniforms in the depth pass.
// Labels are rectangular cards with transparent spaces around the ink.
// Exclude those surfaces entirely so depth can never cut through a dial.
export function cabinDepthGeometry(geometry){
  const indices=geometry.index.array,finish=geometry.attributes.finish.array
  const opaque=new indices.constructor(indices.length)
  let count=0
  for(let i=0;i<indices.length;i+=3){
    const material=finish[3*indices[i+2]]
    if(material===22||material===53)continue
    opaque[count++]=indices[i]
    opaque[count++]=indices[i+1]
    opaque[count++]=indices[i+2]
  }
  if(count===indices.length)return geometry
  const z=new T.BufferGeometry()
  for(const [name,attr] of Object.entries(geometry.attributes))z.setAttribute(name,attr)
  z.setIndex(new T.BufferAttribute(opaque.subarray(0,count),1))
  return z
}
export async function loadCockpit(u){
  const map=typeof Image==='undefined'?null:new Image()
  if(map){map.decoding='async';map.src=asset('./surface/relief.webp')}
  const response=await binary('./models/cockpit.bin')
  if(!response.ok)throw Error('Driver compartment data unavailable')
  let buffer=await response.arrayBuffer()
  if(new Uint8Array(buffer)[0]===31){
    const stream=new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'))
    buffer=await new Response(stream).arrayBuffer()
  }
  const models=unpackCockpits(buffer)
  if(map)await map.decode()
  const gauges=makeInstruments(map)
  // The crest and switch legends map square mask tiles to narrow strips.
  // Keep the horizontal strokes when the cap height is just a few pixels.
  gauges.stamps.anisotropy=4
  const weather=createGlassState(u)
  const grip=makeGrip()
  const rearMap=new T.WebGLRenderTarget(336,96,{depthBuffer:true,minFilter:T.LinearFilter})
  rearMap.texture.name='Wing mirrors and rear glass'
  const rearCam=new T.PerspectiveCamera(33,336/96,.13,146)
  for(const layer of [1,3,5,7])rearCam.layers.enable(layer)
  const units={
    ...u,...weather.uniforms,...grip.uniforms,carInverse:{value:new T.Matrix3()},modelID:{value:0},
    cabinEye:{value:new T.Vector3()},brakeIndicators:{value:new T.Vector3()},
    paintRGB:{value:new T.Color()},revs:{value:0},rearView:{value:rearMap.texture},
    interiorTrim:{value:new T.Vector4(0,0,0,0)},
    chronoTime:{value:0},driveLoad:{value:0},lateralG:{value:0},hideMap:{value:null},
    dialAngle:{value:new T.Vector4()},shiftPull:{value:new T.Vector2()},
    controls:{value:new T.Vector4()},clutch:{value:0},
    cabinStep:{value:0},cabinShadow:{value:null},cabinVP:{value:new T.Matrix4()},
    instruments:{value:gauges.dials},navigation:{value:gauges.radio},engraving:{value:gauges.stamps}
  }
  const params={uniforms:units,side:T.DoubleSide}
  const trim=new T.ShaderMaterial({...params,...cockpitShaders.trim})
  const glass=new T.ShaderMaterial({...params,...cockpitShaders.glass,
    transparent:true,depthWrite:false,forceSinglePass:true,
    blending:T.CustomBlending,blendSrc:T.SrcAlphaFactor,blendDst:T.OneMinusSrcAlphaFactor,
    blendSrcAlpha:T.ZeroFactor,blendDstAlpha:T.OneFactor})
  const root=new T.Group()
  root.name='Verona | driver compartment'
  root.visible=false
  const body=new T.Mesh(models[0].cabin,trim)
  const wheel=new T.Mesh(models[0].wheel,trim)
  const windows=new T.Mesh(models[0].glass,glass)
  const column=new T.Group()
  column.add(wheel)
  const hands=new T.Mesh(models[0].gloves??models[0].wheel,trim)
  hands.name='Verona | racing gloves'
  // Let the wheel and dashboard occlude the road before the expensive
  // wet asphalt pass. The windshield stays in the transparent queue.
  hands.renderOrder=-16
  hands.visible=false
  column.add(hands)
  root.add(body,column,windows)
  root.traverse(o=>{o.layers.set(2);o.frustumCulled=false})
  body.renderOrder=-14
  wheel.renderOrder=-15
  const blocking=new T.ShaderMaterial({...params,...cockpitShaders.light,colorWrite:false,
    polygonOffset:true,polygonOffsetFactor:.23,polygonOffsetUnits:8})
  const depth=[body,wheel,hands].map(part=>{
    const mesh=new T.Mesh(part.geometry,blocking)
    mesh.layers.set(9)
    mesh.frustumCulled=false
    mesh.renderOrder=part.renderOrder-4
    mesh.name='Cockpit depth'
    mesh.visible=false
    part.add(mesh)
    return mesh
  })
  windows.renderOrder=12
  const look=new T.Euler(0,0,0,'YXZ')
  const spin=new T.Quaternion(),m=new T.Matrix4(),eye=new T.Vector3(),backward=new T.Euler(-.066,Math.PI,0,'YXZ')
  let active=-1,rearAt=-Infinity,rearD=-Infinity
  function update(s,cam,car,photo=null,glance=0){
    const index=car.data.id
    if(active!==index){
      const shape=models[index]
      body.geometry=shape.cabin
      wheel.geometry=shape.wheel
      if(shape.gloves)hands.geometry=shape.gloves
      windows.geometry=shape.glass
      if(!shape.depth)shape.depth=[body,wheel,hands].map(part=>cabinDepthGeometry(part.geometry))
      for(let j=0;j<depth.length;j++)depth[j].geometry=shape.depth[j]
      column.position.set(shape.x,shape.y,shape.z)
      column.rotation.x=shape.phi
      active=index
      units.modelID.value=index
      rearAt=-Infinity
    }
    units.hideMap.value??=makeHide()
    units.chronoTime.value=(s.timing??s.time??0)%3600
    units.driveLoad.value=clamp(s.driveLoad??s.throttle??0,0,1)
    units.brakeIndicators.value.set(s.abs||0,s.tcs||0,s.brakeLight??s.brake??0)
    units.lateralG.value=clamp((s.ay||0)/9.81,-2,2)
    mechanicalReadings(s,!!api.imperial,units.dialAngle.value)
    paddleTravel(s,units.shiftPull.value)
    const lever=consoleTravel(s,index,units.controls.value)
    const knob=index===2?.599:.558
    const travel=Math.min(1,(knob-.347)*4)
    api.selector.set(lever.z*travel,knob,-.236+lever.w*travel)
    units.clutch.value=clutchTravel(s,index)
    units.paintRGB.value.copy(car.params.paintRGB.value)
    const trims=[[0,0,0,0],[.44,.22,.11,.68],[.08,.095,.115,.72],[.28,.20,.08,.62]]
    const tv=trims[api.interior||0]||trims[0]
    units.interiorTrim.value.set(tv[0],tv[1],tv[2],tv[3])
    units.revs.value=clamp(s.rpm/s.maxRPM,0,1.12)
    gauges.update(s,index,!!api.imperial,u.lampsOn?.value??s.lamps)
    weather.update(s,car.panelDamage,index)
    root.position.copy(car.shell.position).applyQuaternion(car.quaternion).add(car.position)
    root.quaternion.copy(car.quaternion).multiply(car.shell.quaternion)
    wheel.rotation.z=clamp(-(s.steer||0)*[9.52,7.37,10.8][index],-4.43,4.43)
    for(const z of depth)z.visible=!!(api.depthEnabled&&!photo)
    hands.visible=!!(!photo&&api.hands&&models[index].gloves)
    if(hands.visible)grip.pose(index,wheel.rotation.z)
    else grip.release()
    units.carInverse.value.setFromMatrix4(m.makeRotationFromQuaternion(root.quaternion)).transpose()

    if(photo){
      units.cabinEye.value.set(photo.x,photo.y,photo.z)
      seatCamera(cam,root,photo)
      u.eyePos.value.copy(cam.position)
      return
    }

    const bend=heading(s.d+12)-heading(s.d)
    const turn=clamp((s.camYaw??s.yaw??0)-(s.yaw||0),-.22,.22)
    const lateral=clamp(s.ay||0,-14,14)
    const acceleration=clamp(s.ax||0,-14,14)
    const pitch=s.pitch||0,roll=s.roll||0
    const shake=clamp(s.shake||0,-.045,.045)
    eye.set(-.345-lateral*.00054,1.105-(s.heave||0)*.24+shake*.45,.18+acceleration*.00094)
    units.cabinEye.value.copy(eye)
    cam.position.copy(eye).applyQuaternion(root.quaternion).add(root.position)
    // A side glance turns the head within the cabin. The rear-view
    // action retains its unobstructed view along the lane behind.
    look.set(-.065-pitch*.59-.04*Math.abs(glance),-turn*.33-clamp(.19*bend,-.046,.046)-glance*.789,-.58*roll,'YXZ')
    cam.quaternion.copy(root.quaternion).multiply(spin.setFromEuler(look))
    cam.updateMatrixWorld()
    u.eyePos.value.copy(cam.position)
  }
  function reflect(renderer,scene,s,car,force=false){
    const time=u.clock.value
    if(!force&&time>=rearAt&&time-rearAt<.054&&Math.abs(rearD-s.d)<5)return
    const width=renderer.domElement?.width??0
    const px=force||width>=1920?672:width>=1100?504:336
    if(rearMap.width!==px)rearMap.setSize(px,px*2/7)
    rearCam.position.set(0,1.117,2.067).applyQuaternion(car.quaternion).add(car.position)
    rearCam.quaternion.copy(car.quaternion).multiply(spin.setFromEuler(backward))
    rearCam.updateMatrixWorld()
    const pass=u.passId.value
    const oldTarget=renderer.getRenderTarget()
    eye.copy(u.eyePos.value)
    u.eyePos.value.copy(rearCam.position)
    u.passId.value=1
    try{
      renderer.setRenderTarget(rearMap)
      renderer.render(scene,rearCam)
    }finally{
      renderer.setRenderTarget(oldTarget)
      u.eyePos.value.copy(eye)
      u.passId.value=pass
    }
    rearAt=time;rearD=s.d
  }
  const sunMap=new CabinLight(units,cockpitShaders.light,body,column,wheel,hands)
  const moveEye=camera=>units.cabinEye.value.copy(camera.position).sub(root.position).applyMatrix3(units.carInverse.value)
  const api={root,depth,depthEnabled:false,pivot:column.position,selector:new T.Vector3(),moveEye,sunMap,update,reflect,imperial:false,hands:false,interior:0,repair:weather.repair,impact:weather.impact}
  return api
}


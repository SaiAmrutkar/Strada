import * as T from 'three'
import {boscoData} from './bosco.js'
import {handheld,SurfaceImages} from './surface-images.js'
import {prepareCoachView,beginCoachView} from './coach-lod.js'
import {collectLamps} from './lamp-field.js'
import {PhotoLens} from './lens.js'
import {orbitCamera} from './orbit.js'
import {impactView} from './incident.js'
import {BarrierMeshes} from './rail-repair.js'
import {LightRig,makeSky,common,surfaceFiles,fetchMaps,snapShadow} from './light.js'
import {loadCockpit} from './cockpit.js'
import {habitatData,Nature} from './nature.js'
import {loadCrinale} from './crinale.js'
import {loadLampGlass} from './lamp-glass.js'
import {ondaData} from './onda.js'
import {Riva} from './riva.js'
import {readRiva} from './riva-records.js'
import {profiles,renderPixelCap,screenScale,effectPlan,reflectionSchedule} from './fidelity.js'
import {reflectionBand} from './reflection-band.js'
import {signage} from './signage.js'
import {surfaceMaterials} from './surface.js'
import {Landscape} from './landscape.js'
import {corridor} from './road.js'
import {RoadBands} from './road-bands.js'
import {vehicleData,Motor,lineup} from './motor.js'
import {ContactTrails} from './contact-trails.js'
import {Leaves} from './leaves.js'
import {Rainfall} from './weather.js'
import {CrashFX} from './crash-fx.js'
import {loadVillages} from './villages.js'
import {SunCache} from './sun-cache.js'
import {Optics} from './optics.js'
import {outputExtent} from './reconstruct.js'
import {loadTunnels} from './tunnels.js'
import {Rival} from './rival.js'
import {loadForte} from './forte.js'
import {loadPorto} from './porto.js'
import {fleetKey,fetchFleet} from './fleet.js'
import {loadCascata} from './cascata.js'
import {loadObservatory} from './osservatorio.js'
import {loadTiming} from './cronometro.js'
import {loadSprigs} from './sprigs.js'
import {loadIvy} from './ivy.js'
import {falesiaData} from './falesia.js'
import {pietraData} from './pietra.js'
import {argineData} from './argine.js'
import {SoilView} from './soil-view.js'
import {loadSottobosco} from './sottobosco.js'
import {loadWings} from './wings.js'
import {setCoat} from './patina.js'
import {Glance} from './glance.js'
import {loadStella} from './stella.js'
import {loadFunivia} from './funivia.js'
import {loadBridges} from './bridges.js'
import {loadBasin} from './basin.js'
import {CHUNK,roadPoint,heading,curve,grade,bank,clamp,smooth,blend,forests,mix} from './route.js'

const V=T.Vector3, M=T.Matrix4
const defaultViews=[
  {z:5.39,y:2.067,tilt:.147,fov:49.4},
  {z:7.8,y:3.34,tilt:.204,fov:54},
  {z:-.68,y:1.137,tilt:.039,fov:64},
  {z:-2.34,y:.76,tilt:.038,fov:65},
  {z:.18,y:1.105,tilt:.054,fov:64}
]
function target(width,height,depth=false,mips=false,samples=0){
  return new T.WebGLRenderTarget(width,height,{
    generateMipmaps:mips,
    minFilter:mips?T.LinearMipmapLinearFilter:T.LinearFilter,
    depthBuffer:true,
    depthTexture:depth?new T.DepthTexture(width,height,T.UnsignedIntType):null,
    samples
  })
}
function release(g){
  g.removeFromParent()
  g.traverse(o=>{if(o.userData.own)o.geometry.dispose()})
}
export class Renderer {
  constructor(canvas,report){
    this.canvas=canvas
    this.report=report
    this.r=new T.WebGLRenderer({canvas,antialias:false,powerPreference:'high-performance',alpha:false,stencil:false})
    this.r.info.autoReset=false
    this.r.setClearColor(0x89949e)
    this.scene=new T.Scene()
    // Transform dynamic objects once, then reuse the results for every
    // shadow, paint, glass and asphalt pass in the same frame.
    this.scene.matrixWorldAutoUpdate=false
    this.camera=new T.PerspectiveCamera(51,1.77,.222,6600)
    this.camera.layers.enable(1)
    this.camera.layers.enable(2)
    this.camera.layers.enable(3)
    this.camera.layers.enable(4)
    this.camera.layers.enable(5)
    this.camera.layers.enable(6)
    this.camera.layers.enable(7)
    this.camera.layers.enable(9) // Opaque foreground depth, main camera only
    this.stage=new T.Group()
    this.scene.add(this.stage)
    this.chunks=new Map()
    this.bands=new RoadBands(this.stage)
    this.barriers=new BarrierMeshes()
    this.scale=1
    this.adaptive=false
    this.mirrorScale=.712
    this.frame=0
    this.roadFrame=this.paintFrame=-5
    this.probeMark=-Infinity
    this.nextFace=0
    this.lightMark=-Infinity
    this.camIndex=0
    this.look=new Glance()
    this.view=profiles[0]
    this.data={}
    this.garage=new Map()
    this.partners=new Map()
    this.models=new Map()
    this.position=0
    this.lens=new PhotoLens()
  }
  async prepare(index=0,redraw){
    this.handheld=handheld(globalThis.matchMedia?.('(pointer:coarse)').matches,this.canvas.clientWidth,this.canvas.clientHeight)
    const images=this.images=new SurfaceImages(this.handheld,index,this.r.capabilities.maxTextureSize,redraw)
    this.landscape=new Landscape()
    this.landscape.warm(0)
    let count=0
    const notify=()=>this.report?.(++count/(surfaceFiles.length+26))
    const [maps,data,habitat,lite,loam,windTable]=await Promise.all([
      fetchMaps([...surfaceFiles,'botany.webp'],notify,images),
      vehicleData(0).then(v=>{notify();return v}),habitatData(),
      fetchFleet(vehicleData),boscoData().then(t=>{notify();return t}),ondaData().then(t=>{notify();return t})
    ])
    maps.bosco={value:loam}
    maps.onda={value:windTable}
    this.trafficData=lite
    this.rival=new Rival(this.scene,lite)
    this.trafficPool=new Map()
    this.localCars=[]
    this.standby=lite.map(()=>[])
    this.trafficLookup=t=>this.trafficPool.get(t)
    maps.signs={value:signage()}
    this.preloadMaps=Object.keys(maps)
    this.rig=new LightRig(maps)
    this.u=this.rig.u
    this.soil=new SoilView(this.u)
    this.sky=makeSky(this.u)
    this.scene.add(this.sky)
    this.trails=new ContactTrails(this.scene,this.u)
    this.leaves=new Leaves(this.scene,this.u)
    this.precipitation=new Rainfall(this.scene,this.u)
    this.crashes=new CrashFX(this.scene,this.u)
    this.u.crashLight={value:this.crashes.heat}
    const [villages,bridges,basin,cockpit,tunnels,funivia,stella,forte,wings,porto,ivy,sprigs,cascade,observatory,timing,understory,relief,strata,bankBeds,crinale,lampGlass,coast]=await Promise.all([
      loadVillages(this.u,this.r,images),loadBridges(this.u,images),loadBasin(this.u),loadCockpit(this.u),
      loadTunnels(this.u,images),loadFunivia(this.u),loadStella(this.u,images),loadForte(this.u,images),loadWings(this.u),loadPorto(this.u),loadIvy(this.u),loadSprigs(this.u,habitat),loadCascata(this.u),loadObservatory(this.u),loadTiming(this.u),loadSottobosco(this.u),falesiaData(),pietraData(),argineData(),loadCrinale(this.u),loadLampGlass(this.u),readRiva()
    ].map(pending=>Promise.resolve(pending).then(result=>{notify();return result})))
    this.crinale=crinale
    this.lampGlass=lampGlass
    this.scene.add(crinale.root,lampGlass.root)
    this.forte=forte
    this.wings=wings
    this.porto=porto
    this.understory=understory
    this.ivy=ivy
    this.sprigs=sprigs
    this.cascade=cascade
    this.observatory=observatory
    this.timing=timing
    this.scene.add(observatory.root,timing.root)
    basin.root.add(forte.root,wings.root,porto.root)
    this.stella=stella
    this.funivia=funivia
    this.villages=villages
    this.bridges=bridges
    this.tunnels=tunnels
    this.basin=basin
    basin.crossings=bridges.root
    this.cockpit=cockpit
    this.scene.add(villages.root,bridges.root,basin.root,cockpit.root,tunnels.root,funivia.root,stella.root)
    this.materials=surfaceMaterials(this.u)
    this.nature=new Nature(habitat,this.u,this.landscape,relief,strata,bankBeds)
    this.nature.view=this.view
    this.nature.density=this.view.density
    this.u.sight.value=this.view.sight
    this.landscape.configure(this.view)
    this.riva=new Riva(habitat,this.u,coast)
    this.scene.add(this.riva.root,this.nature.root,ivy.root,sprigs.root,cascade.root,understory.root)
    this.shadowCamera=new T.OrthographicCamera(-55,55,33,-33,1,238)
    this.sunCache=new SunCache()
    this.shadowDepth=new T.MeshDepthMaterial({side:T.DoubleSide})
    this.shadowDepth.colorWrite=false
    this.mirrorTex=target(720,405,false,true)
    this.mirrorCamera=new T.PerspectiveCamera()
    this.mirrorCamera.layers.enable(3)
    this.mirrorCamera.layers.enable(4)
    this.mirrorCamera.layers.enable(5)
    this.mirrorCamera.layers.enable(8)
    // The hill silhouettes baked into the sky are sufficient in shallow puddles.
    this.u.mirrorMap.value=this.mirrorTex.texture
    this.cubeTarget=new T.WebGLCubeRenderTarget(256,{generateMipmaps:true,minFilter:T.LinearMipmapLinearFilter})
    this.cubeCam=new T.CubeCamera(.11,1300,this.cubeTarget)
    this.u.probe.value=this.cubeTarget.texture
    this.cubeCam.layers.enable(1)
    this.cubeCam.layers.enable(3)
    this.data[0]=data
    await this.changeCar(0)
    this.setupPost()
    this.resize()
    this.stream(0,true)
    notify()
  }
  model(id){
    if(this.data[id])return Promise.resolve(this.data[id])
    if(!this.models.has(id))this.models.set(id,vehicleData(id).then(model=>this.data[id]=model)
      .finally(()=>this.models.delete(id)))
    return this.models.get(id)
  }
  async changeCar(id,tint=lineup[id].tint){
    if(!this.data[id])await this.model(id)
    prepareCoachView(this.data[id])
    this.crashes?.reset()
    this.cockpit?.repair?.()
    if(this.car){
      this.crashes?.prepareBodies?.([this.data[id]])
      this.car.removeFromParent()
      this.reflector.removeFromParent()
    }
    // Keep at most one pair per model. Disposing the last owner of the
    // full paint program used to make the driver relink the whole glass
    // and wheel shader during the first frame of every garage change.
    // CrashFX still owns and detaches the per-run deformed shell.
    let pair=this.garage.get(id)
    if(!pair){
      const car=new Motor(this.data[id],this.u,common,tint,this.data[0])
      car.traverse(o=>o.layers.set(2))
      car.renderOrder=-40
      // Match the exact shell projection, but run no paint, light or
      // cabin shader behind the outer skin. The bias accommodates independent
      // depth rounding in the colour program. Dented cars bypass this pass.
      const z=new T.Mesh(car.shell.geometry,new T.ShaderMaterial({
        side:T.DoubleSide,colorWrite:false,uniforms:car.params,
        polygonOffset:true,polygonOffsetFactor:.23,polygonOffsetUnits:8,
        vertexShader:car.material.vertexShader,
        fragmentShader:'void main(){gl_FragColor=vec4(0.);}'
      }))
      z.layers.set(9);z.visible=false;z.renderOrder=-35
      z.name='Shell depth'
      car.shell.add(z)
      car.cover=z
      // The puddle pass only needs a lighter silhouette.
      const reflector=new Motor(this.trafficData[id],this.u,common,tint)
      reflector.traverse(o=>o.layers.set(8))
      reflector.renderOrder=-38
      pair={car,reflector}
      this.garage.set(id,pair)
    }
    this.car=pair.car
    this.reflector=pair.reflector
    this.car.setPaint(tint)
    this.reflector.setPaint(tint)
    this.scene.add(this.car,this.reflector)
    this.trails.reset()
    this.force=true
  }
  setFidelity(view,scale,mirrorScale,adaptive=false){
    if(view!==this.view){
      this.view=view
      this.nature.view=view
      this.nature.density=view.density
      this.u.sight.value=view.sight
      this.landscape.configure(view)
      this.index=undefined
      this.force=true
    }
    if(!adaptive&&this.adaptive&&this.sunCache.resolution!==view.shadow)this.force=true
    this.adaptive=adaptive
    const {paint:size,atlas}=effectPlan(view,scale,adaptive)
    this.sunCache.resolution=atlas
    if(this.cubeTarget.width!==size){
      this.cubeTarget.setSize(size,size)
      this.probeMark=-Infinity
    }
    this.scale=scale
    this.mirrorScale=mirrorScale
    this.resize()
  }
  resize(exportPixels=0){
    this.width=Math.max(2,this.canvas.clientWidth);this.height=Math.max(2,this.canvas.clientHeight)
    const ratio=this.width/this.height
    const factor=exportPixels?Math.min(4096/Math.max(this.width,this.height),Math.sqrt(exportPixels/(this.width*this.height))):
      screenScale(this.width,this.height,devicePixelRatio,this.scale,renderPixelCap(this.view,this.handheld))
    const w=Math.max(2,Math.round(this.width*factor)),h=Math.max(2,Math.round(this.height*factor))
    this.camera.aspect=ratio
    this.camera.updateProjectionMatrix()
    const reconstruct=this.reconstruct!==false&&this.adaptive&&this.view!==profiles[1]&&!exportPixels
    const [outW,outH]=outputExtent(w,h,this.width,this.height,devicePixelRatio,reconstruct)
    if(this.canvas.width!==outW||this.canvas.height!==outH)this.r.setSize(outW,outH,false)
    this.mainTarget.setSize(w,h)
    const {detail:density}=effectPlan(this.view,this.scale,this.adaptive,exportPixels)
    this.optics.resize(w,h,density,outW,outH)
    // Resolve subpixel rails and wires while stopped. During a drive the
    // temporal resolve and the dynamic resolution budget share this work.
    const ms=exportPixels?Math.max(.748,this.mirrorScale):this.mirrorScale
    this.mirrorTex.setSize(Math.max(144,Math.round(ms*w)),Math.max(108,Math.round(ms*h)))
    // A resolution change needs a fresh road mirror. It leaves the actual
    // positions of the sun, probe and vehicle unchanged. Preserve those
    // maps rather than rebuilding the entire cube on the first throttle.
    this.mirrorMark=-Infinity
    this.optics.valid=false
  }
  stream(d,jump=false){
    const c=Math.floor(d/CHUNK)
    if(this.index===c&&!jump)return
    this.index=c
    this.landscape.warm(c)
    const {road,rear}=this.view
    for(const [k,g] of this.chunks)if(k<c-rear||k>c+road){
      this.chunks.delete(k);release(g)
    }
    for(let i=c-rear;i<=c+road;i++)if(!this.chunks.has(i)){
      const g=corridor(i*CHUNK,this.materials,this.landscape.get('road',i))
      this.chunks.set(i,g)
      this.stage.add(g)
      g.updateMatrixWorld(true)
      g.traverse(node=>{node.matrixAutoUpdate=false;node.matrixWorldAutoUpdate=false})
    }
    this.bands.sync(this.chunks,c,road)
  }
  visible(d,back,ahead){
    for(const [i,g] of this.chunks){
      const offset=i*CHUNK-d
      g.visible=offset<ahead&&offset+CHUNK> -back
      const {panel,farCount,works,worksCount,bankDepth}=g.userData
      if(bankDepth)bankDepth.visible=g.visible&&offset>=-223&&offset<203
      const far=offset>71*this.view.verge||offset< -153*this.view.verge
      if(g.visible&&panel)panel.drawRange.count=far?farCount:Infinity
      if(g.visible&&works){
        const {contour,worksFull}=g.userData
        const distant=contour&&this.adaptive&&this.longRails!==false&&Math.abs(offset)>230&&
          works.boundingSphere.distanceToPoint(this.camera.position)>Math.max(156,this.mainTarget.height*.225)
        works.drawRange.start=distant?worksFull:0
        works.drawRange.count=distant?contour:far?worksCount:worksFull
      }
    }
  }
  setupPost(){
    this.mainTarget=target(1,1,true)
    this.optics=new Optics(this.mainTarget,this.u)
    this.motion=true
  }
  updateCar(s,shutter=false){
    const {d,l,vel}=s
    const a=heading(d)+(s.yaw||0)
    this.car.position.copy(roadPoint(d,l,-.00117*l*l+.009))
    this.car.rotation.set(Math.atan(grade(d)),-a,Math.atan(bank(d)),'YXZ')
    const brake=s.brakeLight??s.brake??0,light=Math.max(this.u.under.value,s.lamps||0,this.u.dusk.value*.62,this.u.rainCloud.value*.895)
    this.car.pose(s.rearWheel??s.wheel??0,s.steer||0,s.pitch||0,s.roll||0,s.heave||0,brake,light,s.reverseLight,s.frontWheel,s.ride,shutter?s:null)
    setCoat(this.car.params,s)
    this.car.updateAero?.(s)
    this.updateBoostAndPlate(s)
    this.car.updateMatrixWorld()
    const buddy=this.reflector
    buddy.position.copy(this.car.position)
    buddy.quaternion.copy(this.car.quaternion)
    buddy.params.paintRGB.value.copy(this.car.params.paintRGB.value)
    buddy.params.coachFinish.value.copy(this.car.params.coachFinish.value)
    buddy.pose(s.rearWheel??s.wheel??0,s.steer||0,s.pitch||0,s.roll||0,s.heave||0,brake,light,s.reverseLight,s.frontWheel,s.ride,shutter?s:null)
    buddy.updateMatrixWorld()
    const u=this.u
    u.playerPos.value.copy(this.car.position);u.playerDir.value.set(Math.sin(a),0,-Math.cos(a))
    u.brakePower.value=brake;u.lampsOn.value=light
    u.forest.value=blend(d,forests,76)
  }
  updateBoostAndPlate(s){
    const car=this.car
    if(!car)return
    const id=s.carId||0
    const target=car.shell||car
    const u=this.u
    const plateVal=String(s.plateText||'STRADA').toUpperCase().trim().slice(0,8)
    const isCustom=Boolean(plateVal&&plateVal!=='STRADA')
    // Exact measured rear plate UV boxes from public/models/{0,1,2}.car
    const plateBoxes=[
      [.3345, .4435, 2.250], // Corsa 6S
      [.3525, .4591, 2.320], // Falco R
      [.2895, .3985, 2.150], // Strale 82
    ]
    const pb=car.params?.plateBounds
    if(pb){
      const [y0,y1,z0]=plateBoxes[id]||plateBoxes[0]
      if(!isCustom){
        pb.value.set(y0,y1,z0,0)
        this.plateText=plateVal
      }else{
        if(this.plateText!==plateVal||!this.plateTex){
          if(!this.plateCanvas){
            const cv=document.createElement('canvas')
            cv.width=1024;cv.height=224
            this.plateCanvas=cv
            this.plateTex=new T.CanvasTexture(cv)
            this.plateTex.colorSpace=T.SRGBColorSpace
            this.plateTex.minFilter=T.LinearMipmapLinearFilter
            this.plateTex.magFilter=T.LinearFilter
            this.plateTex.anisotropy=Math.min(8,this.r.capabilities.getMaxAnisotropy?.()||1)
          }
          const cv=this.plateCanvas,ctx=cv.getContext('2d')
          // Authentic Italian stamped aluminum plate (rendered directly inside car PBR shader!)
          const bg=ctx.createLinearGradient(0,0,0,224)
          bg.addColorStop(0,'#d4d1c7')
          bg.addColorStop(0.5,'#e7e4db')
          bg.addColorStop(1,'#cbc7bd')
          ctx.fillStyle=bg;ctx.fillRect(0,0,1024,224)
          // EU blue side bands matching real plate geometry
          const band=ctx.createLinearGradient(0,0,0,224)
          band.addColorStop(0,'#0e3b94');band.addColorStop(0.5,'#1144aa');band.addColorStop(1,'#0b317a')
          ctx.fillStyle=band;ctx.fillRect(0,0,108,224);ctx.fillRect(916,0,108,224)
          ctx.fillStyle='#e5b82e'
          for(let i=0;i<12;i++){
            const ang=i*Math.PI/6
            ctx.beginPath();ctx.arc(54+Math.cos(ang)*23,66+Math.sin(ang)*23,3.2,0,Math.PI*2);ctx.fill()
          }
          ctx.fillStyle='#eef2f7';ctx.font='700 42px Bahnschrift, Arial, sans-serif'
          ctx.textAlign='center';ctx.textBaseline='middle'
          ctx.fillText('I',54,160)
          ctx.font='700 28px Bahnschrift, Arial, sans-serif'
          ctx.fillText('IT',970,160)
          // Subtle inner rim shadow (real 3D car bezel wraps outside!)
          ctx.strokeStyle='rgba(10,14,18,0.42)';ctx.lineWidth=6;ctx.strokeRect(3,3,1018,218)
          // Crisp embossed stamped lettering (subtle bevel highlight + matte black ink)
          ctx.font='800 132px Bahnschrift, "Arial Narrow", Arial, sans-serif'
          ctx.fillStyle='rgba(255,255,255,0.45)';ctx.fillText(plateVal,512,121,760)
          ctx.fillStyle='#101317';ctx.fillText(plateVal,512,117,760)
          this.plateTex.needsUpdate=true
          this.plateText=plateVal
        }
        car.params.plateTex.value=this.plateTex
        pb.value.set(y0,y1,z0,1)
      }
    }

    // 2) Properly tapered volumetric Mach-diamond Nitro afterburners (Layer 2 = no black shadows!)
    if(!this.boostRig){
      const rig=new T.Group()
      rig.name='Volumetric Nitro Jets'
      // Realistic tight cylindrical-conical jet emerging from DEEP INSIDE the dark exhaust barrel
      // rBottom = bore radius at z=0 (uv.y=0), tapering cleanly to razor tip rTop at z=+h (uv.y=1)
      const plumeGeo=new T.CylinderGeometry(.008,.048,1.65,18,28,true)
      plumeGeo.translate(0,.825,0)
      plumeGeo.rotateX(Math.PI/2)
      // Tight incandescent inner Mach-shock spear
      const innerGeo=new T.CylinderGeometry(.003,.030,1.02,14,20,true)
      innerGeo.translate(0,.51,0)
      innerGeo.rotateX(Math.PI/2)
      // Subtle mouth glow recessed slightly INSIDE the pipe lip (zero floating gap!)
      const glowGeo=new T.CircleGeometry(.052,18)
      glowGeo.translate(0,0,.028)
      // Road-aligned wet-asphalt reflection bounce quad (parented to car, NOT car.shell!)
      const bounceGeo=new T.PlaneGeometry(2.3,3.0)
      bounceGeo.rotateX(-Math.PI/2)
      bounceGeo.translate(0,.028,3.25)

      const uniforms={
        uTime:{value:0},
        uFade:{value:0},
        uStyle:{value:0}, // 0=Corsa twin-turbo, 1=Falco V10 lance, 2=Strale retro quad pop
        uColA:{value:new T.Color(0xff8c1a)}, // blazing orange nozzle core
        uColMid:{value:new T.Color(0x2f88ff)}, // electric blue plasma mid
        uColB:{value:new T.Color(0xa03bff)}, // deep vibrant purple tail
      }
      const outerMat=new T.ShaderMaterial({
        uniforms,
        transparent:true,
        depthWrite:false,
        blending:T.AdditiveBlending,
        side:T.DoubleSide,
        vertexShader:`
          uniform float uTime, uFade, uStyle;
          varying vec2 vUv;
          void main(){
            vUv = uv;
            float t = uv.y;
            vec3 p = position;
            // Tight bore hug at t=0, subtle supersonic barrel per car character
            float swell = uStyle > 1.5 ? 0.16 : uStyle > 0.5 ? 0.08 : 0.14;
            float expand = 1.0 + swell * sin(min(1.0, t * 2.2) * 3.14159265) * (1.0 - t * 0.55);
            float taper = mix(1.0, 0.24, smoothstep(0.50, 1.0, t));
            p.xy *= expand * taper;
            float swirl = vUv.x * 6.2831853;
            float turb = uStyle > 1.5 ? 0.024 : 0.014;
            p.x += sin(t * 20.0 - uTime * (uStyle > 1.5 ? 58.0 : 46.0) + swirl) * t * turb;
            p.y += cos(t * 17.0 - uTime * 42.0 + swirl) * t * turb * 0.8;
            p.z *= mix(0.28, 1.0 + (uStyle > 1.5 ? 0.14 : 0.06) * sin(uTime * (uStyle > 1.5 ? 82.0 : 64.0)), uFade);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
          }
        `,
        fragmentShader:`
          uniform float uTime, uFade;
          uniform vec3 uColA, uColMid, uColB;
          varying vec2 vUv;
          void main(){
            float t = vUv.y;
            float ang = vUv.x * 6.2831853;
            // Animated swirling gas turbulence + subtle Mach diamond bands
            float flow = 0.72 + 0.28 * sin(t * 18.0 - uTime * 44.0 + sin(ang * 3.0 + t * 8.0) * 1.4);
            float mach = pow(0.5 + 0.5 * cos(t * 28.0 - uTime * 38.0), 4.5) * (1.0 - t);
            float head = smoothstep(0.0, 0.05, t);
            float tail = pow(max(0.0, 1.0 - t), 1.65);
            // Smooth 3-stop flame gradient: ORANGE mouth -> BLUE mid -> PURPLE wispy tail
            vec3 col = t < 0.36
              ? mix(uColA, uColMid, smoothstep(0.04, 0.36, t))
              : mix(uColMid, uColB, smoothstep(0.36, 0.86, t));
            col = mix(col, vec3(1.0, 0.96, 0.88), mach * 0.65 + (1.0 - smoothstep(0.0, 0.11, t)) * 0.72);
            float alpha = head * tail * flow * uFade * (0.48 + 0.42 * mach);
            if(alpha < 0.008) discard;
            gl_FragColor = vec4(col * (1.0 + 0.85 * (1.0 - t)), alpha);
          }
        `,
      })
      const coreMat=new T.ShaderMaterial({
        uniforms,
        transparent:true,
        depthWrite:false,
        blending:T.AdditiveBlending,
        side:T.DoubleSide,
        vertexShader:`
          uniform float uTime, uFade;
          varying vec2 vUv;
          void main(){
            vUv = uv;
            float t = uv.y;
            vec3 p = position;
            p.z *= mix(0.25, 1.0 + 0.07 * sin(uTime * 74.0), uFade);
            p.xy *= 1.0 + 0.15 * sin(t * 24.0 - uTime * 56.0) * (1.0 - t);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
          }
        `,
        fragmentShader:`
          uniform float uTime, uFade;
          uniform vec3 uColA, uColMid;
          varying vec2 vUv;
          void main(){
            float t = vUv.y;
            float diamonds = pow(0.5 + 0.5 * cos(t * 32.0 - uTime * 42.0), 6.0);
            float head = smoothstep(0.0, 0.03, t);
            float tail = pow(max(0.0, 1.0 - t), 1.9);
            vec3 col = mix(vec3(1.0, 0.97, 0.9), mix(uColA, uColMid, smoothstep(0.15, 0.85, t)), smoothstep(0.05, 0.65, t));
            col += vec3(1.0, 0.96, 0.84) * diamonds * 0.6;
            float alpha = head * tail * uFade * (0.62 + 0.35 * diamonds);
            if(alpha < 0.008) discard;
            gl_FragColor = vec4(col * 1.45, alpha);
          }
        `,
      })
      const glowMat=new T.ShaderMaterial({
        uniforms,
        transparent:true,
        depthWrite:false,
        blending:T.AdditiveBlending,
        side:T.DoubleSide,
        vertexShader:`varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
        fragmentShader:`
          uniform float uFade, uTime;
          uniform vec3 uColA, uColMid;
          varying vec2 vUv;
          void main(){
            float r = length(vUv - 0.5) * 2.0;
            float ring = exp(-r * r * 5.2) * (0.9 + 0.1 * sin(uTime * 72.0));
            vec3 col = mix(vec3(1.0, 0.96, 0.85), mix(uColA, uColMid, smoothstep(0.25, 0.9, r)), smoothstep(0.15, 0.72, r));
            float a = ring * uFade * 0.82;
            if(a < 0.006) discard;
            gl_FragColor = vec4(col * 1.5, a);
          }
        `,
      })
      const bounceMat=new T.ShaderMaterial({
        uniforms,
        transparent:true,
        depthWrite:false,
        blending:T.AdditiveBlending,
        vertexShader:`varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader:`
          uniform float uFade, uTime;
          uniform vec3 uColA, uColMid, uColB;
          varying vec2 vUv;
          void main(){
            // PlaneGeometry(-PI/2) puts vUv.y=1 at car rear and vUv.y=0 behind car; flip so t=0 is right at pipes!
            float t = 1.0 - vUv.y;
            vec2 d = vec2((vUv.x - 0.5) * 2.15, (t - 0.24) * 1.9);
            float glow = exp(-dot(d, d) * 3.8) * (0.86 + 0.14 * sin(uTime * 54.0));
            vec3 col = t < 0.42 ? mix(uColA, uColMid, t / 0.42) : mix(uColMid, uColB, (t - 0.42) / 0.58);
            float a = glow * uFade * 0.34;
            if(a < 0.004) discard;
            gl_FragColor = vec4(col, a);
          }
        `,
      })
      // Support up to 4 real exhaust pipes (Strale 82 has quad pipes!)
      const nozzles=[]
      for(let i=0;i<4;i++){
        const g=new T.Group()
        const outer=new T.Mesh(plumeGeo,outerMat)
        const inner=new T.Mesh(innerGeo,coreMat)
        const disc=new T.Mesh(glowGeo,glowMat)
        outer.castShadow=inner.castShadow=disc.castShadow=false
        g.add(outer,inner,disc)
        g.frustumCulled=false
        rig.add(g)
        nozzles.push(g)
      }
      rig.traverse(o=>{o.layers.set(2);o.castShadow=false})
      const bounce=new T.Mesh(bounceGeo,bounceMat)
      bounce.frustumCulled=false
      bounce.layers.set(2)
      bounce.castShadow=false
      bounce.visible=false
      this.boostRig={rig,bounce,nozzles,uniforms,fade:0,lastT:0}
      target.add(rig)
      car.add(bounce)
    }else if(this.boostRig.rig.parent!==target){
      target.add(this.boostRig.rig)
      car.add(this.boostRig.bounce)
      this.boostRig.fade=0
      this.boostRig.lastT=0
    }

    const br=this.boostRig
    // Seated DEEP INSIDE each real exhaust barrel so there is ZERO gap at the chrome lip!
    const pipeSets=[
      // Car 0 (Corsa 6S): twin-turbo wide oval bezels (recessed inward 6.5 cm)
      [[-.544,.207,2.192,1.16,.76,.96],[.544,.207,2.192,1.16,.76,.96]],
      // Car 1 (Falco R): NA V10 high rear cannons — longer razor-sharp supersonic lances!
      [[-.484,.474,2.290,.92,.92,1.18],[.484,.474,2.290,.92,.92,1.18]],
      // Car 2 (Strale 82): QUAD staggered turbo V6 tailpipes — punchy rally pops!
      [[-.577,.195,2.118,.64,.64,.82],[-.459,.195,2.122,.64,.64,.82],[.459,.195,2.122,.64,.64,.82],[.577,.195,2.118,.64,.64,.82]],
    ]
    br.uniforms.uStyle.value=id
    const set=pipeSets[id]||pipeSets[0]
    for(let i=0;i<br.nozzles.length;i++){
      const g=br.nozzles[i],cfg=set[i]
      if(!cfg){g.visible=false;continue}
      g.visible=true
      g.position.set(cfg[0],cfg[1],cfg[2])
      g.scale.set(cfg[3],cfg[4],cfg[5])
    }

    const nowT=s.time||0
    const rawDt=nowT-br.lastT
    const dt=rawDt>=0&&rawDt<1?Math.min(.05,rawDt):.016
    if(rawDt<0)br.fade=0
    br.lastT=nowT
    const pop=s.shift>0&&s.vel>10&&!s.wrecked
    const targetFade=s.boostActive?1:pop?.45:0
    const rate=targetFade>br.fade?18:5.2
    br.fade+=(targetFade-br.fade)*(1-Math.exp(-dt*rate))
    if(br.fade<.005&&targetFade===0)br.fade=0

    const on=br.fade>.005
    br.rig.visible=on
    br.bounce.visible=on
    if(on){
      br.uniforms.uTime.value=nowT
      br.uniforms.uFade.value=br.fade
      const palettes=[
        [0xff8c1a, 0x2f88ff, 0xa03bff], // Purple · Blue · Orange (default!)
        [0xffe047, 0xc26bff, 0x7b2fff], // Purple & Gold
        [0xffffff, 0x38f3ff, 0x1a5cff], // Electric Cyan
        [0xfff08a, 0xff8a1c, 0xe62e1e], // Blazing Amber
        [0xc8ffdf, 0x2ee69a, 0x0088cc], // Emerald Surge
      ]
      const fIdx=s.flameColor||0
      if(fIdx===5){
        const h=(nowT*0.9)%1
        br.uniforms.uColA.value.setHSL(h,1,.68)
        br.uniforms.uColMid.value.setHSL((h+.33)%1,1,.62)
        br.uniforms.uColB.value.setHSL((h+.66)%1,1,.58)
      }else{
        const [a,m,b]=palettes[fIdx]||palettes[0]
        br.uniforms.uColA.value.setHex(a)
        br.uniforms.uColMid.value.setHex(m)
        br.uniforms.uColB.value.setHex(b)
      }
    }
  }
  // A second driver has the same bodywork and deformation mesh as the
  // local car. Both can select the same model: their paint, wheel frames,
  // glass and damage must still be independent. Reuse prepared geometry.
  partner(t){
    const id=t.id
    if(!this.data[id]){
      if(!t.requested){
        t.requested=true
        this.model(id).catch(()=>{}) // retain the small model on a failed transfer
      }
      return null
    }
    if(!this.partners.has(id)){
      const own={...this.u,playerPos:{value:new V()},playerDir:{value:new V(0,0,-1)},odometer:{value:t.d}}
      const car=new Motor(this.data[id],own,common,t.tint,this.data[0])
      car.params.surfaceTag.value=.78
      this.partners.set(id,car)
    }
    return this.partners.get(id)
  }
  updateTraffic(s,orbit,shutter=false){
    const cars=this.trafficPool,lights=this.u.cars.value,axes=this.u.axes.value
    const list=s.nearby??[]
    const back=this.look.enabled||this.incident?278:this.camIndex===4?146:26
    const visible=t=>t.active&&Math.abs(t.d-s.d)<(t.multi?420:278)&&(t.d>s.d-back||orbit)
    for(const [t,car] of cars)if(!visible(t)||!list.includes(t)){
      if(car.data.lite)this.standby[car.data.variant??t.id].push(car)
      car.removeFromParent()
      cars.delete(t)
    }
    let count=0
    for(const t of list){
      if(!visible(t))continue
      let car=cars.get(t)
      // For 32-player sessions (t.multi), use pooled lite Motor instances so
      // multiple remote drivers can share the exact same car model independently.
      const partner=t.remote&&!t.multi?this.partner(t):null
      if(partner&&car?.data.lite&&!car.panelDamage){
        car.removeFromParent()
        this.standby[t.id].push(car)
        car=null
      }
      if(!car){
        const index=fleetKey(t)
        car=partner||this.standby[index].pop()||new Motor(this.trafficData[index],this.u,common,t.tint)
        car.setPaint(t.tint)
        car.traverse(o=>o.layers.set(5))
        this.scene.add(car)
        cars.set(t,car)
      }
      const a=heading(t.d)+(t.sign<0?Math.PI:0)+t.yaw
      roadPoint(t.d,t.l,-.00117*t.l*t.l+.009,car.position)
      car.rotation.set(Math.atan(grade(t.d))*t.sign,-a,Math.atan(bank(t.d))*t.sign,'YXZ')
      if(!car.data.lite){
        car.params.playerPos.value.copy(car.position)
        car.params.playerDir.value.set(Math.sin(a),0,-Math.cos(a))
        car.params.odometer.value=t.d
        setCoat(car.params,s)
        car.updateAero?.({time:t.time,vel:t.speed,brake:t.brake,ride:t.visualRide})
      }
      car.poseTraffic(t,this.u.lampsOn.value,shutter)
      car.updateMatrixWorld()
      if(count<lights.length){
        this.localCars[count]=car
        lights[count].set(car.position.x,car.position.y,car.position.z,car.params.brake.value)
        axes[count].set(Math.sin(a),0,-Math.cos(a))
        count++
      }
    }
    this.localCars.length=count
    while(count<lights.length)lights[count++].set(1e4,0,1e4,0)
  }
  positionCamera(s,orbit){
    const {d,l,vel}=s
    const cam=this.camera,aspect=cam.aspect
    const v=defaultViews[this.camIndex]
    const glance=this.look.enabled&&!orbit
    const cutaway=!orbit&&!glance&&impactView(s)
    this.incident=!!cutaway
    if(cutaway)orbit=cutaway
    const seated=orbit?.seat?orbit:null
    const driving=!!seated||this.camIndex===4&&!orbit&&!this.look.rear
    cam.near=driving?.077:.222
    const g=grade(d)
    const a=heading(d)
    const speed=smooth(2,70,Math.abs(vel))
    const relAspect=clamp(1.57/aspect,1,2.4)
    if(cam.view?.enabled)cam.clearViewOffset()
    if(orbit&&!seated){
      orbitCamera(cam,s,this.car.position,orbit)
    }else if(glance&&!driving){
      this.look.position(cam,s,this.car.position,this.camIndex)
    }else{
      const look=this.camIndex>=2
      const lead=heading(d+12+speed*8)-a
      const rot=a+(s.camYaw??s.yaw??0)*(look?.87:.42)
      const z=v.z+(look?0:(relAspect-1)*1.13+speed*.28)
      const y=v.y+(!look?(relAspect-1)*.52:0)
      const da=rot+(look?.04:.196)*lead
      cam.position.copy(this.car.position)
      cam.position.x-=Math.sin(rot)*z
      cam.position.z+=Math.cos(rot)*z
      cam.position.y+=y-g*z+(s.shake||0)
      cam.fov=v.fov+(relAspect-1)*(look?8:14)+speed*6+(s.boostActive?5.5:0)
      cam.rotation.set(Math.atan(g)-v.tilt+(s.pitch||0)*.32,-da,(s.camRoll||0)+bank(d)*.48,'YXZ')
    }
    cam.updateProjectionMatrix();cam.updateMatrixWorld()
    this.u.eyePos.value.copy(cam.position)
    this.car.visible=!driving&&(!!orbit||glance||this.camIndex<3)
    this.cockpit.root.visible=driving
    if(driving)this.cockpit.update(s,cam,this.car,seated,glance?this.look.angle:0)
  }
  shadow(plan){
    const u=this.u,c=this.shadowCamera
    this.shadowTex=plan.target
    if(plan.first){
      const center=roadPoint(plan.anchor+28,0,3.8)
      const dir=u.sun.value.clone()
      dir.y=mix(.537,.354,u.dusk.value)
      c.position.copy(center).addScaledVector(dir,116)
      c.lookAt(center);c.updateMatrixWorld()
      snapShadow(c,this.shadowTex.width,this.shadowTex.height)
      plan.vp.multiplyMatrices(c.projectionMatrix,c.matrixWorldInverse)
    }
    const old=this.scene.overrideMaterial,now=u.clock.value
    this.scene.overrideMaterial=this.shadowDepth
    this.sky.visible=false
    u.clock.value=plan.phase
    this.r.setRenderTarget(this.shadowTex)
    this.visible(plan.anchor,77,162)
    c.layers.set(0)
    this.r.render(this.scene,c)
    c.layers.set(3)
    this.nature.selectPass(3)
    this.scene.overrideMaterial=this.nature.depth
    this.r.autoClear=false
    this.r.render(this.scene,c)
    this.r.autoClear=true
    u.clock.value=now
    this.scene.overrideMaterial=old
    this.sky.visible=true
    if(plan.complete(u))this.lightMark=plan.anchor
  }
  reflections(d){
    this.u.passId.value=2
    this.visible(d,106,144)
    const cube=this.cubeCam
    cube.position.copy(this.car.position);cube.position.y+=1.224
    this.nature.selectPass(2)
    if(this.force||Math.abs(this.probeMark-d)>10){
      cube.update(this.r,this.scene)
      this.nextFace=0
    }else{
      const k=[2,4,0,5,2,1,4,3][this.nextFace]
      cube.updateMatrixWorld()
      this.r.setRenderTarget(this.cubeTarget,k)
      this.r.render(this.scene,cube.children[k])
      this.nextFace=(this.nextFace+1)%8
    }
    this.probeMark=d
    this.u.passId.value=0
  }
  mirror(d){
    const u=this.u,cam=this.camera,c=this.mirrorCamera
    const dir=new V(Math.sin(heading(d)),0,-Math.cos(heading(d)))
    const lateral=new V(-dir.z,0,dir.x)
    const normal=new V(0,1,0).addScaledVector(dir,-grade(d)).addScaledVector(lateral,-bank(d)).normalize()
    const plane=roadPoint(d)
    const h=cam.position.clone().sub(plane).dot(normal)
    c.position.copy(cam.position).addScaledVector(normal,-2*h)
    c.up.set(0,1,0).applyQuaternion(cam.quaternion).reflect(normal)
    c.lookAt(cam.getWorldDirection(new V()).reflect(normal).add(c.position))
    c.fov=cam.fov+4;c.aspect=cam.aspect;c.near=cam.near;c.far=cam.far
    c.view=cam.view
    c.updateProjectionMatrix();c.updateMatrixWorld()
    u.mirrorVP.value.multiplyMatrices(c.projectionMatrix,c.matrixWorldInverse)
    u.passId.value=1
    this.visible(d,this.look.enabled||this.incident?267:this.cockpit.root.visible?155:79,267)
    this.nature.selectPass(1)
    const target=this.mirrorTex
    const rows=this.adaptive&&this.reflectionCrop!==false&&!this.look.enabled&&!this.incident?
      reflectionBand(this.chunks,u.mirrorVP.value,target.height):target.height
    target.scissor.set(0,0,target.width,rows)
    target.scissorTest=rows!==target.height
    this.r.setRenderTarget(target)
    this.r.render(this.scene,c)
    u.passId.value=0
  }
  // Reuse the same simulation instant, shadow map, mirrors and world
  // transforms for subsequent samples at rest or in Photo.
  refine(s,sample){
    this.r.info.reset()
    this.lens.sample(this.camera,sample)
    if(this.cockpit.root.visible&&this.lens.radius)this.cockpit.moveEye(this.camera)
    this.u.eyePos.value.copy(this.camera.position)
    this.optics.expose(this.camera,this.car,s.time,false,true,false,sample,this.lens)
    this.r.setRenderTarget(this.mainTarget)
    this.r.render(this.scene,this.camera)
    this.optics.finish(this.r)
  }
  draw(s,time,orbit,still=false){
    this.r.info.reset()
    const d=s.d
    this.stream(d)
    this.barriers.apply(s.rails,this.chunks,this.index)
    this.rig.update(d,time)
    this.u.timedRun.value=Number(!!(s.racing||s.competing))
    this.forte.update(d,time)
    this.cascade.update(d,this.nature.density)
    this.observatory.update(d,time)
    this.timing.update(s)
    this.porto.update(d,time)
    this.wings.update(d,time)
    this.villages.update(d)
    this.funivia.update(d,time)
    this.stella.update(d,time)
    const shutter=this.motion&&!still&&!orbit
    this.updateCar(s,shutter)
    this.cockpit.depthEnabled=this.cabinDepth!==false&&this.adaptive&&!still&&!orbit
    this.positionCamera(s,orbit)
    this.lens.set(this.camera,this.car,orbit,this.cockpit)
    this.updateTraffic(s,orbit,shutter)
    this.rival.update(s,orbit,this.look.rear)
    this.precipitation.update(s,this.camera,this.mainTarget.height)
    this.leaves.update(s,this.camera.position)
    this.trails.update(s,this.car,this.trafficPool)
    this.crashes.update(s,this.car,this.trafficLookup)
    this.lampGlass.update(this.car,s,!this.cockpit.root.visible&&!this.crashes.player?.damaged)
    collectLamps(this.u.lampOutput.value,this.car,this.localCars,this.reflector)
    this.scene.updateMatrixWorld()
    const around=!!orbit||this.look.enabled||this.incident
    this.crinale.update(d,this.view,around)
    this.bridges.update(d,this.view,around)
    this.tunnels.update(d,this.view,around)
    this.nature.populate(d,this.force,around,this.cockpit.root.visible,this.camera)
    this.soil.update(this.landscape,d)
    this.ivy.update(this.nature,d,around)
    this.sprigs.update(this.nature,around,this.force)
    this.understory.update(this.nature,around,this.force,this.camera)
    this.riva.update(this.nature,around,this.force,this.camera)
    const request=this.sunCache.begin(d,this.lightMark,this.scale,this.u.clock.value,this.force,still||!!orbit)
    this.sunCache.advance(this.u,d,this.u.clock.value,!!request)
    if(request)this.shadow(request)
    this.basin.update(this.r,this.camera,this.force||this.prevView!==this.camIndex,!!orbit,this.view)
    // Puddles keep their world-space projection between refreshes.
    // Always refresh on cuts and every time the viewpoint changes abruptly.
    const reframe=this.force||this.prevView!==this.camIndex||!!orbit!==this.hadOrbit||
      this.look.cut||this.incident!==this.wasIncident||this.camIndex>=2&&this.look.enabled!==this.wasLooking
    const skip=this.scale<.932&&!reframe&&!orbit&&time>0
    const moving=this.adaptive&&skip&&this.scale<.842&&this.interleave!==false
    const schedule=reflectionSchedule(this.frame,skip,moving,!!request,
      Math.abs(this.mirrorMark-d),Math.abs(s.yaw-this.mirrorYaw),Math.abs(this.probeMark-d),
      this.frame-this.roadFrame,this.frame-this.paintFrame)
    if(this.force||schedule&2){
      this.reflections(d)
      this.paintFrame=this.frame
    }
    if(reframe||(schedule&1)&&this.u.damp.value>.001){
      this.roadFrame=this.frame
      this.mirror(d)
      this.mirrorMark=d
      this.mirrorYaw=s.yaw
    }
    this.hadOrbit=!!orbit
    this.wasLooking=this.look.enabled
    this.wasIncident=this.incident
    if(this.cockpit.root.visible){
      this.visible(d,165,102)
      this.nature.selectPass(1)
      this.cockpit.reflect(this.r,this.scene,s,this.car,reframe)
      // Auto's zero is a request for the adaptive atlas, not unlit trim.
      const sunWidth=this.view.shadow||this.shadowTex?.width||0
      this.cockpit.sunMap.update(this.r,moving?Math.min(2048,sunWidth):sunWidth,!!orbit,reframe,moving)
    }
    this.nature.selectPass(0)
    this.optics.expose(this.camera,this.car,time,reframe,still||!!orbit||time===0,this.motion,0,this.lens)
    this.prevView=this.camIndex
    this.force=false
    this.visible(d,around?this.view.back:74,this.view.ahead)
    this.r.setRenderTarget(this.mainTarget)
    const restore=beginCoachView(this.car,this.camera,!around&&this.camIndex<2&&!still,this.crashes.player)
    const cover=this.car.cover
    if(cover){
      cover.geometry=this.car.shell.geometry
      cover.visible=!!(this.bodyDepth!==false&&restore)
    }
    const combined=this.mergeStrips!==false&&this.adaptive&&!around&&!still
    if(combined)this.bands.begin(this.camera)
    try{
      this.r.render(this.scene,this.camera)
    }finally{
      if(combined)this.bands.end()
      restore?.()
      if(cover)cover.visible=false
    }
    this.optics.finish(this.r)
    this.frame++
  }
}

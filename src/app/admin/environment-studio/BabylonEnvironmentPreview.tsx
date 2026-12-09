"use client";

import {useEffect,useRef,useState} from "react";
import type {Draft} from "./EnvironmentStudioClient";

let babylonLoader:Promise<any>|null=null;
function loadBabylon(){
 if(typeof window!=="undefined"&&(window as any).BABYLON?.SceneLoader?.ImportMeshAsync)return Promise.resolve((window as any).BABYLON);
 if(!babylonLoader){
  babylonLoader=(async()=>{
   const load=(src:string)=>new Promise<void>((resolve,reject)=>{
    const existing=document.querySelector<HTMLScriptElement>(`script[src="${src}"]`);
    if(existing){if((window as any).BABYLON?.Engine){resolve();return;}existing.addEventListener("load",()=>resolve(),{once:true});existing.addEventListener("error",()=>reject(new Error("Babylon.js failed to load")),{once:true});return;}
    const script=document.createElement("script");script.src=src;script.async=true;script.onload=()=>resolve();script.onerror=()=>reject(new Error("Unable to load Babylon.js from CDN"));document.head.appendChild(script);
   });
   await load("https://cdn.babylonjs.com/babylon.js");
   await load("https://cdn.babylonjs.com/loaders/babylonjs.loaders.min.js");
   const B=(window as any).BABYLON;
   if(!B?.Engine||!B?.SceneLoader)throw new Error("Babylon.js GLTF loader is unavailable");
   return B;
  })().catch(error=>{babylonLoader=null;throw error;});
 }
 return babylonLoader;
}

export function BabylonEnvironmentPreview({draft}:{draft:Draft}){
 const canvasRef=useRef<HTMLCanvasElement>(null);
 const [status,setStatus]=useState("Starting 3D viewport…");
 const [failed,setFailed]=useState(false);
 useEffect(()=>{
  let cancelled=false;
  let engine:any=null;
  let scene:any=null;
  const run=async()=>{
   try{
    const B=await loadBabylon();
    if(cancelled||!canvasRef.current)return;
    engine=new B.Engine(canvasRef.current,true,{antialias:true,stencil:true,adaptToDeviceRatio:true});
    scene=new B.Scene(engine);
    const top=B.Color3.FromHexString(draft.sky.topColor);
    const horizon=B.Color3.FromHexString(draft.sky.horizonColor);
    const groundColor=B.Color3.FromHexString(draft.sky.groundColor);
    scene.clearColor=new B.Color4(top.r,top.g,top.b,1);
    const camera=new B.ArcRotateCamera("environment-preview-camera",-Math.PI/2.25,1.08,23,new B.Vector3(0,0.4,0),scene);
    camera.attachControl(canvasRef.current,true);camera.lowerRadiusLimit=7;camera.upperRadiusLimit=48;camera.wheelPrecision=35;
    const hemi=new B.HemisphericLight("preview-ambient",new B.Vector3(0,1,0),scene);
    hemi.intensity=draft.lighting.ambient;hemi.groundColor=groundColor;
    const sun=new B.DirectionalLight("preview-sun",new B.Vector3(-0.5,-1,0.4),scene);
    sun.position=new B.Vector3(5,12,-5);sun.intensity=draft.sky.sunIntensity*1.45;
    scene.imageProcessingConfiguration.exposure=draft.lighting.exposure;
    scene.imageProcessingConfiguration.contrast=1.08;
    const sky=B.MeshBuilder.CreateSphere("preview-sky",{diameter:180,segments:32},scene);
    sky.infiniteDistance=true;sky.isPickable=false;
    const skyTexture=new B.DynamicTexture("preview-sky-gradient",{width:1024,height:512},scene,false);
    const ctx=skyTexture.getContext();
    const gradient=ctx.createLinearGradient(0,0,0,512);
    gradient.addColorStop(0,draft.sky.topColor);gradient.addColorStop(1,draft.sky.horizonColor);
    ctx.fillStyle=gradient;ctx.fillRect(0,0,1024,512);
    const cloudCount=Math.round(draft.sky.cloudiness*54);
    for(let i=0;i<cloudCount;i++){
     const x=(i*173+61)%1024,y=230+(i*47)%150,w=70+(i%5)*22,h=12+(i%4)*8;
     ctx.fillStyle="rgba(255,255,255,0.22)";ctx.beginPath();ctx.ellipse(x,y,w,h,0,0,Math.PI*2);ctx.ellipse(x+w*.5,y-h*.4,w*.6,h*.7,0,0,Math.PI*2);ctx.fill();
    }
    if(draft.sky.stars){for(let i=0;i<260;i++){const x=(i*137+29)%1024,y=(i*83+17)%280;ctx.fillStyle="rgba(255,255,255,.9)";ctx.beginPath();ctx.arc(x,y,i%9===0?1.8:.8,0,Math.PI*2);ctx.fill();}}
    skyTexture.update();
    const skyMaterial=new B.StandardMaterial("preview-sky-material",scene);
    skyMaterial.backFaceCulling=false;skyMaterial.disableLighting=true;skyMaterial.emissiveTexture=skyTexture;sky.material=skyMaterial;
    const ground=B.MeshBuilder.CreateGround("preview-ground",{width:52,height:52},scene);
    const groundMaterial=new B.PBRMaterial("preview-ground-material",scene);
    groundMaterial.albedoColor=groundColor;groundMaterial.roughness=.9;ground.material=groundMaterial;
    for(let q=-6;q<=6;q++)for(let r=-5;r<=5;r++){
     if(Math.abs(q+r)>7)continue;
     const x=1.82*(q+r/2),z=1.575*r;
     const tile=B.MeshBuilder.CreateCylinder("preview-hex",{diameter:1.98,height:.045,tessellation:6},scene);
     tile.position.set(x,.04,z);tile.rotation.y=Math.PI/6;tile.isPickable=false;
     const material=new B.StandardMaterial("preview-hex-material",scene);
     material.diffuseColor=groundColor.scale(.72);material.emissiveColor=groundColor.scale(.12);material.alpha=.96;tile.material=material;
    }
    if(draft.weather.type==="fog"){scene.fogMode=B.Scene.FOGMODE_EXP;scene.fogDensity=.002+draft.weather.intensity*.012;scene.fogColor=horizon;}
    if(draft.weather.type==="rain"||draft.weather.type==="storm"||draft.weather.type==="snow"){
     const texture=new B.DynamicTexture("preview-weather-texture",{width:16,height:64},scene,false);texture.hasAlpha=true;
     const pctx=texture.getContext();pctx.fillStyle=draft.weather.type==="snow"?"rgba(255,255,255,1)":"rgba(220,235,255,.9)";pctx.beginPath();pctx.arc(8,32,draft.weather.type==="snow"?5:1.5,0,Math.PI*2);pctx.fill();texture.update();
     const particles=new B.ParticleSystem("preview-weather",1800,scene);particles.particleTexture=texture;particles.emitter=B.Vector3.Zero();
     particles.minEmitBox=new B.Vector3(-22,4,-22);particles.maxEmitBox=new B.Vector3(22,14,22);
     particles.color1=new B.Color4(.82,.9,1,.9);particles.color2=new B.Color4(1,1,1,.8);particles.colorDead=new B.Color4(1,1,1,0);
     particles.minSize=draft.weather.type==="snow" ? .08 : .12;particles.maxSize=draft.weather.type==="snow" ? .2 : .22;
     particles.minLifeTime=1;particles.maxLifeTime=3;particles.emitRate=Math.round(150+draft.weather.intensity*1500);
     particles.direction1=new B.Vector3(-draft.weather.wind*.8,-1,0);particles.direction2=new B.Vector3(-draft.weather.wind*.4,-.4,.3);
     particles.gravity=draft.weather.type==="snow"?new B.Vector3(0,-.12,0):new B.Vector3(0,-1,0);particles.start();
    }
    const importedRoots:any[]=[];
    for(const asset of draft.assets.filter(a=>(a.kind==="floor"||a.kind==="prop")&&/\.(glb|gltf)(?:$|[?#])/i.test(a.url))){
     try{
      const url=new URL(asset.url,window.location.origin);const filename=decodeURIComponent(url.pathname.split("/").pop()||"");
      if(!filename)continue;
      const rootUrl=url.href.slice(0,url.href.lastIndexOf("/")+1);
      const imported=await B.SceneLoader.ImportMeshAsync("",rootUrl,filename,scene);
      if(cancelled){imported.meshes.forEach((mesh:any)=>mesh.dispose());return;}
      const root=imported.meshes.find((mesh:any)=>!mesh.parent)||imported.meshes[0];if(!root)continue;
      if(asset.kind==="floor")ground.isVisible=false;
      root.position.set(asset.position?.[0]||0,(asset.position?.[1]||0)-(asset.kind==="floor"?.12:0),asset.position?.[2]||0);
      root.rotation.set(asset.rotation?.[0]||0,asset.rotation?.[1]||0,asset.rotation?.[2]||0);root.scaling.setAll(asset.scale||1);
      imported.meshes.forEach((mesh:any)=>{mesh.isPickable=false;mesh.checkCollisions=false;});
      importedRoots.push(root);
     }catch(error){console.warn("Environment preview asset failed",asset.name,error);}
    }
    if(cancelled)return;
    setStatus(`LIVE BABYLON.JS · ${draft.assets.filter(a=>a.kind==="floor"||a.kind==="prop").length} registered models · drag to orbit / scroll to zoom`);
    engine.runRenderLoop(()=>{if(scene&&!scene.isDisposed){sky.rotation.y+=.00008;scene.render();}});
    const resize=()=>engine?.resize();window.addEventListener("resize",resize);
    cleanup=()=>window.removeEventListener("resize",resize);
   }catch(error){if(!cancelled){setFailed(true);setStatus(error instanceof Error?error.message:"3D preview failed");}}
  };
  let cleanup=()=>{};
  void run();
  return()=>{cancelled=true;cleanup();if(scene&&!scene.isDisposed)scene.dispose();if(engine)engine.dispose();};
 },[draft]);
 return <div className="overflow-hidden rounded-xl border bg-black"><div className="flex items-center justify-between gap-2 border-b border-white/10 px-3 py-2 text-xs text-white"><strong>LIVE 3D BATTLEFIELD</strong><span>{failed?"VIEWPORT UNAVAILABLE":"BABYLON.JS"}</span></div><canvas ref={canvasRef} className="block aspect-video w-full touch-pan-y" style={{minHeight:260}}/><div className="px-3 py-2 text-xs text-white/70" role="status">{status}</div></div>;
}

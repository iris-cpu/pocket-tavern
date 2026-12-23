import React, { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { exchange, parsePair, type Pair } from '@pocket-tavern/core';
import type { AppState } from '../db';
import { changes, applyDelta } from '../reconcile';

const STORE='pt-lan-v1';
export const nativeAndroid = (window as Window & {Capacitor?:{getPlatform?:()=>string}}).Capacitor?.getPlatform?.()==='android';

function loadPair() {
  if (!nativeAndroid) return null;
  try { return parsePair(localStorage.getItem(STORE)??''); } catch { return null; }
}

export function useAutoSync(state:AppState,setState:React.Dispatch<React.SetStateAction<AppState>>,
                            hydrated:boolean,paused:boolean) {
  const [pair,setPair]=useState<Pair|null>(loadPair);
  const [status,setStatus]=useState('等待同步');
  const [version,bump]=useState(0);
  const [busy,setBusy]=useState(false);
  const latest=useRef(state);
  const blocked=useRef(paused);
  latest.current=state;
  blocked.current=paused;
  const now=()=>bump(v=>v+1);
  const connect=(code:string)=>{
    const next=parsePair(code);
    localStorage.setItem(STORE,'PT1:'+next.host+':'+next.key);
    // Reconnecting (including a Wi-Fi address change) must retain offline edits.
    setPair(next);
    setStatus('正在验证配对…');
  };
  const disconnect=()=>{localStorage.removeItem(STORE);setPair(null);setBusy(false);};
  useEffect(()=>{
    if (!pair || !hydrated) return;
    let active=true,inFlight=false;
    let timer=0;
    let controller:AbortController|undefined;
    const sync=async()=>{
      if (!active || inFlight || document.hidden || blocked.current) return;
      const start=latest.current;
      inFlight=true;
      setBusy(true);
      controller=new AbortController();
      const timeout=window.setTimeout(()=>controller?.abort(),30000);
      try {
        const send=await changes(start);
        if (!active || start!==latest.current || blocked.current) return;
        const reply=await exchange(pair,send,controller.signal);
        if (!active) return;
        const next=await applyDelta(start,reply);
        if (!active || start!==latest.current || blocked.current) return;
        const changed=!start.lan || reply.chats.length+reply.worldBooks.length+reply.presets.length+reply.characters.length>0 ||
          !!reply.geminiKey || !!send.profile || reply.warnings.length>0 || Object.keys(reply.aliases).length>0 ||
          JSON.stringify(start.lan.profile)!==JSON.stringify(reply.profile);
        if (changed) setState(prev=>prev===start?next:prev);
        setStatus('上次同步 '+new Date().toLocaleTimeString());
        if (!start.lan) timer=window.setTimeout(sync,800);
      } catch (e) {
        if (active) setStatus(e instanceof Error && /[\u4e00-\u9fa5]/.test(e.message)
          ?e.message:'连接中断，保留本机修改，稍后重试');
      } finally {
        clearTimeout(timeout);
        inFlight=false;
        if (active) setBusy(false);
      }
    };
    timer=window.setTimeout(sync,250);
    const interval=window.setInterval(sync,12000);
    window.addEventListener('online',sync);
    document.addEventListener('visibilitychange',sync);
    return ()=>{
      active=false;controller?.abort();clearInterval(interval);clearTimeout(timer);
      window.removeEventListener('online',sync);document.removeEventListener('visibilitychange',sync);
    };
  },[pair,hydrated,version,setState]);
  return {pair,status,busy,now,connect,disconnect};
}

function Scanner({onRead,onError}:{onRead:(s:string)=>void;onError:()=>void}) {
  const ref=useRef<HTMLVideoElement>(null);
  useEffect(()=>{
    let stopped=false,stream:MediaStream|undefined,timer=0;
    const canvas=document.createElement('canvas');
    const ctx=canvas.getContext('2d',{willReadFrequently:true})!;
    const scan=()=>{
      const v=ref.current;
      if (!v || stopped) return;
      if (v.readyState>=2 && v.videoWidth) {
        const ratio=Math.min(1,850/Math.max(v.videoWidth,v.videoHeight));
        canvas.width=Math.round(v.videoWidth*ratio);
        canvas.height=Math.round(v.videoHeight*ratio);
        ctx.drawImage(v,0,0,canvas.width,canvas.height);
        const code=jsQR(ctx.getImageData(0,0,canvas.width,canvas.height).data,canvas.width,canvas.height);
        if (code) { onRead(code.data);return; }
      }
      timer=window.setTimeout(scan,240);
    };
    (async()=>{
      stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'},audio:false});
      if (stopped || !ref.current) { stream.getTracks().forEach(t=>t.stop());return; }
      ref.current.srcObject=stream;
      await ref.current.play();
      scan();
    })().catch(()=>{if(!stopped)onError();});
    return ()=>{stopped=true;clearTimeout(timer);stream?.getTracks().forEach(t=>t.stop());};
  },[]);
  return <video ref={ref} muted playsInline style={{width:'100%',maxHeight:'36vh',borderRadius:12}}/>;
}

export function AutoSync({sync,warnings,clear}:{sync:ReturnType<typeof useAutoSync>;warnings?:string[];clear:()=>void}) {
  const [scanning,scan]=useState(false);
  const [code,setCode]=useState('');
  const [error,setError]=useState('');
  const read=(value:string)=>{
    scan(false);
    try {sync.connect(value);setCode('');setError('');}
    catch {setError('配对码无效，请扫描电脑「双向同步」中的二维码');}
  };
  if (!nativeAndroid) return <div className="card"><strong>电脑双向同步</strong>
    <div className="muted">同一 Wi-Fi 自动同步请使用 Android 同步版，网页版可使用下方的加密备份。</div>
    <a className="btn" href="https://github.com/iris-cpu/pocket-tavern/releases/latest">下载 Android 同步版</a></div>;
  return <section className="card">
    <div className="row"><strong>电脑双向同步</strong>
      <span className="badge">{sync.pair?sync.pair.host:'未配对'}</span></div>
    {sync.pair?<><div role="status">{sync.busy?'正在同步…':sync.status}</div>
      <div className="muted">前台每 12 秒同步，离线保留改动。移除角色或整段聊天不会跨设备删除。对话内编辑、删消息会同步。</div>
      {!!warnings?.length && <div className="banner warn">{[...new Set(warnings)].join('。')}
        <button className="btn sm" onClick={clear}>知道了</button></div>}
      <div className="row"><button className="btn primary" disabled={sync.busy} onClick={sync.now}>立即同步</button>
        <button className="btn" onClick={sync.disconnect}>断开配对</button></div></>:<>
      <div className="muted">同一 Wi-Fi 打开电脑「PocketTavern 手机同步」，选择「双向自动同步」。仅扫描自己的电脑，配对后会交换私聊、卡片、预设、世界书和人设。首次以电脑人设和模型为准。</div>
      {scanning && <Scanner onRead={read} onError={()=>{scan(false);setError('无法打开相机，可在下方手动输入配对码');}}/>}
      <button className="btn primary" onClick={()=>{setError('');scan(!scanning);}}>{scanning?'取消扫描':'扫码配对并开启同步'}</button>
      <details><summary className="label">手动配对</summary>
        <input className="input mono" type="password" autoComplete="off" placeholder="PT1:电脑地址:配对码" value={code} onChange={e=>setCode(e.target.value)}/>
        <button className="btn" onClick={()=>read(code)}>连接电脑</button></details>
      {error && <div className="banner err">{error}</div>}</>}
  </section>;
}

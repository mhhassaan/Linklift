import {extractMedia} from './metadata.js';
import {platformFor,MEDIA_CHANNEL,normalizeItem} from './model.js';
import {instagramCode} from './dom.js';
import {installPageTransfer} from './page-transfer.js';

// Instagram's Reels viewer mounts several reels without post links, and in its
// narrow layout the URL already names the next reel. Only the page world can see
// each reel's own code in React's data, so publish it as a DOM attribute that
// the isolated content script can read. Missing data falls back to the URL.
export const REEL_CODE_ATTRIBUTE='data-linklift-code';
export function reactPostCode(element){
  let budget=600;
  for(let node=element,depth=0;node&&depth<25&&budget>0;node=node.parentElement,depth++){
    const key=Object.keys(node).find(name=>name.startsWith('__reactFiber$'));if(!key)continue;
    for(let fiber=node[key],steps=0;fiber&&steps<40&&budget>0;fiber=fiber.return,steps++,budget--){
      const props=fiber.memoizedProps;if(!props||typeof props!=='object')continue;
      for(const value of Object.values(props)){
        if(!value||typeof value!=='object'||Array.isArray(value))continue;
        const code=value.code||value.media?.code||value.shortcode;
        if(typeof code==='string'&&/^[-\w]{5,40}$/.test(code))return code;
      }
    }
  }
  return null;
}
export function annotateReels(document){
  for(const video of document.querySelectorAll('video')){
    let code=null;try{code=reactPostCode(video);}catch{}
    if(code){if(video.getAttribute(REEL_CODE_ATTRIBUTE)!==code)video.setAttribute(REEL_CODE_ATTRIBUTE,code);}
    else if(video.hasAttribute(REEL_CODE_ATTRIBUTE))video.removeAttribute(REEL_CODE_ATTRIBUTE);
  }
}
// TikTok's For You feed shares one action rail between posts, and a post's
// player (which carries its id) mounts only once it is about to play, so photo
// posts and not-yet-loaded videos have no id in the DOM. Each feed card's React
// props hold its own id; publish it the same way as Instagram reel codes.
export function reactItemId(card){
  const key=Object.keys(card).find(name=>name.startsWith('__reactFiber$'));if(!key)return null;
  for(let fiber=card[key],steps=0;fiber&&steps<8;fiber=fiber.return,steps++){
    const props=fiber.memoizedProps;if(!props||typeof props!=='object')continue;
    for(const name of ['id','itemId']){const value=props[name];if((typeof value==='string'||typeof value==='number')&&/^\d{1,30}$/.test(String(value)))return String(value);}
  }
  return null;
}
export function annotateTikTok(document){
  for(const card of document.querySelectorAll('[data-e2e="recommend-list-item-container"]')){
    let id=null;try{id=reactItemId(card);}catch{}
    if(id){if(card.getAttribute(REEL_CODE_ATTRIBUTE)!==id)card.setAttribute(REEL_CODE_ATTRIBUTE,id);}
    else if(card.hasAttribute(REEL_CODE_ATTRIBUTE))card.removeAttribute(REEL_CODE_ATTRIBUTE);
  }
}
// This observer has no extension privileges. Only normalized media URLs leave
// the page world; response bodies, request headers and account data do not.
export function observeMedia(window){
  const platform=platformFor(window.location.href);if(!platform)return;
  const cache=new Map(),seenScripts=new WeakSet();let scheduled=false;
  function publish(posts){
    for(const post of posts){cache.delete(post.postId);cache.set(post.postId,post);if(cache.size>120)cache.delete(cache.keys().next().value);window.postMessage({channel:MEDIA_CHANNEL,type:'records',posts:[post]},window.location.origin);}
  }
  const ingest=data=>publish(extractMedia(platform,data));
  function ingestText(text){
    const clean=text.replace(/^\s*for\s*\(;;\);\s*/,'');
    try{ingest(JSON.parse(clean));}catch{for(const line of clean.split('\n').slice(0,1000))try{ingest(JSON.parse(line));}catch{}}
  }
  function embedded(doc,path){
    for(const script of doc.querySelectorAll('script[type="application/json"],script[type="application/ld+json"],script#SIGI_STATE,script#__UNIVERSAL_DATA_FOR_REHYDRATION__'))if(script.textContent.length<=4*1024*1024)ingestText(script.textContent);
    if(platform==='instagram'){
      const postId=instagramCode(doc.querySelector('link[rel="canonical"]')?.href||path||window.location.href),video=doc.querySelector('meta[property="og:video:secure_url"],meta[property="og:video"]')?.content;
      if(postId&&video)try{publish([{platform,postId,items:[normalizeItem(platform,{id:'video',kind:'video',variants:[{url:video,type:'video/mp4'}]})]}]);}catch{}
    }
  }
  async function loadPost(path){
    try{
      const response=await nativeFetch.call(window,path,{credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(15000)});
      if(!response.ok||Number(response.headers.get('content-length'))>4*1024*1024){await response.body?.cancel();return;}
      const reader=response.body.getReader(),parts=[];let size=0;
      try{while(true){const {done,value}=await reader.read();if(done)break;if((size+=value.byteLength)>4*1024*1024){await reader.cancel();return;}parts.push(value);}}finally{reader.releaseLock();}
      embedded(new window.DOMParser().parseFromString(await new Blob(parts).text(),'text/html'),path);
    }catch{/* The page's normal access restrictions remain in effect. */}
  }
  async function inspect(response){
    try{
      const type=response.headers.get('content-type')||'';
      if(!type.includes('json')||Number(response.headers.get('content-length'))>4*1024*1024)return;
      const reader=response.clone().body.getReader(),parts=[];let size=0;
      try{while(true){const {done,value}=await reader.read();if(done)break;if((size+=value.byteLength)>4*1024*1024){await reader.cancel();return;}parts.push(value);}}finally{reader.releaseLock();}
      ingestText(await new Blob(parts).text());
    }catch{/* The site's own response is never changed. */}
  }
  const nativeFetch=window.fetch;
  const transfer=platform==='tiktok'&&nativeFetch?installPageTransfer(window,{fetch:nativeFetch.bind(window),findPost:id=>cache.get(id)}):null;
  // X's 2026 web client requests GraphQL from api.x.com rather than the page origin.
  const API_ORIGINS={instagram:['https://i.instagram.com'],x:['https://api.x.com','https://api.twitter.com']}[platform]||[];
  const watched=url=>(url.origin===window.location.origin||API_ORIGINS.includes(url.origin))&&/api|graphql|\.json|aweme/.test(url.pathname);
  if(nativeFetch&&platform!=='reddit')window.fetch=function(...args){const result=Reflect.apply(nativeFetch,this,args);result.then(response=>{try{if(watched(new URL(response.url)))void inspect(response);}catch{}}).catch(()=>{});return result;};
  const xhrOpen=window.XMLHttpRequest.prototype.open;
  if(platform!=='reddit')window.XMLHttpRequest.prototype.open=function(method,url,...args){
    try{const target=new URL(url,window.location.href);if(watched(target))this.addEventListener('load',()=>{try{if(this.responseType==='json')ingest(this.response);else if((this.responseType===''||this.responseType==='text')&&this.responseText.length<4*1024*1024)ingest(JSON.parse(this.responseText));}catch{}},{once:true});}catch{}
    return Reflect.apply(xhrOpen,this,[method,url,...args]);
  };
  function scripts(){scheduled=false;if(platform==='instagram')annotateReels(window.document);if(platform==='tiktok')annotateTikTok(window.document);for(const script of window.document.querySelectorAll('script[type="application/json"],script[type="application/ld+json"],script#SIGI_STATE,script#__NEXT_DATA__,script#__UNIVERSAL_DATA_FOR_REHYDRATION__')){
    if(seenScripts.has(script)||!script.textContent||script.textContent.length>4*1024*1024)continue;seenScripts.add(script);ingestText(script.textContent);
  }}
  const observer=new window.MutationObserver(()=>{if(!scheduled){scheduled=true;window.setTimeout(scripts,100);}});observer.observe(window.document,{childList:true,subtree:true});scripts();
  const onMessage=event=>{if(event.source!==window||event.origin!==window.location.origin||event.data?.channel!==MEDIA_CHANNEL)return;if(event.data.type==='ready')publish([...cache.values()]);
    if(event.data.type==='instagram-post'&&platform==='instagram'&&/^[-\w]{1,128}$/.test(event.data.postId||'')){
      void loadPost('/p/'+event.data.postId+'/');
    }
    if(event.data.type==='tiktok-post'&&platform==='tiktok'&&/^\d{1,30}$/.test(event.data.postId||'')){
      try{const url=new URL(event.data.path,window.location.origin),match=url.pathname.match(/^\/@[\w.]+\/(?:video|photo)\/(\d{1,30})\/?$/);if(url.origin===window.location.origin&&match?.[1]===event.data.postId)void loadPost(url.pathname);}catch{}
    }
    if(event.data.type==='reddit-post'&&platform==='reddit'&&typeof event.data.path==='string'&&event.data.path.length<512){
      try{const url=new URL(event.data.path,window.location.origin);if(url.origin===window.location.origin&&!url.search&&!url.hash&&/^\/(?:r\/[\w]+\/|user\/[-\w]+\/)?comments\/[a-z0-9]+(?:\/[^?#]*)?\/?$/i.test(url.pathname))void nativeFetch.call(window,url.pathname.replace(/\/$/,'')+'.json?raw_json=1',{credentials:'same-origin'}).then(inspect).catch(()=>{});}catch{}
    }
  };
  window.addEventListener('message',onMessage);
  return {dispose(){transfer?.dispose();observer.disconnect();window.removeEventListener('message',onMessage);}};
}
if(typeof window!=='undefined')observeMedia(window);

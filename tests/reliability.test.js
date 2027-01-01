import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {installDownloads} from '../src/download/content.js';
import {extractMedia} from '../src/download/metadata.js';
import {resolvePost} from '../src/content/x-dom.js';
import {browserContext} from './helpers/browser-context.js';
import {success} from '../src/shared/protocol.js';

// Markup observed on x.com's 2026 web client: no data-testid attributes, an
// engagement row of data-engagement-action cells and an id-marked permalink.
const xPost=(id,{marked=true,quote=''}={})=>`<article><div data-post-avatar="true"><a href="/NASA"><img alt="@NASA" src="https://pbs.twimg.com/profile_images/1/a.jpg" width="40" height="40"></a></div>
<a ${marked?`id="_r_${id}_-time"`:`id="_r_${id}_"`} href="/NASA/status/${id}">18h</a>
<div id="_r_${id}_-attachments"><a href="/NASA/status/${id}/photo/1"></a><img src="https://pbs.twimg.com/media/Ha4Hkz4WAAA0EJS?format=jpg&name=large" width="500" height="300">${quote}</div>
<div id="_r_${id}_-counts" role="group" style="display:flex"><div data-engagement-action="reply"><button aria-label="1 Replies. Reply"></button></div><div data-engagement-action="like"><button aria-label="2 Likes. Like"></button></div><div><button aria-label="Bookmark"></button><button data-engagement-action="share" aria-label="Share"></button></div></div></article>`;

test('X 2026 client: download control joins the engagement row and resolves the post id',async()=>{
  const dom=new JSDOM(xPost('2138655213179330787'),{url:'https://x.com/NASA'}),ctx=browserContext(),calls=[];
  ctx.api.runtime.sendMessage=async m=>{calls.push(m);return success(m,{started:true});};
  const app=installDownloads({window:dom.window,api:ctx.api,isTrusted:()=>true});
  try{
    await app.ready;const hosts=dom.window.document.querySelectorAll('[data-linklift-download]');
    assert.equal(hosts.length,1);assert.equal(hosts[0].parentElement.getAttribute('role'),'group');assert.equal(hosts[0].dataset.layout,'action');
    hosts[0].shadowRoot.querySelector('[data-action=download]').click();await new Promise(r=>setTimeout(r,0));
    const spec=calls.find(m=>m.command==='download.start')?.payload.spec;
    assert.equal(spec.postId,'2138655213179330787');assert.match(spec.item.variants[0].url,/^https:\/\/pbs\.twimg\.com\/media\/Ha4Hkz4WAAA0EJS/);
  }finally{app.dispose();dom.window.close();}
});

test('X 2026 client: Copy link resolves the post from an id-marked or sole permalink, never an ambiguous one',()=>{
  const share=html=>new JSDOM(html,{url:'https://x.com/NASA'}).window.document.querySelector('[data-engagement-action="share"]');
  assert.equal(resolvePost(share(xPost('111'))),'https://x.com/NASA/status/111');
  assert.equal(resolvePost(share(xPost('222',{marked:false}))),'https://x.com/NASA/status/222');
  assert.equal(resolvePost(share(xPost('333',{marked:false,quote:'<a href="/other/status/999">quoted</a>'}))),null);
});

test('X 2026 client: media_entities2 on api.x.com results yields downloadable variants',()=>{
  const posts=extractMedia('x',{data:{tweet_result_by_rest_id:{rest_id:'2138687927471223073',result:{rest_id:'2138687927471223073',legacy:{full_text:'x'},media_entities2:[{id_str:'2138687736903032832',type:'video',media_url_https:'https://pbs.twimg.com/media/Ha4lVa7XMAI9BRj.png',original_info:{width:720,height:405},video_info:{variants:[{content_type:'application/x-mpegURL',url:'https://video.twimg.com/amplify_video/1/pl/a.m3u8'},{bitrate:'832000',content_type:'video/mp4',url:'https://video.twimg.com/amplify_video/1/vid/avc1/640x360/b.mp4'},{bitrate:'10368000',content_type:'video/mp4',url:'https://video.twimg.com/amplify_video/1/vid/avc1/1920x1080/c.mp4'}]}}]}}}});
  assert.equal(posts.length,1);assert.equal(posts[0].postId,'2138687927471223073');assert.equal(posts[0].items[0].kind,'video');
  assert.match(posts[0].items[0].variants[0].url,/1920x1080/);assert.equal(posts[0].items[0].variants.length,2);
});

test('a control beside a slotted native Share button joins the same named slot',async()=>{
  const dom=new JSDOM('<shreddit-post post-id="t3_ab12" permalink="/r/pics/comments/ab12/t/"><div slot="post-media-container"><img src="https://i.redd.it/photo.jpeg" width="600" height="400"></div><button slot="share-button" aria-label="Share">Share</button></shreddit-post>',{url:'https://www.reddit.com/r/pics/'}),ctx=browserContext();
  const app=installDownloads({window:dom.window,api:ctx.api});
  try{await app.ready;const host=dom.window.document.querySelector('[data-linklift-download]');assert.equal(host.getAttribute('slot'),'share-button');assert.equal(host.previousElementSibling.getAttribute('slot'),'share-button');}
  finally{app.dispose();dom.window.close();}
});

test('an inline control drops its label when the native action row would overflow',async()=>{
  const dom=new JSDOM('<shreddit-post post-id="t3_ab12" permalink="/r/pics/comments/ab12/t/"><img src="https://i.redd.it/photo.jpeg" width="600" height="400"><div id="row" style="display:flex;overflow:hidden"><button aria-label="Share">Share</button></div></shreddit-post>',{url:'https://www.reddit.com/r/pics/'}),ctx=browserContext();
  const row=dom.window.document.querySelector('#row');Object.defineProperty(row,'clientWidth',{get:()=>200});Object.defineProperty(row,'scrollWidth',{get:()=>260});
  const app=installDownloads({window:dom.window,api:ctx.api});
  try{await app.ready;const host=row.querySelector('[data-linklift-download]');assert.ok(host);assert.equal(host.hasAttribute('data-compact'),true);}
  finally{app.dispose();dom.window.close();}
});

test('an orphaned content script explains that the page must be reloaded',async()=>{
  const dom=new JSDOM('<article data-testid="tweet"><a href="/a/status/123"><time></time></a><div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/a.jpg"></div><div role="group"><button data-testid="reply">Reply</button></div></article>',{url:'https://x.com/home'}),ctx=browserContext();
  ctx.api.runtime.sendMessage=async()=>{throw new Error('Extension context invalidated.');};
  const app=installDownloads({window:dom.window,api:ctx.api,isTrusted:()=>true});
  try{
    await app.ready;const host=dom.window.document.querySelector('[data-linklift-download]');
    host.shadowRoot.querySelector('[data-action=download]').click();await new Promise(r=>setTimeout(r,10));
    assert.match(host.shadowRoot.querySelector('.status').textContent,/Reload this page/);
  }finally{app.dispose();dom.window.close();}
});

// Instagram Reels viewer: several reels mounted, no post links, and in the
// narrow layout the URL names the next reel rather than the playing one.
import {reactPostCode,annotateReels} from '../src/download/page.js';
import {instagramRoots,instagramPostId} from '../src/download/dom.js';
const reel=i=>`<div class="item" id="item${i}" style="display:flex"><div class="player"><video src="blob:https://www.instagram.com/${i}"></video></div><div class="rail" style="display:flex;flex-direction:column"><div role="button"><svg aria-label="Like"></svg></div><div role="button"><svg aria-label="Comment"></svg></div><div role="button"><svg aria-label="Share"></svg></div></div></div>`;
function reelsDom(url){
  const dom=new JSDOM(`<main role="main">${[0,1,2].map(reel).join('')}</main>`,{url});
  // Item 0 is mostly scrolled away, item 1 fills the screen, item 2 peeks in.
  const tops=[-600,60,760];dom.window.innerHeight=844;dom.window.innerWidth=390;
  dom.window.document.querySelectorAll('.item').forEach((item,i)=>{const box=()=>({top:tops[i],bottom:tops[i]+700,left:0,right:390,width:390,height:700});item.getBoundingClientRect=box;for(const n of item.querySelectorAll('*'))n.getBoundingClientRect=box;});
  return dom;
}

test('Reels: React data tags each video with its own code for the isolated world',()=>{
  const dom=new JSDOM('<div id="outer"><div id="inner"><video></video></div></div>');const video=dom.window.document.querySelector('video');
  video.__reactFiber$abc={memoizedProps:{className:'v'},return:{memoizedProps:{}}};
  dom.window.document.querySelector('#outer').__reactFiber$abc={memoizedProps:{media:{code:'DhjTcayhTdq'},items:[{code:'WRONG'}]}};
  assert.equal(reactPostCode(video),'DhjTcayhTdq');
  annotateReels(dom.window.document);assert.equal(video.getAttribute('data-linklift-code'),'DhjTcayhTdq');
  delete dom.window.document.querySelector('#outer').__reactFiber$abc;annotateReels(dom.window.document);assert.equal(video.hasAttribute('data-linklift-code'),false);
});

test('Reels: one control, on the most visible reel, identified by its own code rather than the URL',()=>{
  const dom=reelsDom('https://www.instagram.com/reels/NEXTREEL99/'),doc=dom.window.document;
  doc.querySelectorAll('video').forEach((v,i)=>v.setAttribute('data-linklift-code','REEL'+i+'abcde'));
  const roots=instagramRoots(doc,dom.window.location);
  assert.equal(roots.length,1);assert.equal(roots[0].id,'item1');
  assert.equal(instagramPostId(roots[0],dom.window.location),'REEL1abcde');
});

test('Reels: without React data the visible reel still gets the control and falls back to the URL code',()=>{
  const dom=reelsDom('https://www.instagram.com/reels/URLREEL123/'),roots=instagramRoots(dom.window.document,dom.window.location);
  assert.equal(roots.length,1);assert.equal(roots[0].id,'item1');assert.equal(instagramPostId(roots[0],dom.window.location),'URLREEL123');
});

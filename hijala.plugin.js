const BASE="https://hijala.com";
const clean=s=>String(s||"").replace(/\s+/g," ").trim();
function abs(s){s=clean(s);return /^https?:\/\//i.test(s)?s:s.startsWith("//")?"https:"+s:s.startsWith("/")?BASE+s:"";}
async function get(path){const r=await harbor.http(abs(path),{responseType:"text",timeoutMs:30000,headers:{Referer:BASE+"/"}});if(!r.ok)throw Error("HTTP "+r.status);return String(r.body||"");}
const doc=async p=>harbor.parseHtml(await get(p));
function cover(i){return abs(i?.attr("data-src")||i?.attr("data-lazy-src")||i?.attr("src"));}
function cards(d){const out=new Map();for(const a of d.querySelectorAll(".bsx > a[href]")){const id=abs(a.attr("href")),title=clean(a.querySelector(".tt")?.text()||a.attr("title"));if(id.startsWith(BASE+"/")&&title)out.set(id,{id,title,cover:cover(a.querySelector("img"))});}return [...out.values()];}
function pages(html){
 const normalize=s=>abs(s).replace(/^http:\/\/hijala\.com\//i,"https://hijala.com/");
 const reader=html.match(/ts_reader\.run\(([\s\S]*?)<\/script>/i);
 const m=(reader?.[1]||"").match(/"images"\s*:\s*(\[(?:\s*"(?:\\.|[^"\\])*"\s*,?)*\s*\])/);
 if(m){try{const a=JSON.parse(m[1]).map(normalize).filter(Boolean);if(a.length)return [...new Set(a)];}catch(e){}}
 const area=html.match(/<div\b[^>]*id=["']readerarea["'][^>]*>([\s\S]*?)<\/div>/i);
 return [...new Set(Array.from((area?.[1]||"").matchAll(/<img\b[^>]*\bsrc=["']([^"']+)["']/gi),m=>normalize(m[1])).filter(Boolean))];
}
return {id:"hijala",name:"Hijala",async popular(offset){const p=Math.floor((Number(offset)||0)/24)+1;return cards(await doc(p===1?"/":"/page/"+p+"/"));},async search(q,offset){const p=Math.floor((Number(offset)||0)/24)+1;return cards(await doc((p===1?"/":"/page/"+p+"/")+"?s="+encodeURIComponent(q)));},async detail(id){const d=await doc(id);return {id,title:clean(d.querySelector("h1.entry-title")?.text()||d.querySelector("h1")?.text()),cover:cover(d.querySelector(".thumb img")),description:clean(d.querySelector(".entry-content")?.text()),genres:Array.from(d.querySelectorAll(".mgen a"),a=>clean(a.text()))};},async chapters(id){const d=await doc(id),out=new Map();for(const a of d.querySelectorAll("#chapterlist a[href], .eplister a[href], .bxcl a[href]")){const url=abs(a.attr("href"));const label=clean(a.querySelector(".chapternum")?.text()||a.text());const n=label.match(/(?:chapter|فصل)\s*([0-9]+(?:\.[0-9]+)?)/i)||url.match(/-(\d+(?:\.\d+)?)\/?$/);if(url.startsWith(BASE+"/")&&n)out.set(url,{id:url,chapter:n[1],title:"الفصل "+n[1],volume:null,pages:0,language:"ar"});}return [...out.values()].sort((a,b)=>Number(b.chapter)-Number(a.chapter));},async pageUrls(id){return pages(await get(id));}};
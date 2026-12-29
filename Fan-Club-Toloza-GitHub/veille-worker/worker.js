const FEEDS = [
  "https://news.google.com/rss/search?q=Toulouse+FC&hl=fr&gl=FR&ceid=FR:fr",
  "https://news.google.com/rss/search?q=TFC+Toulouse+football&hl=fr&gl=FR&ceid=FR:fr",
  "https://news.google.com/rss/search?q=Toulouse+FC+transfert+Ligue+1&hl=fr&gl=FR&ceid=FR:fr"
];
const MAX_PER_FEED = 30;
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Content-Type": "application/json; charset=utf-8"
};
function decode(s="") {
  return s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,"$1")
    .replace(/<[^>]*>/g," ")
    .replace(/&nbsp;/gi," ").replace(/&amp;/g,"&")
    .replace(/&lt;/g,"<").replace(/&gt;/g,">")
    .replace(/&quot;/g,'"').replace(/&#39;|&apos;/g,"'")
    .replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi,(_,n)=>String.fromCodePoint(parseInt(n,16)))
    .replace(/\s+/g," ").trim();
}
function tag(xml,name) {
  const re=new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`,"i");
  return decode(xml.match(re)?.[1]||"");
}
function parseRSS(xml) {
  const items=xml.match(/<item(?:\s[^>]*)?>[\s\S]*?<\/item>/gi)||[];
  return items.slice(0,MAX_PER_FEED).map(item=>{
    const title=tag(item,"title"),url=tag(item,"link"),rawDate=tag(item,"pubDate");
    const date=rawDate&&!Number.isNaN(Date.parse(rawDate))?new Date(rawDate).toISOString():null;
    const source=tag(item,"source")||"Google Actualités";
    const summary=tag(item,"description").slice(0,450);
    return {title,url,date,source,summary};
  }).filter(a=>a.title&&/^https?:\/\//i.test(a.url));
}
async function collect(db) {
  let received=0,added=0;const errors=[];
  for(const feed of FEEDS) {
    try {
      const response=await fetch(feed,{headers:{"User-Agent":"FanClubToloza/1.0","Accept":"application/rss+xml, application/xml, text/xml"},signal:AbortSignal.timeout(15000)});
      if(!response.ok)throw new Error(`Flux HTTP ${response.status}`);
      const articles=parseRSS(await response.text());received+=articles.length;
      for(const a of articles) {
        const result=await db.prepare("INSERT OR IGNORE INTO articles (title, summary, url, source, published_at) VALUES (?, ?, ?, ?, ?)")
          .bind(a.title,a.summary,a.url,a.source,a.date).run();
        added+=result.meta?.changes||0;
      }
    } catch(e) { errors.push(String(e.message||e)); }
  }
  return {success:errors.length===0,articles_recus:received,articles_ajoutes:added,erreurs:errors,date:new Date().toISOString()};
}

const ESPN_BASE = "https://site.api.espn.com/apis/site/v2/sports/soccer/fra.1";
const cleanTeam = (v="") => v.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
function seasonDates(year) { return {start:new Date(Date.UTC(year,6,1)),end:new Date(Date.UTC(year+1,5,30,23,59,59))}; }
function ymd(d) { return d.toISOString().slice(0,10).replace(/-/g,""); }
async function espnSeason(year) {
  const {start,end}=seasonDates(year), windows=[];
  for(let d=new Date(start); d<=end; d.setUTCDate(d.getUTCDate()+27)) {
    const a=new Date(d), b=new Date(Math.min(end.getTime(), d.getTime()+26*86400000));
    windows.push(`${ymd(a)}-${ymd(b)}`);
  }
  const chunks=await Promise.all(windows.map(async dates=>{
    const r=await fetch(`${ESPN_BASE}/scoreboard?dates=${dates}&limit=300`,{headers:{"Accept":"application/json"}});
    if(!r.ok) throw new Error(`Fournisseur sportif HTTP ${r.status}`);
    const j=await r.json(); return j.events||[];
  }));
  const all=[...new Map(chunks.flat().map(e=>[e.id,e])).values()];
  return all.filter(e=>(e.competitions?.[0]?.competitors||[]).some(c=>cleanTeam(`${c.team?.displayName||""} ${c.team?.name||""}`).includes("toulouse"))).map(e=>{
    const c=e.competitions?.[0]||{}, home=c.competitors?.find(x=>x.homeAway==="home"), away=c.competitors?.find(x=>x.homeAway==="away"), st=e.status?.type||{};
    return {id:e.id,date:e.date,competition:e.season?.name||c.tournament?.name||"Ligue 1",venue:c.venue?.fullName||c.venue?.address?.city||"",live:st.state==="in",completed:st.completed===true,home:{name:home?.team?.displayName||"Toulouse FC",logo:home?.team?.logo||"",score:home?.score??null},away:{name:away?.team?.displayName||"Adversaire",logo:away?.team?.logo||"",score:away?.score??null},status:st.detail||st.shortDetail||""};
  }).sort((a,b)=>Date.parse(a.date)-Date.parse(b.date));
}
async function espnSummary(id) {
  const r=await fetch(`${ESPN_BASE}/summary?event=${encodeURIComponent(id)}`,{headers:{"Accept":"application/json"}});
  if(!r.ok) throw new Error(`Fournisseur sportif HTTP ${r.status}`);
  const d=await r.json(), out=[];
  for(const key of ["commentary","plays","keyEvents","scoringPlays"]) for(const x of (Array.isArray(d[key])?d[key]:[])) {
    const text=x.text||x.description||x.shortText||x.type?.text||x.type?.name;
    if(text) out.push({time:x.clock?.displayValue||x.time||x.period?.number||"",text:String(text)});
  }
  const seen=new Set(); return out.filter(x=>{const k=x.time+"|"+x.text;if(seen.has(k))return false;seen.add(k);return true;}).slice(-80).reverse();
}

function json(data,status=200){return new Response(JSON.stringify(data,null,2),{status,headers:CORS});}
export default {
  async fetch(request,env) {
    const url=new URL(request.url);
    if(request.method==="OPTIONS")return new Response(null,{headers:CORS});
    if(request.method!=="GET")return json({error:"Méthode non autorisée"},405);
    if(!env.DB)return json({error:"La base D1 (liaison DB) n'est pas connectée."},500);
    if(url.pathname==="/api/matches") {
      const year=Number(url.searchParams.get("season"));
      if(!Number.isInteger(year)||year<2020||year>2035)return json({error:"Saison invalide."},400);
      try { return json({source:"ESPN Soccer",season:year,matches:await espnSeason(year)}); }
      catch(e) { return json({error:"Calendrier sportif indisponible",detail:String(e.message||e)},502); }
    }
    if(url.pathname==="/api/match-summary") {
      const id=url.searchParams.get("id"); if(!id||!/^[0-9]+$/.test(id))return json({error:"Identifiant de match invalide."},400);
      try { return json({source:"ESPN Soccer",events:await espnSummary(id)}); }
      catch(e) { return json({error:"Événements du match indisponibles",detail:String(e.message||e)},502); }
    }
    if(url.pathname==="/api/health")return json({status:"ok",service:"Fan Club Toloza - Veille",database:"connected"});
    if(url.pathname==="/api/article") {
      const id=url.searchParams.get("id");
      if(!id)return json({error:"Identifiant d’article manquant."},400);
      try {
        const article=await env.DB.prepare("SELECT id,title,summary,url,source,published_at FROM articles WHERE CAST(id AS TEXT)=? OR url=? OR title=? LIMIT 1").bind(id,id,id).first();
        if(!article)return json({error:"Article introuvable."},404);
        return json(article);
      } catch(e) {return json({error:"Lecture de l’article impossible",detail:String(e.message||e)},500);}
    }
    if(url.pathname==="/api/actualites") {
      const limit=Math.min(Math.max(parseInt(url.searchParams.get("limit")||"20",10)||20,1),50);
      try {
        const result=await env.DB.prepare("SELECT id,title,summary,url,source,published_at FROM articles ORDER BY CASE WHEN published_at IS NULL THEN 1 ELSE 0 END,published_at DESC,id DESC LIMIT ?").bind(limit).all();
        return json({count:result.results.length,articles:result.results});
      } catch(e) {return json({error:"Lecture de la base impossible",detail:String(e.message||e)},500);}
    }
    if(url.pathname==="/api/veille/statut") {
      try {
        const result=await env.DB.prepare("SELECT COUNT(*) AS count, MAX(published_at) AS latest FROM articles").first();
        return json({database:"connected",articles:result?.count||0,dernier_article:result?.latest||null,frequence_collecte:"1 heure"});
      } catch(e) {return json({error:String(e.message||e)},500);}
    }
    return json({service:"Fan Club Toloza - Moteur de veille",endpoints:["/api/health","/api/actualites","/api/veille/statut"]});
  },
  async scheduled(event,env,ctx) {
    if(!env.DB)throw new Error("D1 binding DB missing");
    ctx.waitUntil(collect(env.DB).then(result=>console.log("Veille Toloza",JSON.stringify(result))));
  }
};

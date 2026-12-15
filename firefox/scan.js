// Shared by Firefox's isolated world and the separate, unprivileged WebView2 reader.
(() => {
  "use strict";
  const {byExt,declared,html,classifyResponse}=globalThis.__deFiles;
  const extension=typeof browser!=="undefined" && !!browser.runtime?.id;
  const materials = extension ? globalThis.__deMaterials : null;
  // A content script's isolated world lives for one document. An SPA route
  // change also starts a new scope, including a new resource timing cutoff.
  let scope;
  if (extension) {
    scope=globalThis.__deDocument;
    if (!scope || scope.url!==location.href) {
      scope=globalThis.__deDocument={id:crypto.randomUUID(),url:location.href,since:scope?performance.now():0,
        ids:new WeakMap(),serial:0,encrypted:new WeakSet()};
    }
  }
  const context=extension ? globalThis.__deScope : null;
  if (extension) delete globalThis.__deScope;
  const controls=extension && !context && !materials && globalThis.__deSiteActions;
  const actions=[];
  const links=new Set();
  let linksTruncated=false;
  if (!context) {
    materials?.begin();
    if (controls) controls.begin();
  }
  const {Inventory,rank}=globalThis.__deLimits;
  const list=new Inventory(4000,6500000), streams=new Inventory(20), blocked=new Set(), seen=new Set();
  const limits={items:0,responses:0,sources:0};
  const stream=(href,level)=>streams.put(href,href,level);
  // A player is an observation, never a synthetic download. Keep its sources
  // only to associate files and formats inside this scan.
  const players=[], playerFor=new WeakMap(), denied=new Set(), manifests=new Set();
  function observePlayer(el,base,frame,values) {
    const playing=!frame && el.paused===false && !el.ended && el.readyState>=2;
    const temporary=!frame && (!!el.srcObject || values.some(v=>/^(blob:|mediasource:)/i.test(v)));
    const protectedPlayer=!frame && (!!el.mediaKeys || scope?.encrypted.has(el)===true);
    if (!frame && !protectedPlayer && !temporary && !playing && !values.some(Boolean) &&
        !el.querySelector("source[src]") && !el.getAttribute("poster")) return;
    const sources=[...new Set(values.map(v=>absolute(v,base)).filter(Boolean))];
    if (scope && !scope.ids.has(el)) scope.ids.set(el,"p"+(++scope.serial));
    const p={id:scope?.ids.get(el)||"p"+(++serial),frameId:0,access:frame?"partial":"full",
      title:(el.getAttribute("title")||el.getAttribute("aria-label")||"").trim().slice(0,130),
      playing,temporary,protection:protectedPlayer?"indicated":"none",sources};
    if (players.length>=32) {
      limited=true;
      limits.sources++;
      const slot=players.findIndex(q=>q.access==="partial" && !frame || playing && !q.playing && q.protection==="none");
      if (slot<0) return;
      players.splice(slot,1);
    }
    playerFor.set(el,p);
    players.push(p);
  }
  const byId = new Map(), parents = [], families = new WeakMap();
  const google = /(^|\.)google\.(?:com|[a-z]{2}|com\.[a-z]{2}|co\.[a-z]{2})$/i.test(location.hostname);
  const youtube = /(^|\.)(youtube\.com|youtube-nocookie\.com|youtu\.be)$/.test(location.hostname);
  let limited = false, protectedMedia = false, hotmart = false;
  let elements = 0, styles = 0, serial=0;
  const inlineLimit = 1200000;
  const vectors=[];
  function svgData(text) {
    if (!text || text.length>240000) return "";
    const bytes=new TextEncoder().encode(text);
    let binary="";
    for (let i=0;i<bytes.length;i+=8192) binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
    return "data:image/svg+xml;base64,"+btoa(binary);
  }
  function captureVectors() {
    // Only self-contained SVG artwork. Exclude executable or externally linked elements.
    let used=0;
    for (const svg of vectors) {
      if (svg.querySelector("script,foreignObject,iframe,object,embed,animate,set,animateTransform,animateMotion")) continue;
      if (!svg.querySelector("path,circle,ellipse,line,rect,polyline,polygon,text")) continue;
      const xml=new XMLSerializer().serializeToString(svg);
      if (/\son[a-z]+\s*=|(?:href|src)\s*=\s*["'](?!#)|@import|javascript:|url\(\s*["']?(?!#|["']#)/i.test(xml)) continue;
      if (used+xml.length>1000000) {limited=true;break;}
      used+=xml.length;
      const w=cleanSize(svg.getAttribute("width"))||cleanSize(svg.viewBox?.baseVal.width);
      const h=cleanSize(svg.getAttribute("height"))||cleanSize(svg.viewBox?.baseVal.height);
      const title=svg.getAttribute("aria-label")||svg.querySelector("title")?.textContent||"";
      add(svgData(xml),document.baseURI,"image","Vetor",{width:w,height:h,title,section:w>160||h>160?"":"icon"});
    }
  }
  const inline = /^data:(?:image\/(?:jpeg|png|gif|webp|avif|svg\+xml|bmp|x-icon)|audio\/(?:mpeg|ogg|wav|mp4)|video\/(?:mp4|webm)|font\/(?:woff2?|ttf|otf));base64,/i;
  const cleanSize = n => Number.isFinite(+n) && +n > 0 && +n < 200000 ? Math.round(+n) : 0;
  const extOf = name => String(name).match(/\.([a-z0-9]{1,16})$/i)?.[1].toLowerCase() || "";
  const decode = name => { try {return decodeURIComponent(name);} catch {return name;} };
  const dimension = value => String(value).match(/(?:^|[-_./])(\d{2,5})x(\d{2,5})(?=[._/-]|$)/i);
  const pathName = u => decode(u.pathname.split("/").pop() || "");
  const group = () => parents.push(parents.length)-1;
  function family(node) {
    if (!families.has(node)) families.set(node,group());
    return families.get(node);
  }
  function root(id) {
    while (parents[id] !== id) { parents[id] = parents[parents[id]]; id = parents[id]; }
    return id;
  }
  function join(a,b) {
    if (a != null && b != null && root(a)!==root(b)) parents[root(b)]=root(a);
  }
  function alias(id,key) {
    if (!key) return;
    if (byId.has(key)) join(id,byId.get(key));
    else byId.set(key,id);
  }
  function absolute(value,base) {
    if (typeof value!=="string" || !value || value.length>8192 || !value.trim() || value.startsWith("#")) return "";
    try {
      const u=new URL(value,base);
      if (!["http:","https:"].includes(u.protocol) || u.username || u.password) return "";
      u.hash="";
      return u.href;
    } catch { return ""; }
  }
  function providerPage(u) {
    return /(^|\.)(?:youtube\.com|youtube-nocookie\.com|youtu\.be)$/.test(u.hostname) &&
      (u.pathname==="/watch" || /^\/(?:embed|shorts|live)\//.test(u.pathname) || u.hostname==="youtu.be") ||
      /(^|\.)vimeo\.com$/.test(u.hostname) && /^\/(?:video\/)?\d+/.test(u.pathname) ||
      /(^|\.)dailymotion\.com$/.test(u.hostname) && /^\/(?:embed\/)?(?:video|player)\//.test(u.pathname) ||
      /(^|\.)wistia\.(?:com|net)$/.test(u.hostname) && /^\/(?:medias|embed\/(?:iframe|medias))\//.test(u.pathname) ||
      /^(?:w\.soundcloud\.com|player\.twitch\.tv|clips\.twitch\.tv)$/.test(u.hostname) ||
      /(^|\.)(?:loom\.com|streamable\.com|mixcloud\.com|ted\.com|rumble\.com|vidyard\.com|tiktok\.com)$/.test(u.hostname)
        && /^\/(?:embed|e|watch|widget|talks|share)\//.test(u.pathname) ||
      u.hostname==="players.brightcove.net" && /\/index\.html$/i.test(u.pathname);
  }
  function player(value,base) {
    const href=absolute(value,base);
    if (!href) return false;
    const u=new URL(href);
    const supported=providerPage(u);
    if (/(^|\.)hotmart(?:player)?\.(com|com\.br|video)$/.test(u.hostname)) hotmart=true;
    const manifest=/\.(?:m3u8|mpd)$/i.test(u.pathname);
    if (supported || manifest) stream(href,manifest?5:2);
    return supported || manifest;
  }
  function inferImage(id,u,name) {
    // Group only explicit transforms. Preserve the hostname, path and identity query
    // parameters so two unrelated images named "images" or "hq720.jpg" stay separate.
    const key = new URL(u);
    for (const p of ["w","width","h","height","dpr","q","quality","fit","resize","scale"]) {
      if (/^(?:\d+(?:\.\d+)?(?:[,x]\d+)?|cover|contain|crop|inside)$/.test(key.searchParams.get(p))) key.searchParams.delete(p);
    }
    key.pathname = key.pathname.replace(/[-_]\d{2,5}x\d{2,5}(?=\.[^.]+$)/i,"").replace(/@\d+(?:\.\d+)?x(?=\.[^.]+$)/i,"");
    if (/(^|\.)ytimg\.com$/.test(u.hostname)) {
      const m=u.pathname.match(/^\/vi(?:_webp)?\/([\w-]{11})\/(?:default|hq\d+|hqdefault|mqdefault|sddefault|maxresdefault)\./);
      if (m) alias(id,"yt:"+m[1]);
    }
    if (/(^|\.)googleusercontent\.com$|(^|\.)ggpht\.com$/.test(u.hostname))
      key.pathname=key.pathname.replace(/=(?:s|w|h)\d+[\w-]*$/,"");
    if (/^favicon(?:[-_]\d+x\d+)?\./i.test(name)) key.pathname=key.pathname.replace(/favicon[^/]*$/i,"favicon");
    key.searchParams.sort();
    alias(id,"url:"+key.href);
    if (google && /^encrypted-tbn\d*\.gstatic\.com$/.test(u.hostname)) {
      const tbn = u.searchParams.get("q")?.match(/tbn:([^:&]+)/)?.[1];
      if (tbn) alias(id,"tbn:"+tbn);
    }
  }
  function add(value,base,hint,source,d={}) {
    if (!value || typeof value!=="string") return;
    if (/^(?:blob:|mediasource:)/i.test(value)) {
      if (hint==="video"||hint==="audio") blocked.add(value);
      return;
    }
    if (/^data:image\/svg\+xml(?:;utf8|;charset=utf-8)?,/i.test(value)) value=svgData(decode(value.slice(value.indexOf(",")+1)));
    const embedded=inline.test(value);
    if (embedded && (value.length>inlineLimit || value.length<80)) { if (value.length>inlineLimit) limited=true; return; }
    const href=embedded?value:absolute(value,base);
    if (!href) return;
    const prior=list.get(href);
    if (d.stream || d.ext==="m3u8" || d.ext==="mpd") {
      if (!embedded) {
        if (source==="Rede" || source==="Carregado") manifests.add(href);
        list.delete(href);
        stream(href,d.playing?7:6);
      }
      return;
    }
    if (streams.has(href) && ["video","audio"].includes(hint)) return;
    if (prior) {
      if (source==="Rede" && d.kind && d.kind!=="other") {
        prior.kind=d.kind;
        if (d.ext) {
          if (extOf(prior.name)!==d.ext) prior.name=prior.name.replace(/\.[a-zA-Z0-9]{1,16}$/,"")+"."+d.ext;
          prior.ext=d.ext;
        }
        const old=list.sizes.get(href);
        list.put(href,prior,Math.max(old.rank,rank(d.kind,d.attachment,false)),old.cost);
      }
      if (d.family!=null && prior.kind===hint && !prior.placeholder) join(d.family,prior.family);
      if (d.banner) prior.banner=true;
      if (d.origin && !prior.origin && d.origin.length<list.left) {
        const meta=list.sizes.get(href);
        if (list.put(href,prior,meta.rank,meta.cost+d.origin.length)) prior.origin=d.origin;
      }
      if (d.title && !prior.label) prior.label=String(d.title).trim().slice(0,130);
      if (d.original) prior.original=true;
      if (d.focus) prior.focus=true;
      if (d.width && (cleanSize(d.width)>prior.width || !prior.height || (cleanSize(d.width)===prior.width && cleanSize(d.height)>prior.height))) {
        prior.width=cleanSize(d.width); prior.height=cleanSize(d.height)||prior.height;
      }
      if (d.kind && prior.kind==="other") prior.kind=d.kind;
      if (d.section) prior.section=d.section;
      if (d.ext && (!prior.ext || !byExt.has(prior.ext))) {
        prior.ext=d.ext;
        if (!extOf(prior.name) || !byExt.has(extOf(prior.name))) prior.name+="."+d.ext;
      }
      if (d.attachment) {
        prior.name=d.attachment;
        const meta=list.sizes.get(href);
        list.put(href,prior,Math.max(6,meta.rank),meta.cost);
      }
      return prior;
    }
    const u=embedded?null:new URL(href);
    if (u && (/(^|\.)googlevideo\.com$/i.test(u.hostname) || /(?:^|\/)(?:videoplayback|api\/stats)\b/.test(u.pathname))) return;
    const raw=embedded?"":pathName(u);
    let param="";
    if (u?.search && !["Script","Fundo","Recurso"].includes(source)) {
      const disposition=u.searchParams.get("response-content-disposition") || "";
      const suggested=disposition.match(/filename\*?=(?:UTF-8'')?"?([^";]+)/i)?.[1];
      for (const p of [suggested && decode(suggested),...["filename","file","download","name","attachment","fileName"].map(k=>u.searchParams.get(k))]) {
        if (p && p.length<=250 && byExt.has(extOf(p))) {param=p.split(/[\\/]/).pop();break;}
      }
    }
    const inlineExt=embedded?value.slice(5,value.indexOf(";")).split("/")[1].replace("svg+xml","svg").replace("mpeg","mp3").replace("x-icon","ico"):"";
    const ext=(source==="Rede" && d.ext) || extOf(d.attachment) || extOf(param) || (byExt.has(extOf(raw))?extOf(raw):"") ||
      extOf(d.label) || inlineExt || d.ext || extOf(raw);
    if (["m3u8","mpd"].includes(ext)) {
      if (u) stream(u.href,d.playing?7:source==="Player"||source==="Fonte"?6:5);
      if (u && (source==="Rede" || source==="Carregado") && manifests.size<20) manifests.add(href);
      return;
    }
    if (["m4s","ts","cmfv","cmfa","ism","m3u"].includes(ext)) return;
    let kind=d.kind || byExt.get(ext) || hint;
    if (!kind && source==="Link" && ext && !["php","php3","php5","aspx","asp","jsp","cfm","do","cgi","action","ashx","shtml","pl","rb","py","htm","html","xhtml"].includes(ext)) kind="other";
    if (!kind || (kind==="page" && !hint)) return;
    if (protectedMedia && ["video","audio"].includes(kind) && ["Rede","Carregado"].includes(source)) return;
    if (kind==="video" && u && player(href,base)) return;
    if (kind==="video" && source==="Metadados" && !byExt.has(ext) && !d.direct) return;
    const level=rank(kind,d.attachment,false,d.playing);
    if (!list.room(level,320+href.length)) {list.dropped++;return;}
    const size=dimension(raw) || dimension(d.label);
    const w=cleanSize(d.width) || cleanSize(size?.[1]) || cleanSize(u?.searchParams.get("w") || u?.searchParams.get("width"));
    const h=cleanSize(d.height) || cleanSize(size?.[2]) || cleanSize(u?.searchParams.get("h") || u?.searchParams.get("height"));
    const placeholder=kind==="image" && (w && h && w<=2 && h<=2 || /(?:^|[-_.])(?:blank|spacer|placeholder|transparent|pixel)(?:[-_.]|$)/i.test(raw));
    const fid=placeholder ? group() : d.family ?? group();
    const poster=absolute(d.poster,base);
    const baseName=d.attachment || (extOf(param)?param:"") || (extOf(d.label)?d.label:"") || raw || d.label || (embedded?"incorporado-"+(list.size+1):u.hostname.replaceAll(".","-"));
    let name=String(baseName).slice(0,180);
    if (source==="Rede" && d.ext && !d.attachment && extOf(name)!==d.ext && byExt.has(extOf(name))) {
      name=name.replace(/\.[a-zA-Z0-9]{1,16}$/,"")+"."+d.ext;
    }
    const label=String(d.title||"").trim().slice(0,130);
    const origin=d.origin || "";
    const item={url:href,origin, name:ext && extOf(name)!==ext && !byExt.has(extOf(name)) ? name+"."+ext : name, label, kind, source, width:w, height:h, ext,
      banner:!!d.banner, focus:!!d.focus, original:!!d.original, section:d.section||"", family:fid, placeholder:!!placeholder,poster};
    if (!list.put(href,item,level,340+name.length+label.length+href.length+poster.length+origin.length)) return;
    if (u && kind==="image") inferImage(fid,u,name);
    return item;
  }
  function material(file,base) {
    const ext=extOf(file.name), kind=byExt.get(ext);
    if (!["document","audio","archive","subtitle"].includes(kind)) return;
    let item;
    if (file.button) {
      item={url:"",name:file.name,family:group(),button:true,actionId:file.actionId};
      if (!list.put("material:"+file.actionId,item,6,600)) return;
    } else {
      item=add(file.url,base,kind,"Material da aula",{attachment:file.name,kind,ext});
      if (!item || item.kind==="page") return;
    }
    Object.assign(item,{kind,ext,name:file.name,material:true,sizeLabel:file.sizeLabel,source:"Material da aula",label:file.name});
  }
  function srcset(text,base,d,ratio=0,cssWidth=0) {
    if (!text) return;
    // Descriptors apply to the preceding URL. Commas inside an unquoted URL are valid.
    for (const m of text.matchAll(/(?:^|,\s*)\s*([^\s]+?)(?:\s+(\d+)w|\s+([\d.]+)x)?\s*(?=,|$)/g)) {
      const w=cleanSize(m[2]) || cleanSize(cssWidth*Number(m[3]));
      const size=dimension(m[1]);
      add(m[1],base,"image","Imagem responsiva",{...d,width:w||size?.[1],height:size?.[2]||(w&&ratio?Math.round(w/ratio):0)});
    }
  }
  function css(text,base,banner) {
    if (!text || text==="none" || !text.includes("url(")) return;
    const id=text.includes("image-set(")?group():null;
    for (const m of text.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi)) {
      add(m[1]||m[2]||m[3],base,"image","Fundo",{banner, family:id});
    }
  }
  function image(el,base,banner) {
    const a=k=>el.getAttribute(k)||"";
    const picture=el.closest("picture");
    const familyId=family(picture||el);
    const anchor=el.closest("a[href]");
    const title=a("alt")||a("title")||anchor?.getAttribute("aria-label")||"";
    const box=google?el.closest("[data-tbnid],[data-docid],[data-lpage],[data-ri]"):null;
    const focused=!!(google && (el.closest('[aria-selected=true],[aria-current=true],[role=dialog],[data-attrid="images universal"]') || el.clientWidth>380));
    const icon=/favicon|\b(?:icon|logo|emoji)\b/i.test(a("class")+" "+a("id")+" "+title);
    // The selected Google preview can be a compressed copy. Keep the publisher
    // URL as a separate, user-initiated lookup, never as a direct image URL.
    let origin=absolute(el.closest("[data-lpage]")?.getAttribute("data-lpage"),base);
    const publisher=href=>{
      if (!href || (!google && !href.includes("imgrefurl="))) return "";
      const link=absolute(href,base);
      if (!link) return "";
      const u=new URL(link);
      if (u.searchParams.has("imgrefurl")) return absolute(u.searchParams.get("imgrefurl"),base);
      if (google && focused && u.pathname==="/url" && u.hostname===location.hostname)
        return absolute(u.searchParams.get("url") || u.searchParams.get("q"),base);
      if (!google || !focused || /(^|\.)(?:google\.[a-z.]+|gstatic\.com|googleusercontent\.com)$/.test(u.hostname) ||
          byExt.get(extOf(pathName(u)))==="image") return "";
      return u.href;
    };
    if (!origin) origin=publisher(anchor?.getAttribute("href"));
    if (google && focused && !origin) {
      let parent=el.parentElement;
      for (let depth=0;parent && depth<6 && !origin;depth++,parent=parent.parentElement) {
        if (parent.querySelectorAll("img").length>6) break;
        for(const link of parent.querySelectorAll("a[href]")) {
          origin=publisher(link.getAttribute("href"));
          if (origin) break;
        }
      }
    }
    const d={family:familyId,banner,title,origin,focus:focused,section:icon?"icon":""};
    const width=el.naturalWidth||cleanSize(a("width")), height=el.naturalHeight||cleanSize(a("height"));
    const declaredWidth=cleanSize(a("width")),declaredHeight=cleanSize(a("height"));
    const ratio=declaredWidth && declaredHeight && a("srcset").includes(declaredWidth+"w") ?
      declaredWidth/declaredHeight : height ? width/height : 0;
    const src=el.currentSrc || a("src");
    add(src,base,"image","Imagem",{...d,width,height});
    add(a("src"),base,"image","Imagem",a("srcset").includes(declaredWidth+"w") ?
      {...d,width:declaredWidth,height:declaredHeight} : d);
    for (const key of ["data-src","data-lazy","data-lazy-src","data-thumb","data-thumbnail","data-original-src","data-image","data-retina","data-actualsrc","data-src-large","data-echo","data-flickity-lazyload"]) {
      add(a(key),base,"image","Imagem",d);
    }
    for (const key of ["data-original","data-full","data-fullsrc","data-full-image","data-original-url","data-full-url","data-large-file","data-zoom-image","data-iurl","data-ou","data-high-res-src","data-large_image","data-zoom","data-hi-res-src"]) {
      add(a(key),base,"image","Original",{...d,original:true,width:a("data-ow")||a("data-width"),height:a("data-oh")||a("data-height")});
    }
    for (const key of ["srcset","data-srcset","data-lazy-srcset","data-original-set","data-flickity-lazyload-srcset"]) srcset(a(key),base,d,ratio,width);
    if (anchor) {
      const link=absolute(anchor.getAttribute("href"),base);
      if (link) {
        const u=new URL(link);
        const full=u.searchParams.get("imgurl") || (byExt.get(extOf(pathName(u)))==="image"?u.href:"");
        if (full) add(full,base,"image","Original",{...d,original:true,width:u.searchParams.get("w"),height:u.searchParams.get("h")});
      }
    }
    if (google) {
      const id=box?.getAttribute("data-tbnid") || el.closest("[data-tbnid]")?.getAttribute("data-tbnid");
      const doc=box?.getAttribute("data-docid");
      if (id) alias(familyId,"tbn:"+id);
      if (doc) alias(familyId,"doc:"+doc);
      if (box) {
        const orig=box.getAttribute("data-ou")||box.getAttribute("data-iurl")||box.getAttribute("data-imgurl");
        if (orig) add(orig,base,"image","Original",{...d,original:true,width:box.getAttribute("data-ow"),height:box.getAttribute("data-oh")});
      }
      if (title.length>=16 && (width>=250 || focused || box) && !id && !doc) alias(familyId,"google-label:"+title.toLowerCase());
    }
  }
  function googleImages(doc) {
    // Google Images publishes some original URLs beside the thumbnail and its pixel dimensions.
    // Read only those pairs as JSON, never execute page scripts.
    const pair=/\["(https?:[^"\n]{1,1800}?gstatic\.com[^"\n]{1,2000})",\s*(\d{1,5}),\s*(\d{1,5})[^\]]{0,120}\]\s*,\s*\["(https?:[^"\n]{1,3500})",\s*(\d{1,5}),\s*(\d{1,5})/g;
    const str=s=>{try{return JSON.parse('"'+s+'"');}catch{return "";}};
    for (const script of doc.scripts) {
      const text=script.textContent;
      if (text.length>8000000 || !text.includes("encrypted-tbn")) continue;
      for (const m of text.matchAll(pair)) {
        const thumb=str(m[1]), url=str(m[4]);
        if (!thumb.includes("encrypted-tbn") || !absolute(url,doc.baseURI)) continue;
        const id=group();
        add(thumb,doc.baseURI,"image","Miniatura",{family:id,width:m[3],height:m[2]});
        add(url,doc.baseURI,"image","Original",{family:id,width:m[6],height:m[5],original:true});
      }
    }
  }
  function schema(value,base,depth=0) {
    if (!value || typeof value!=="object" || depth>8) return;
    let id=group();
    const type=String(value["@type"]||"").toLowerCase();
    const ext=declared(value.encodingFormat||value.fileFormat);
    const kind=type.includes("videoobject")?"video":type.includes("audioobject")?"audio":type.includes("imageobject")?"image":
      /datadownload|digitaldocument|mediaobject|podcastepisode|musicrecording/.test(type) ? byExt.get(ext) || "other" : "";
    const poster=Array.isArray(value.thumbnailUrl)?value.thumbnailUrl[0]:value.thumbnailUrl;
    if (kind) {
      const url=value.contentUrl || (kind==="image"?value.url:"");
      add(url,base,kind,"Metadados",{family:id,original:true,width:value.width,height:value.height,poster,title:value.name,direct:true,ext});
      if (kind==="video") player(value.embedUrl,base);
    }
    add(poster,base,"image","Miniatura",{family:kind==="image"?id:null});
    for (const entry of Object.values(value)) schema(entry,base,depth+1);
  }
  function anchor(el,base,attr) {
    const type=attr("type").split("/")[0];
    const hint=el.hasAttribute("download")?"other":["image","audio","video"].includes(type)?type:"";
    const href=attr("href");
    const filename=attr("download") || [attr("data-filename"),attr("title"),attr("aria-label"),
      el.childElementCount<6 ? el.textContent : ""].map(s=>s?.trim()).find(s=>
        s && s.length<=220 && ["document","archive","audio","subtitle"].includes(byExt.get(extOf(s))));
    add(href,base,hint,"Link",{label:filename, title:attr("title"),ext:declared(attr("type"))});
    // Keep only ordinary navigation from the top document. Rust checks each
    // address again before showing it and before sending a public request.
    if (!context && !hint && !filename && el.ownerDocument===document && href &&
        !el.closest("form,[contenteditable=true]") && !el.hasAttribute("onclick")) {
      if (links.size>=120) linksTruncated=true;
      else {
        const target=absolute(href,base);
        if (target && target.length<=1024 && !list.has(target) && !streams.has(target)) links.add(target);
      }
    }
    if (google && href.includes("imgurl=")) {
      const link=absolute(href,base);
      if (link) {
        const u=new URL(link), id=family(el.querySelector("img")||el);
        add(u.searchParams.get("imgurl"),base,"image","Original",{family:id,original:true,width:u.searchParams.get("w"),height:u.searchParams.get("h")});
      }
    }
  }
  function walk(node,win) {
    if (!node || seen.has(node)) return;
    seen.add(node);
    const doc=win.document, base=doc.baseURI;
    if (node===doc) {
      const mime=(doc.contentType||"").split("/")[0];
      if (["audio","image","video"].includes(mime) || doc.contentType==="application/pdf") {
        add(doc.URL,base,mime==="application"?"document":mime,"Arquivo");
      } else if (doc.contentType==="text/html" && node===document) {
        add(doc.URL,base,"page","Página",{label:"pagina.html",kind:"page",title:doc.title});
      }
    }
    for (const el of node.querySelectorAll("*")) {
      if (++elements>85000) {limited=true; break;}
      const tag=el.localName, attr=k=>el.getAttribute(k)||"";
      if (materials && doc===document) {
        const file=materials.observe(el);
        if (file) material(file,base);
      }
      if (controls && (tag==="button" || tag==="input" || attr("role")==="button")) {
        const action=controls.observe(el);
        if (action) actions.push(action);
      }
      const saturated=!list.room(2,512);
      if (saturated && (tag==="img" || tag==="image") && !el.shadowRoot &&
          !el.hasAttribute("data-download-url") && !el.hasAttribute("data-file-url") && !el.hasAttribute("data-attachment-url")) {
        limits.items++;
        continue;
      }
      const banner=!saturated && /banner|hero|masthead|cover[-_ ]?image|capa/i.test([attr("class"),el.id,attr("alt"),el.parentElement?.getAttribute("class")].join(" "));
      switch (tag) {
        case "img": case "input":
          if (tag==="img" || el.type==="image") image(el,base,banner);
          break;
        case "svg":
          if (vectors.length<350 && !el.ownerSVGElement && el.clientWidth>0 && el.clientHeight>0) vectors.push(el);
          break;
        case "image": add(attr("href")||attr("xlink:href"),base,"image","SVG",{banner}); break;
        case "video": case "audio": {
          const poster=attr("poster");
          const values=[el.currentSrc,attr("src"),attr("data-src"),attr("data-video-url")];
          if (tag==="video") observePlayer(el,base,false,values);
          if (el.mediaKeys || scope?.encrypted.has(el)) protectedMedia=true;
          else for (const src of values) {
            add(src,base,tag,"Player",{playing:playerFor.get(el)?.playing,family:family(el),width:el.videoWidth,height:el.videoHeight,poster,title:attr("title")});
          }
          add(poster,base,"image","Capa de vídeo",{section:"thumb"});
          break;
        }
        case "source": {
          const parent=el.parentElement;
          if (!parent) break;
          const kind=parent.localName==="picture"?"image":parent.localName==="audio"?"audio":"video";
          const p=playerFor.get(parent), href=absolute(attr("src")||attr("data-src"),base);
          if (p && href && p.sources.length<16 && !p.sources.includes(href)) p.sources.push(href);
          if (parent.mediaKeys || scope?.encrypted.has(parent)) break;
          const d={playing:p?.playing,family:family(parent),poster:parent.poster,banner,ext:declared(attr("type"))};
          for (const key of ["src","data-src"]) add(attr(key),base,kind,"Fonte",{...d,height:attr("res")||attr("size")});
          for (const key of ["srcset","data-srcset","data-lazy-srcset"]) srcset(attr(key),base,d);
          break;
        }
        case "track": add(attr("src"),base,"subtitle","Legendas",{title:attr("label")||attr("srclang"),ext:"vtt"}); break;
        case "a": case "area": {
          anchor(el,base,attr);
          break;
        }
        case "enclosure": case "media:content": case "media:thumbnail": {
          const ext=declared(attr("type"));
          const kind=byExt.get(ext) || (tag==="media:thumbnail" ? "image" : "");
          add(attr("url"),base,kind,"Feed",{ext,width:attr("width"),height:attr("height")});
          break;
        }
        case "link": {
          if (/\benclosure\b/i.test(attr("rel"))) {
            const ext=declared(attr("type"));
            add(attr("href"),base,byExt.get(ext),"Feed",{ext,title:attr("title")});
          }
          const icon=/(?:^|\s)(?:icon|apple-touch-icon|mask-icon|shortcut icon)(?:$|\s)/i.test(el.rel);
          const as=icon?"image":el.rel==="stylesheet"?"style":el.rel==="manifest"?"data":attr("as");
          if (["audio","image","video","font","style","script","data"].includes(as)) {
            const size=dimension(attr("sizes"));
            add(attr("href"),base,as,icon?"Ícone":"Recurso",{width:size?.[1],height:size?.[2],section:icon?"icon":""});
          }
          srcset(attr("imagesrcset"),base,{family:family(el)});
          break;
        }
        case "script":
          add(attr("src"),base,"script","Script",{ext:"js"});
          if (attr("type")==="application/ld+json" && el.textContent.length<1200000) {
            try {schema(JSON.parse(el.textContent),base);} catch { /* Invalid metadata */ }
          }
          break;
        case "object": case "embed":
          if (!player(attr("data")||attr("src"),base)) add(attr("data")||attr("src"),base,attr("type")==="application/pdf"?"document":"","Incorporado");
          break;
        case "meta": {
          const key=attr("property")||attr("name");
          const kind=key.match(/^(?:og|twitter):(image|video|audio)(?::(?:url|secure_url|src))?$/i)?.[1]?.toLowerCase();
          if (kind && (kind!=="video" || !player(attr("content"),base))) add(attr("content"),base,kind,"Metadados");
          if (key==="twitter:player") player(attr("content"),base);
          break;
        }
        case "iframe": case "frame": {
          const href=absolute(attr("src"),base), supported=player(href,base);
          if (!supported) add(href,base,"","Quadro");
          const before=players.length;
          try {if (!extension && el.contentDocument) walk(el.contentDocument,el.contentWindow);} catch { /* Cross-origin frame */ }
          if (!href) break;
          const host=new URL(href).hostname;
          const lesson=/(^|\.)(?:player\.hotmart\.com(?:\.br)?|hotmartplayer\.com|hotmart\.video)$/.test(host);
          const known=lesson /* local video fixture */ || (supported && !/(^|\.)(?:soundcloud|mixcloud)\.com$/.test(host));
          if (known && before===players.length) observePlayer(el,base,true,[href]);
          else if (known && players.length===before+1) players[before].sources.push(href);
          break;
        }
      }
      for (const key of ["data-download","data-download-url","data-file-url","data-attachment-url"]) {
        const candidate=attr(key);
        if (candidate && !/^(?:true|false|null|undefined|0|1)$/i.test(candidate)) {
          add(candidate,base,"other","Anexo",{label:attr("data-filename"),ext:declared(attr("data-mime")||attr("type"))});
        }
      }
      for (const k of ["data-url","data-href","data-file","data-media-url","data-file-src","data-pdf-url","data-audio-src"]) {
        const v=attr(k);
        if (!v || v.length>8192 || !(v.includes("/") || v.includes("."))) continue;
        const href=absolute(v,base);
        if (!href) continue;
        const ext=extOf(pathName(new URL(href))) || declared(attr("data-mime"));
        if (byExt.has(ext) && !["script","page","style"].includes(byExt.get(ext))) {
          add(href,base,byExt.get(ext),"Anexo",{ext,label:attr("data-filename")});
        }
      }
      for (const k of ["data-bg","data-bg-src","data-background","data-background-image"]) {
        const v=attr(k);
        if (!v) continue;
        if (v.includes("url(")) css(v,base,banner);
        else if (/^(?:https?:|\/|data:image\/)/i.test(v) || byExt.get(extOf(v))==="image") {
          add(v,base,"image","Fundo",{banner});
        }
      }
      if (el.shadowRoot) walk(el.shadowRoot,win);
      if (!saturated && (styles++ < 18000 || attr("style").includes("url("))) {
        css(win.getComputedStyle(el).backgroundImage,base,banner);
        for (const pseudo of ["::before","::after"]) {
          const style=win.getComputedStyle(el,pseudo);
          if (style.content!=="none" && style.content!=="normal") {
            css(style.backgroundImage,base,banner);
            css(style.content,base,banner);
          }
        }
      }
    }
    if (node===doc) {
      if (google) googleImages(doc);
      for (const entry of win.performance.getEntriesByType("resource")) {
        if (scope && entry.startTime<scope.since) continue;
        if (entry.responseStatus===401 || entry.responseStatus===403) denied.add(entry.name);
        if (entry.responseStatus>=400) continue;
        const hint=({img:"image",image:"image",video:"video",audio:"audio",script:"script",track:"subtitle"})[entry.initiatorType];
        if (entry.contentType && html(entry.contentType)) {
          if (entry.name!==doc.URL) list.delete(entry.name);
          if (streams.has(entry.name) && !providerPage(new URL(entry.name))) streams.delete(entry.name);
          continue;
        }
        const response=entry.contentType && classifyResponse({url:entry.name,mime:entry.contentType});
        if (response) add(entry.name,base,response.kind,"Carregado",response);
        else if (!/(?:mp2t|iso\.segment)/i.test(entry.contentType)) add(entry.name,base,hint,"Carregado");
      }
    }
  }

  if (context) {
    if (context.url!==location.href) return null;
    for (const el of context.anchors) {
      if (el.isConnected) anchor(el,document.baseURI,k=>el.getAttribute(k)||"");
    }
  } else {
    player(location.href,document.baseURI);
    walk(document,window);
  }
  const network=globalThis.__deResponseTypes;
  if (!context && Array.isArray(network)) {
    delete globalThis.__deResponseTypes;
    for (const r of network) {
      if (r.rejected) {
        if (r.url!==document.URL) list.delete(r.url);
        streams.delete(r.url);
      }
      else if ([401,403].includes(r.status)) denied.add(r.url);
      else add(r.url,location.href,r.kind,"Rede",r);
    }
  }
  captureVectors();
  const direct=players.filter(p=>p.access==="full");
  const here=absolute(location.href,document.baseURI);
  if (direct.length===1) {
    const p=direct[0];
    if (streams.has(here) && !p.sources.includes(here)) p.sources.push(here);
    // Only infer a binding for one media element and one observed manifest
    // in the same document. Never assign a guessed address to every player.
    if (p.temporary && manifests.size===1 && players.length===1) {
      const [manifest]=manifests;
      if (!p.sources.includes(manifest)) p.sources.push(manifest);
    }
  }
  const videoAt=new Map(), unavailable=new Set();
  for (const p of players) {
    if (p.sources.some(url=>denied.has(url))) p.access="denied";
    for (const url of p.sources) {
      if (p.access==="denied" || p.protection!=="none") unavailable.add(url);
      else videoAt.set(url,p.id);
    }
  }
  for (const url of unavailable) {
    list.delete(url);
    streams.delete(url);
  }
  for (const url of streams.keys()) {
    if (!videoAt.has(url) && (protectedMedia || denied.has(url) || direct.length>1 && manifests.has(url))) streams.delete(url);
  }
  const items=Array.from(list.values());
  for (const item of items) {
    if (item.kind==="video" && videoAt.has(item.url)) item.playerId=videoAt.get(item.url);
    item.family=String(root(item.family));
    if (item.kind==="image") {
      if (!item.section && item.url.startsWith("data:") && (youtube || item.url.startsWith("data:image/svg+xml") || item.url.length<900)) item.section="icon";
      if (item.width>=400 && item.height && item.width/item.height>=2.45) item.banner=true;
      if (!item.section && !item.original && (item.source==="Miniatura" || (youtube && /ytimg\.com|ggpht\.com/.test(item.url)))) item.section="thumb";
    }
  }
  limits.items+=list.dropped;
  limits.sources+=streams.dropped;
  limited ||= limits.sources>0 || limits.items>0;
  const login=!!document.querySelector?.('input[type="password"]');
  const ordered=streams.prioritizedKeys();
  return {actions,links:login || protectedMedia || hotmart ? [] : [...links],linksTruncated,context:context?.type||"",login,documentKey:scope?.id,title:document.title.slice(0,250),url:location.href.slice(0,8192),items,limited,limits,
    blocked:blocked.size,protectedMedia,hotmart,players,streams:ordered,
    streamRanks:ordered.map(url=>streams.sizes.get(url).rank)};
})();

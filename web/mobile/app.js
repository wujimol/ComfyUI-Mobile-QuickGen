(() => {
  const STORAGE_KEY = "comfy_mobile_quickgen_v1";
  const MOSS = {
    mode: "split", unet: "moss_image_base_bf16.safetensors",
    clip: "qwen3.5_9b_int8_convrot.safetensors", clipType: "moss_image", vae: "flux2-vae_small.safetensors",
  };
  const TURBO = "moss_image_base_8step_turbo_lora_v1a.safetensors";
  let moss = new URLSearchParams(location.search).get("preset") === "moss8";
  const storageKey = () => STORAGE_KEY + (moss ? ".moss8" : "");
  const DEFAULT_NEG = "worst quality, low quality, blurry, watermark, text, bad anatomy, extra fingers";

  const clientId = "mqg-" + Math.random().toString(36).slice(2, 10);
  let bootstrap = null;
  let acEntries = [];
  let recentImages = [];
  let currentIndex = 0;
  let isGenerating = false;
  let activePromptId = null;
  let genStartTime = 0;
  let statusTimer = null;
  let elapsedTimer = null;
  let activeSheet = null;
  let ws = null;
  let touchStartX = 0;
  let lockSeed = false;
  let editorPage = "main";
  let pasteGenerates = false;
  let clipboardBusy = false;
  let storageWarning = false;

  let state = loadState();

  function loadState() {
    try {
      const raw = localStorage.getItem(storageKey());
      if (raw) {
        const saved = JSON.parse(raw);
        // v1 wrote the literal prefix into the body on paste.
        if (typeof saved.fixedPrefix !== "string") {
          saved.fixedPrefix = saved.fixedPastePrompt ?? (saved.keepTrigger ? saved.triggerText : "") ?? "";
          const old = saved.fixedPrefix.trim().replace(/[,，]+$/, "").trim();
          if (old && saved.posPrompt?.startsWith(old + ", ")) {
            saved.posPrompt = saved.posPrompt.slice(old.length + 2);
          }
        }
        saved.fixedSuffix ??= "";
        saved.fixedEnabled ??= true;
        saved.pairs ??= [];
        delete saved.keepTrigger;
        delete saved.triggerText;
        delete saved.fixedPastePrompt;
        return saved;
      }
    } catch (_) {}
    return {
      posPrompt: "@hgkstyle, 1girl, solo, smile, closed mouth, white shirt, outdoors, sunlight",
      negPrompt: DEFAULT_NEG,
      fixedPrefix: "",
      fixedSuffix: "",
      fixedEnabled: true,
      pairs: [],
      pasteMode: "replace",
      mode: "auto", // auto | split | ckpt
      unet: "",
      clip: "",
      clipType: "stable_diffusion",
      vae: "",
      ckpt: "",
      width: 832,
      height: 1216,
      steps: 10,
      cfg: 1.0,
      sampler: "euler",
      scheduler: "simple",
      batch: 1,
      seed: "",
      loras: [],
      ...(moss ? {
        ...MOSS, steps: 8, cfg: 1, width: 1024, height: 1024,
        posPrompt: "一幅手绘动画插画。傍晚，一位穿浅蓝色连衣裙的女子推着自行车走过海边小镇，树影落在路边的白墙上。",
        negPrompt: "",
        loras: [{ enabled: true, name: TURBO, strength: 1, filter: "" }],
      } : {}),
    };
  }

  function saveState() {
    syncPromptRows();
    try {
      localStorage.setItem(storageKey(), JSON.stringify(state));
      storageWarning = false;
    } catch (_) {
      if (!storageWarning) showToast("浏览器无法保存设置，本次修改仅在当前页面有效", 4500);
      storageWarning = true;
    }
  }

  const $ = (id) => document.getElementById(id);

  function showToast(msg, ms = 2200, undo) {
    const t = $("toast");
    t.textContent = msg;
    if (undo) {
      const btn = document.createElement("button");
      btn.className = "text-btn";
      btn.textContent = "撤销";
      btn.onclick = () => {
        t.classList.add("hidden");
        undo();
      };
      t.append(btn);
    }
    t.classList.remove("hidden");
    clearTimeout(t._timer);
    t._timer = setTimeout(() => t.classList.add("hidden"), ms);
  }

  function setStatus(mode, text) {
    const dot = $("statusDot");
    dot.className = "dot " + mode;
    $("statusText").textContent = text;
  }

  function imageUrl(item) {
    const p = new URLSearchParams({
      filename: item.filename,
      subfolder: item.subfolder || "",
      type: item.type || "output",
    });
    return "/view?" + p.toString();
  }

  // Neither overlay takes space from the fitted image.
  function setPreviewOverlay(id = null) {
    for (const [panel, trigger] of [["filmstrip", "imageMeta"], ["modelDeck", "toggleDeck"]]) {
      $(panel).classList.toggle("hidden", id !== panel);
      $(trigger).setAttribute("aria-expanded", String(id === panel));
    }
    if (id === "filmstrip") renderFilmstrip();
  }

  function renderMainImage() {
    const img = $("mainImage");
    const empty = $("emptyState");
    const meta = $("imageMeta");
    const strip = $("filmstrip");

    if (!recentImages.length) {
      img.classList.remove("visible");
      empty.classList.remove("hidden");
      meta.classList.add("hidden");
      strip.innerHTML = "";
      if (!strip.classList.contains("hidden")) setPreviewOverlay();
      return;
    }

    currentIndex = Math.max(0, Math.min(currentIndex, recentImages.length - 1));
    const cur = recentImages[currentIndex];
    const url = imageUrl(cur);
    img.src = url;
    img.classList.add("visible");
    empty.classList.add("hidden");
    meta.classList.remove("hidden");
    $("imageIndexText").textContent = `${currentIndex + 1} / ${recentImages.length}`;

    if (!strip.classList.contains("hidden")) renderFilmstrip();
  }

  function renderFilmstrip() {
    const strip = $("filmstrip");
    strip.replaceChildren();
    recentImages.forEach((item, idx) => {
      const th = document.createElement("img");
      th.className = "thumb" + (idx === currentIndex ? " active" : "");
      th.alt = "第 " + (idx + 1) + " 张";
      th.loading = "lazy";
      th.src = imageUrl(item);
      th.onclick = () => {
        currentIndex = idx;
        setPreviewOverlay();
        renderMainImage();
      };
      strip.appendChild(th);
    });
    const current = strip.children[currentIndex];
    if (current) strip.scrollLeft = current.offsetLeft - (strip.clientWidth - current.offsetWidth) / 2;
  }

  async function refreshRecent(selectFirst = false) {
    try {
      const res = await fetch("/mobile/api/recent?limit=30");
      const data = await res.json();
      recentImages = data.images || [];
      if (selectFirst) currentIndex = 0;
      renderMainImage();
    } catch (e) {
      showToast("刷新相册失败");
    }
  }

  function fillSelect(sel, items, preferred) {
    sel.innerHTML = "";
    const list = items && items.length ? items : ["(无可用模型)"];
    list.forEach((v) => {
      const opt = document.createElement("option");
      opt.value = v;
      opt.textContent = v;
      sel.appendChild(opt);
    });
    if (preferred && list.includes(preferred)) {
      sel.value = preferred;
    } else if (list.length) {
      sel.value = list[0];
    }
    return sel.value;
  }

  function pickMatch(list, patterns) {
    if (!list || !list.length) return "";
    for (const pat of patterns) {
      const found = list.find((x) => x.toLowerCase().includes(pat));
      if (found) return found;
    }
    return list[0];
  }

  const labels = {base:"Base", heal:"Heal", sft:"SFT"};
  const short = name => (name || "").split(/[\\/]/).pop().replace(/\.(safetensors|ckpt|pt)$/i,"");
  function kind(name) {
    const f = short(name).toLowerCase();
    return /moss/.test(f) ? f.match(/(?:^|[-_. ])(base|heal|sft)(?:$|[-_. ])/)?.[1] || "" : "";
  }
  function accelerator(name) {
    const f = short(name).toLowerCase();
    const local = f.match(/^极速(?:4|8)步(?:蒸馏)?[_ -](base|sft|heal)(?:专用|[_ -]|$)/);
    if (local) return local[1];
    if (/^moss_sft_4step_/.test(f)) return "sft";
    if (/^hgk[-_]/.test(f)) return "";
    if (/^(helives_v1[ab]|lodestones_dmd|lora_dmd2)$/.test(f) || /hades.*moss.*turbo.*faithful/.test(f)) return "base";
    if (!/(?:^|[-_. ])(?:turbo|dmd2?|ladd\d*)(?:$|[-_. ])/.test(f) || !/moss|8[-_ ]?steps?|helives|lodestones/.test(f)) return "";
    return f.match(/(?:^|[-_. ])(heal|sft|base)(?:$|[-_. ])/)?.[1] || "";
  }
  const four = name => /^(极速4步|moss_sft_4step_)/i.test(short(name));
  const speed = () => state.loras.find(x => x.enabled && accelerator(x.name));
  const speeds = model => bootstrap.loras.filter(n => accelerator(n)===kind(model) && kind(model));
  const styles = () => state.loras.filter(x => !accelerator(x.name));
  const otherModels = () => bootstrap.unets.filter(n => !kind(n));
  function variant(k) {
    const list=bootstrap.unets.filter(n=>kind(n)===k);
    return [state.unet,state.variants?.[k],list.find(n=>/bf16/i.test(n)),list[0]].find(n=>list.includes(n));
  }
  function speedName(n) {
    const f=short(n);
    if (!n) return "原速";
    if (four(n)) return "蒸馏 " + (f.match(/v\d+$/i)?.[0]||"");
    if (/^极速8步_SFT/i.test(f)) return "DMD";
    if (/^极速8步/i.test(f)) return "Turbo";
    return f.replace(/^moss_image_(base|heal|sft)_/i,"").replaceAll("_"," ");
  }
  function availableLoras() {
    return (bootstrap?.loras || []).filter(name => !accelerator(name) && (moss
      ? /moss/i.test(name) || !/anima|hgk|snapref/i.test(name)
      : !/moss/i.test(name)));
  }
  function missing(config) {
    const needs = [["samplers",config.sampler],["schedulers",config.scheduler]];
    if (config.mode==="ckpt") needs.push(["checkpoints",config.ckpt]);
    else needs.push(["unets",config.unet],["clips",config.clip],["clip_types",config.clipType],["vaes",config.vae]);
    for (const l of config.loras) if (l.enabled) needs.push(["loras",l.name]);
    return needs.filter(([key,n])=>!bootstrap[key]?.includes(n)).map(([key,n])=>n||key);
  }
  function rememberRecipe() {
    if (!moss || !kind(state.unet)) return;
    const item=speed(), name=item?.name||"";
    (state.variants??={})[kind(state.unet)]=state.unet;
    state.recipes??={};
    const book=state.recipes[state.unet]??={};
    book.last=name;
    const {steps,cfg,sampler,scheduler}=state;
    book[name||"standard"]={steps,cfg,sampler,scheduler,strength:item?.strength??1};
  }
  function setupMoss(model,requested,restore=false) {
    const options=speeds(model), book=state.recipes?.[model]||{};
    const preferred=options.find(n=>/极速8步|turbo|helives/i.test(n))||options[0]||"";
    const choice=requested??book.last??preferred;
    const name=options.includes(choice)||choice===""?choice:preferred;
    const saved=restore?{...state,strength:speed()?.strength}:book[name||"standard"];
    const component=(list,current,pattern,fallback)=>list.includes(current)&&pattern.test(current)?current:
      list.find(n=>fallback.test(n))||list.find(n=>pattern.test(n))||"";
    const clip=component(bootstrap.clips,state.clip,/qwen3[._]5/i,/qwen3[._]5.*9b.*int8/i);
    const vae=component(bootstrap.vaes,state.vae,/flux2[-_]vae/i,/flux2[-_]vae_small/i);
    const sampler=saved?.sampler??(name?"euler":"er_sde");
    const scheduler=saved?.scheduler??(four(name)?"normal":"simple");
    const next={mode:"split",unet:model,clip,clipType:"moss_image",vae,
      sampler:bootstrap.samplers.includes(sampler)?sampler:pickMatch(bootstrap.samplers,["euler"]),
      scheduler:bootstrap.schedulers.includes(scheduler)?scheduler:pickMatch(bootstrap.schedulers,["simple"]),
      steps:saved?.steps??(four(name)?4:name?8:25),cfg:saved?.cfg??(name?1:2.5),
      loras:styles()};
    if(name)next.loras.unshift({name,strength:saved?.strength??1,enabled:true});
    const absent=missing({...next,loras:[]});
    if(absent.length){showToast("缺少 MOSS 组件 · "+absent.join("、"),4500);return false;}
    Object.assign(state,next);
    rememberRecipe();
    return true;
  }
  function profileURL() {
    const url=new URL(location.href);
    if(moss)url.searchParams.set("preset","moss8");
    else url.searchParams.delete("preset");
    history.replaceState(null,"",url);
  }
  function switchProfile(next,unet="",requested) {
    if(!bootstrap||isGenerating){showToast("请等当前任务结束后再切换模型");syncUIFromState();return;}
    rememberRecipe();
    saveState();
    const prior=state,was=moss;
    if(moss!==next){moss=next;state=loadState();}
    if(next) {
      const model=unet||variant("base")||bootstrap.unets.find(kind);
      if(!setupMoss(model,requested)){
        state=prior;moss=was;syncUIFromState();return;
      }
      syncSpeedText(!!requested);
    } else {
      if(unet)Object.assign(state,{mode:"split",unet});
      initDefaultsFromBootstrap();
    }
    if(was!==moss){lockSeed=false;$("btnLockSeed").textContent="🎲";}
    profileURL();saveState();syncUIFromState();
  }
  function initDefaultsFromBootstrap() {
    if (!bootstrap) return;
    if (!moss && !bootstrap.checkpoints.length && bootstrap.unets.length && bootstrap.unets.every(kind)){
      moss=true;state=loadState();
    }
    if (moss && !bootstrap.unets.some(kind)) {moss=false;state=loadState();profileURL();}
    if (moss) {
      const model=variant(kind(state.unet)||"base")||bootstrap.unets.find(kind);
      const old=speed()?.name||"";
      const valid=model===state.unet&&(!old||speeds(model).includes(old));
      if(setupMoss(model,valid?old:undefined,valid))saveState();
      profileURL();
      return;
    }
    // Older mobile builds could save MOSS components in the Anima profile.
    if (kind(state.unet)) state.unet = "";
    if (state.clip === MOSS.clip) state.clip = "";
    if (state.clipType === MOSS.clipType) state.clipType = "";
    state.loras = state.loras.filter(l => !/moss/i.test(l.name) && !accelerator(l.name));
    if (state.mode === "auto") {
      if (bootstrap.unets.length && (!bootstrap.checkpoints.length || bootstrap.unets.some((u) => u.toLowerCase().includes("anima")))) {
        state.mode = "split";
      } else if (bootstrap.checkpoints.length) {
        state.mode = "ckpt";
      } else {
        state.mode = "split";
      }
    }

    if (!state.unet || !bootstrap.unets.includes(state.unet)) {
      state.unet = pickMatch(otherModels(), ["anima-turbo", "anima", "flux"]) || bootstrap.unets.find(kind);
    }
    if (state.mode === "split" && kind(state.unet)) {
      moss = true;
      state = loadState();
      return initDefaultsFromBootstrap();
    }
    if (/anima/i.test(state.unet) && state.vae === MOSS.vae && bootstrap.vaes.includes("qwen_image_vae.safetensors")) state.vae = "";
    if (!state.clip || !bootstrap.clips.includes(state.clip)) {
      state.clip = pickMatch(bootstrap.clips, ["qwen_3", "qwen", "t5", "clip"]);
    }
    if (!state.vae || !bootstrap.vaes.includes(state.vae)) {
      state.vae = pickMatch(bootstrap.vaes, ["qwen_image_vae", "ae", "vae"]);
    }
    if (!state.ckpt || !bootstrap.checkpoints.includes(state.ckpt)) {
      state.ckpt = pickMatch(bootstrap.checkpoints, ["xl", "illustrious", "pony"]);
    }
    if (!state.clipType || !bootstrap.clip_types.includes(state.clipType)) {
      state.clipType = bootstrap.clip_types.includes("stable_diffusion")
        ? "stable_diffusion"
        : bootstrap.clip_types[0] || "stable_diffusion";
    }
    if (!bootstrap.samplers.includes(state.sampler)) {
      state.sampler = bootstrap.samplers.includes("euler") ? "euler" : bootstrap.samplers[0];
    }
    if (!bootstrap.schedulers.includes(state.scheduler)) {
      state.scheduler = bootstrap.schedulers.includes("simple") ? "simple" : bootstrap.schedulers[0];
    }

    if (!state.loras.length && bootstrap.loras.length) {
      const hgkV3 = pickMatch(availableLoras(), ["hgk_anima_v3-000012", "hgk_anima_v3", "hgk_anima_v2", "hgk"]);
      if (hgkV3 && hgkV3.toLowerCase().includes("hgk")) {
        state.loras.push({ enabled: true, name: hgkV3, strength: 0.9, filter: "" });
      }
    }
    saveState();
  }

  function node(tag,text,cls="") {
    const el=document.createElement(tag);
    el.className=cls;el.textContent=text;return el;
  }
  function button(text,fn,cls="chip-btn") {
    const el=node("button",text,cls);
    el.type="button";el.onclick=fn;return el;
  }
  function renderDeck() {
    if(!bootstrap)return;
    $("quickDock").classList.remove("hidden");
    const keys=$("modelKeys"),select=$("speedPick");
    keys.replaceChildren();select.replaceChildren();
    function key(label,on,click) {
      const b=button(label,click,"model-key");
      b.setAttribute("aria-pressed",String(on));keys.append(b);
    }
    if(otherModels().length||bootstrap.checkpoints.length)
      key(otherModels().some(n=>/anima/i.test(n))?"Anima":"通用",!moss,()=>{if(moss)switchProfile(false);});
    for(const [k,label] of Object.entries(labels)){
      const model=variant(k);
      if(model)key(label,moss&&kind(state.unet)===k,()=>{if(!moss||model!==state.unet)switchProfile(true,model);});
    }
    if(moss) {
      for(const name of ["",...speeds(state.unet)]) select.add(new Option(speedName(name),name));
      select.value=speed()?.name||"";
    } else select.add(new Option(short(state.mode==="ckpt"?state.ckpt:state.unet),""));
    select.disabled=!moss;
    mossRef.sync();
    kj.sync();
    updateDeck();
  }
  function updateDeck() {
    $("quickSteps").textContent=state.steps+" 步";
    $("quickCfg").textContent="CFG "+Number(state.cfg).toFixed(1);
    $("quickPixels").textContent=state.width+"×"+state.height;
    const model=moss?labels[kind(state.unet)]:short(state.mode==="ckpt"?state.ckpt:state.unet);
    $("compactModel").textContent=model||"底模";
    $("compactSpeed").textContent=moss?speedName(speed()?.name):"";
    $("compactSteps").textContent=state.steps+" 步";
    $("toggleDeck").setAttribute("aria-label","切换模型与加速，当前 "+model+" "+$("compactSpeed").textContent+" "+state.steps+" 步");
    const enabled=styles().filter(x=>x.enabled);
    $("openStyles").title=enabled.map(x=>short(x.name)).join("、")||"画风 LoRA";
    $("loraBadge").textContent=String(enabled.length);
    $("styleCount").textContent=enabled.length+" 个启用";
  }
  function strengthControl(slot) {
    const row=node("div","","weight-controls");
    const range=document.createElement("input"),value=document.createElement("input");
    range.type="range";value.type="number";value.inputMode="decimal";
    range.min=Math.min(0,slot.strength);range.max=Math.max(2,slot.strength);
    range.step=value.step="0.01";value.min="-10";value.max="10";
    range.value=slot.strength;value.value=Number(slot.strength).toFixed(2);
    for(const el of [range,value])el.setAttribute("aria-label",short(slot.name)+" 强度");
    function commit(n) {
      if(Number.isFinite(n))slot.strength=Math.max(-10,Math.min(10,Math.round(n*100)/100));
      writeTag(slot);
      range.min=Math.min(0,slot.strength);range.max=Math.max(2,slot.strength);
      range.value=slot.strength;value.value=Number(slot.strength).toFixed(2);
      saveState();
    }
    range.oninput=()=>commit(range.valueAsNumber);
    value.onchange=()=>commit(value.valueAsNumber);
    row.append(range,button("−",()=>commit(slot.strength-0.05),"step-key"),value,
      button("+",()=>commit(slot.strength+0.05),"step-key"));
    return row;
  }
  function renderLibrary() {
    const q=$("styleQuery").value.trim().toLowerCase();
    const list=availableLoras().filter(n=>!state.loras.some(x=>x.name===n)&&short(n).toLowerCase().includes(q));
    $("styleResults").replaceChildren();$("styleLibrary").replaceChildren();
    $("styleCatalog").classList.toggle("hidden",!!q);
    const host=$(q?"styleResults":"styleLibrary");
    if(!list.length)host.append(node("p",q?"没有匹配的可添加画风":"没有更多画风","hint"));
    for(const name of list){
      const b=button("",()=>{
        const added={name,strength:0.8,enabled:true};
        state.loras.push(added);
        writeTag(added);
        $("styleQuery").value="";saveState();renderLoras();
        $("loraList").lastElementChild?.scrollIntoView({block:"nearest"});
      },"library-item");
      b.append(node("span",short(name)),node("b","＋ 添加"));host.append(b);
    }
  }
  function renderLoras() {
    const host=$("loraList"),acc=$("speedWeight"),items=styles();
    host.replaceChildren();acc.replaceChildren();
    const allowed=new Set(availableLoras());
    for(const slot of items) {
      const card=node("div","","style-slot"),head=node("div","","style-head");
      const installed=allowed.has(slot.name);
      const toggle=button("",()=>{
        slot.enabled=!slot.enabled;
        if(slot.enabled&&slot.strength===0){slot.strength=1;card.lastElementChild.replaceWith(strengthControl(slot));}
        writeTag(slot);
        toggle.setAttribute("aria-checked",String(slot.enabled));
        card.classList.toggle("off",!slot.enabled);saveState();updateDeck();
      },"switch");
      toggle.setAttribute("role","switch");toggle.setAttribute("aria-label",short(slot.name));
      toggle.setAttribute("aria-checked",String(slot.enabled));
      toggle.disabled=!installed&&!slot.enabled;
      const remove=button("×",()=>{
        const index=state.loras.indexOf(slot);
        const owner=state,linked=slot.tagLinked;
        writeTag(slot,true);
        state.loras.splice(index,1);saveState();renderLoras();
        showToast("已移除 "+short(slot.name),3200,()=>{
          if(owner===state&&!state.loras.some(l=>l.name===slot.name)&&availableLoras().includes(slot.name)){
            if(linked)writeTag(slot);
            state.loras.splice(index,0,slot);saveState();renderLoras();
          }
        });
      },"remove-key");
      remove.setAttribute("aria-label","移除 "+short(slot.name));
      head.append(toggle,node("strong",short(slot.name)+(installed?"":" · 不可用")),remove);
      card.classList.toggle("off",!slot.enabled);
      card.append(head,strengthControl(slot));host.append(card);
    }
    if(!items.length)host.append(node("p","从下方选择画风，或输入名称搜索。","hint"));
    if(speed())acc.append(node("small","加速强度 · "+short(speed().name)),strengthControl(speed()));
    renderLibrary();updateDeck();
  }

  const inboxURL="/api/userdata/studio-mobile-v1.json";
  const mixKey=STORAGE_KEY+".mixes";
  let mixes=[],pullId=0;
  try {
    const saved=JSON.parse(localStorage.getItem(mixKey)||"[]");
    if(Array.isArray(saved))mixes=saved;
  } catch {}
  function capture() {
    const {mode,unet,clip,clipType,vae,ckpt,width,height,steps,cfg,sampler,scheduler,batch}=state;
    const loras=state.loras.map(({name,strength,enabled,clipStrength})=>({name,strength,enabled,clipStrength}));
    return {mode,unet,clip,clipType,vae,ckpt,width,height,steps,cfg,sampler,scheduler,batch,loras};
  }
  function readConfig(raw) {
    if(!raw||!["ckpt","split"].includes(raw.mode)||!Array.isArray(raw.loras)||raw.loras.length>128)throw Error("组合格式不支持");
    const c={mode:raw.mode,loras:[]};
    for(const key of ["unet","clip","clipType","vae","ckpt","sampler","scheduler"])
      c[key]=typeof raw[key]==="string"?raw[key]:"";
    for(const [key,min,max] of [["width",256,2048],["height",256,2048],["cfg",0.1,30],["steps",1,150],["batch",1,4]]) {
      const n=raw[key];
      if(!Number.isFinite(n)||n<min||n>max||(key!=="cfg"&&!Number.isInteger(n)))throw Error("参数超出范围 · "+key);
      c[key]=n;
    }
    const k=c.mode==="split"?kind(c.unet):"";
    if(c.mode==="split"&&!!k!==(c.clipType==="moss_image"))throw Error("编码器与底模不匹配");
    const seen=new Set();
    for(const l of raw.loras) {
      if(!l||typeof l.name!=="string"||!l.name||!Number.isFinite(l.strength)||Math.abs(l.strength)>10||
          typeof l.enabled!=="boolean"||seen.has(l.name))throw Error("LoRA 配置无效或重复");
      seen.add(l.name);
      if(accelerator(l.name)&&!l.enabled)continue;
      const item={name:l.name,strength:l.strength,enabled:l.enabled};
      if(Number.isFinite(l.clipStrength)&&Math.abs(l.clipStrength)<=10)item.clipStrength=l.clipStrength;
      c.loras.push(item);
    }
    const active=c.loras.filter(l=>accelerator(l.name));
    if(active.length>1||active.some(l=>accelerator(l.name)!==k))throw Error("加速器与底模不匹配");
    return c;
  }
  function applyMix(config) {
    if(isGenerating)return showToast("请等当前任务完成");
    const absent=missing(config);
    if(absent.length)return showToast("未切换，缺少 "+absent.map(short).join("、"),4500);
    rememberRecipe();
    const next=config.mode==="split"&&!!kind(config.unet);
    if(next!==moss){
      saveState();
      const {posPrompt,negPrompt,fixedPrefix,fixedSuffix,fixedEnabled,seed}=state;
      moss=next;
      state={...loadState(),posPrompt,negPrompt,fixedPrefix,fixedSuffix,fixedEnabled,seed};
    }
    Object.assign(state,readConfig(config));
    if(state.loras.some(l=>l.enabled))state.fixedEnabled=true;
    // Replace linked weights when a preset changes. Keep the surrounding prose.
    const selected=new Map(state.loras.map(item=>[item.name,item]));
    for(const tag of scanTags().reverse()){
      const item=selected.get(tag.name);
      replaceTagText(tag,item?.enabled?tagText(item,tag.raw):"");
    }
    rememberRecipe();profileURL();saveState();syncUIFromState();toggleSheet(null);
    showToast("已应用组合 · "+state.steps+" 步，提示词已保留");
  }
  function storeMixes(list) {
    try {localStorage.setItem(mixKey,JSON.stringify(list));}
    catch {showToast("本机存储不可用，未保存");return false;}
    mixes=list;renderMixes();return true;
  }
  function saveMix(name,config) {
    const entry={name,config};
    if(mixes.some(x=>x.name===name)&&!confirm("覆盖已有预设「"+name+"」？"))return false;
    if(!storeMixes([entry,...mixes.filter(x=>x.name!==name)]))return false;
    showToast("已保存「"+name+"」");return true;
  }
  function mixCard(entry,source) {
    const card=node("article","","mix-card");
    let c;
    try{c=readConfig(entry.config);}catch(e){card.textContent=e.message;return card;}
    const speedSlot=c.loras.find(l=>accelerator(l.name));
    const model=short(c.mode==="ckpt"?c.ckpt:c.unet);
    const enabled=c.loras.filter(l=>l.enabled&&!accelerator(l.name));
    const absent=missing(c);
    const info=node("details"),summary=node("summary",entry.name);
    info.append(summary,node("p",model+" · "+c.sampler+" / "+c.scheduler+" · "+c.batch+" 张","hint"));
    for(const l of c.loras)info.append(node("p",short(l.name)+"  ·  "+(l.enabled?l.strength:"关闭"),"hint"));
    card.append(info,node("p",[labels[kind(c.unet)]&&c.mode==="split"?labels[kind(c.unet)]:model,speedName(speedSlot?.name),
      c.steps+" 步","CFG "+c.cfg,enabled.length+" 个画风",c.width+"×"+c.height].join(" · "),"mix-meta"));
    if(absent.length)card.append(node("p","缺少 "+absent.map(short).join("、"),"mix-error"));
    const actions=node("div","","mix-actions");
    if(source==="local")actions.append(button("删除",()=>{
      const before=mixes;
      if(storeMixes(mixes.filter(x=>x!==entry)))showToast("已删除预设",3000,()=>storeMixes(before));
    },"text-btn muted"));
    else actions.append(button("存到本机",()=>saveMix(entry.name,c),"text-btn"));
    const apply=button("应用",()=>applyMix(c),"chip-btn primary-chip");
    apply.disabled=!!absent.length;
    actions.append(apply);card.append(actions);return card;
  }
  function renderMixes() {
    const list=$("mixList");
    list.replaceChildren(...mixes.map(entry=>mixCard(entry,"local")));
    if(!mixes.length)list.append(node("p","保存后，在这里一键切换组合。","hint"));
    const defaults=$("studioMobileDefaults");
    if(defaults){
      try{
        const entries=JSON.parse(defaults.textContent);
        if(entries.length)list.append(node("strong","本机推荐","starter-head"),...entries.map(x=>mixCard(x,"starter")));
      }catch{}
    }
  }
  async function pullMix() {
    const id=++pullId,host=$("desktopMix");
    host.textContent="正在读取…";
    try {
      const res=await fetch(inboxURL,{cache:"no-store",signal:AbortSignal.timeout(10000)});
      if(id!==pullId)return;
      if(res.status===404){host.textContent="在电脑画室打开设置，选择「发送当前配置到手机」。";return;}
      if(!res.ok)throw Error();
      const text=await res.text();
      if(id!==pullId)return;
      if(text.length>65536)throw Error();
      const data=JSON.parse(text);
      if(data.version!==1||typeof data.name!=="string"||!Number.isFinite(data.sentAt))throw Error();
      host.replaceChildren(node("small",new Date(data.sentAt).toLocaleString()),mixCard(data,"desktop"));
    } catch {if(id===pullId)host.textContent="读取失败，请确认电脑和手机连接同一台 ComfyUI 后刷新。";}
  }
  function bindDeck() {
    for(const [trigger,panel] of [["imageMeta","filmstrip"],["toggleDeck","modelDeck"]]){
      $(trigger).onclick=()=>setPreviewOverlay($(panel).classList.contains("hidden")?panel:null);
    }
    document.addEventListener("click",e=>{
      if(e.target.closest("#toggleDeck,#imageMeta,#modelDeck,#filmstrip"))return;
      if($("modelDeck").classList.contains("hidden")&&$("filmstrip").classList.contains("hidden"))return;
      setPreviewOverlay();
      if(e.target.closest("#imageWrap"))e.stopPropagation();
    },true);
    $("openPositive").onclick=()=>{
      toggleSheet("sheetPrompt");
      $("posPrompt").focus();
    };
    $("openNegative").onclick=()=>{
      toggleSheet("sheetPrompt");
      if($("negBody").classList.contains("hidden"))$("btnToggleNeg").click();
      $("negPrompt").focus();
      $("negPrompt").scrollIntoView({block:"nearest"});
    };
    $("speedPick").onchange=e=>switchProfile(true,state.unet,e.target.value);
    $("styleQuery").oninput=renderLibrary;
    $("openStyles").onclick=()=>toggleSheet("sheetStyles");
    $("quickSize").onclick=()=>{toggleSheet("sheetParams");$("sheetParams").querySelector(".sheet-body").scrollTop=0;};
    $("quickSteps").onclick=$("quickCfg").onclick=()=>{
      toggleSheet("sheetParams");$("samplingBlock").scrollIntoView({block:"nearest"});
    };
    $("btnMix").onclick=()=>{toggleSheet("sheetMix");renderMixes();pullMix();};
    $("pullMix").onclick=pullMix;
    $("mixForm").onsubmit=e=>{
      e.preventDefault();
      const name=$("mixName").value.trim();
      if(!name)return showToast("请填写组合名称");
      try{if(saveMix(name,readConfig(capture())))$("mixName").value="";}catch(err){showToast(err.message);}
    };
  }

  function syncUIFromState() {
    syncPromptRows();
    syncEditor();

    $("widthInput").value = state.width;
    $("heightInput").value = state.height;
    $("resSummary").textContent = `${state.width} × ${state.height}`;
    document.querySelectorAll("#resPresets .preset-btn").forEach((b) => {
      const match = Number(b.dataset.w) === Number(state.width) && Number(b.dataset.h) === Number(state.height);
      b.classList.toggle("active", match);
    });

    $("stepsRange").value = state.steps;
    $("stepsVal").textContent = String(state.steps);
    $("cfgRange").value = state.cfg;
    $("cfgVal").textContent = Number(state.cfg).toFixed(1);
    if(state.batch===3&&!$("batchSelect").querySelector('option[value="3"]'))$("batchSelect").add(new Option("3 张","3"));
    $("batchSelect").value = String(state.batch || 1);
    $("seedInput").value = state.seed || "";

    if (bootstrap) {
      fillSelect($("samplerSelect"), bootstrap.samplers, state.sampler);
      fillSelect($("schedulerSelect"), bootstrap.schedulers, state.scheduler);
      fillSelect($("unetSelect"), bootstrap.unets, state.unet);
      fillSelect($("clipSelect"), bootstrap.clips, state.clip);
      fillSelect($("clipTypeSelect"), bootstrap.clip_types, state.clipType);
      fillSelect($("vaeSelect"), bootstrap.vaes, state.vae);
      fillSelect($("ckptSelect"), bootstrap.checkpoints, state.ckpt);
    }

    const isSplit = state.mode !== "ckpt";
    document.title = moss ? "MOSS · 手机画室" : "手机画室 · QuickGen";
    renderDeck();
    for (const id of ["clipSelect", "clipTypeSelect", "vaeSelect", "tabCkpt"]) $(id).disabled = moss;
    $("tabSplit").classList.toggle("active", isSplit);
    $("tabCkpt").classList.toggle("active", !isSplit);
    $("splitFields").classList.toggle("hidden", !isSplit);
    $("ckptFields").classList.toggle("hidden", isSplit);
    $("modelModeLabel").textContent = isSplit ? "分体模式" : "整合包";

    renderLoras();
  }

  function toggleSheet(targetId) {
    setPreviewOverlay();
    const sheets = ["sheetPrompt", "sheetParams", "sheetStyles", "sheetMix"];
    const next = activeSheet === targetId ? null : targetId;
    activeSheet = next;
    $("openStyles").setAttribute("aria-expanded",String(next==="sheetStyles"));
    $("btnMix").setAttribute("aria-expanded",String(next==="sheetMix"));
    sheets.forEach((id) => $(id).classList.toggle("hidden", id !== next));
    $("sheetBackdrop").classList.toggle("hidden", !next);
    $("btnPromptSheet").classList.toggle("active-sheet", next === "sheetPrompt");
    $("btnParamsSheet").classList.toggle("active-sheet", next === "sheetParams");
    $("btnPromptSheet").setAttribute("aria-expanded", String(next === "sheetPrompt"));
    $("btnParamsSheet").setAttribute("aria-expanded", String(next === "sheetParams"));
    hideAutocomplete();
    if (next === "sheetPrompt") showEditorPage("main");
  }

  // The panel is the only source of weights for inference. A completed tag
  // links one row to its text, without making unrelated panel rows transient.
  const tagPattern=()=>/<lora:([^:<>\r\n]+)(?::([+-]?\d*\.?\d+))?(?::([+-]?\d*\.?\d+))?>/gi;
  // Keep the first paragraph reserved for LoRAs. Leave the original spelling
  // (including an optional CLIP weight) and all non-tag lines intact.
  function collectLoraParagraph(text,group) {
    if(!/<lora:/i.test(text))return text;
    const lines=[];
    for(const line of text.split("\n")){
      const matches=Array.from(line.matchAll(tagPattern())).filter(m=>
        m[1].trim()&&!/(?:^|[,，])[ \t]*⦸[^,，]*$/.test(line.slice(0,m.index)));
      if(!matches.length){lines.push(line);continue;}
      for(const m of matches){
        const name=resolveLoraName(m[1]);
        const key=name||m[1].trim().toLowerCase();
        group.set(key,m[0]);
      }
      let rest=line;
      for(const m of matches.reverse()){
        let start=m.index,end=start+m[0].length;
        const right=rest.slice(end).match(/^[ \t]*[,，][ \t]*/);
        const left=rest.slice(0,start).match(/[,，][ \t]*$/);
        if(right)end+=right[0].length;
        else if(left&&!rest.slice(end).trim())start-=left[0].length;
        else if(!start||/[ \t]/.test(rest[start-1]))end+=rest.slice(end).match(/^[ \t]*/)[0].length;
        rest=rest.slice(0,start)+rest.slice(end);
      }
      if(rest.trim())lines.push(rest);
    }
    return lines.join("\n");
  }
  function arrangeTags(adopt=false,force=false){
    const fixed=$("fixedPrefix");
    const incoming=tagPattern().test(state.posPrompt);
    if(!state.fixedEnabled){
      if(!incoming)return;
      state.fixedEnabled=true;
      showToast("已将 LoRA 移入前缀并启用固定词");
    }
    if(!force&&!adopt&&!incoming&&document.activeElement===fixed)return;
    const tags=new Map();
    const plain=collectLoraParagraph(state.fixedPrefix,tags);
    const suffix=collectLoraParagraph(state.fixedSuffix,tags);
    // New text pasted into the body takes precedence over an older pinned tag.
    const body=collectLoraParagraph(state.posPrompt,tags);
    if(adopt){
      const hasSpeed=Array.from(tags.keys()).some(n=>tagSpeed(n)===modelFamily()&&tagSpeed(n));
      for(const item of state.loras){
        if(!item.name||item.enabled===false||item.tagLinked||tags.has(item.name))continue;
        if(!bootstrap.loras.includes(item.name)||(hasSpeed&&tagSpeed(item.name)))continue;
        tags.set(item.name,tagText(item));
      }
    }
    const paragraph=Array.from(tags.values()).join(", ");
    const prefix=paragraph?paragraph+(plain?"\n"+plain:""):plain;
    if(prefix===state.fixedPrefix&&body===state.posPrompt&&suffix===state.fixedSuffix)return;
    state.fixedPrefix=prefix;
    state.fixedSuffix=suffix;
    state.posPrompt=body;
    redrawTags();
  }
  function commitPrefix(){
    if(!bootstrap)return;
    arrangeTags(false,true);
    saveState();
  }

  function tagSources(){
    return state.fixedEnabled?["fixedPrefix","posPrompt","fixedSuffix"]:["posPrompt"];
  }
  function tagSpeed(name){return accelerator(name);}
  function modelFamily(){return state.mode==="ckpt"?"":kind(state.unet);}
  function scanTags(){
    const tags=[];
    for(const field of tagSources()){
      const text=state[field]||"";
      for(const match of text.matchAll(tagPattern())){
        const start=match.index, end=start+match[0].length;
        if(/(?:^|[,，\n])[ \t]*⦸[^,，\n]*$/.test(text.slice(0,start)))continue;
        const name=resolveLoraName(match[1]);
        const strength=Number(match[2]??1),clip=match[3]===undefined?undefined:Number(match[3]);
        if(!name||!Number.isFinite(strength)||(clip!==undefined&&!Number.isFinite(clip)))continue;
        tags.push({field,start,end,name,raw:match[1],strength,clip});
      }
    }
    return tags;
  }
  function tagText(item,raw){
    const stem=short(item.name);
    const label=raw||(resolveLoraName(stem)===item.name?stem:item.name);
    return "<lora:"+label+":"+item.strength+(item.clipStrength==null?"":":"+item.clipStrength)+">";
  }
  function replaceTagText(tag,next){
    const text=state[tag.field];
    let {start,end}=tag;
    if(!next){
      const after=text.slice(end).match(/^[ \t]*[,，][ \t]*/);
      const before=text.slice(0,start).match(/[,，][ \t]*$/);
      if(after)end+=after[0].length;
      else if(before)start-=before[0].length;
      else if((start===0||text[start-1]==="\n")&&text[end]==="\n")end++;
      else if(end===text.length&&text[start-1]==="\n")start--;
    }
    state[tag.field]=text.slice(0,start)+next+text.slice(end);
  }
  function redrawTags(){
    for(const field of tagSources()){
      const input=$(field);
      if(input.value===state[field])continue;
      const tail=input.value.length-input.selectionEnd;
      input.value=state[field];
      if(document.activeElement===input){
        const cursor=Math.max(0,input.value.length-tail);
        input.setSelectionRange(cursor,cursor);
      }
    }
    updateEditor();
  }
  // Only write into the editor for an explicit panel action. Never replace
  // textarea contents while the user is composing a prompt.
  function writeTag(item,remove=false){
    const enabled=!remove&&item.enabled!==false;
    if(enabled&&!state.fixedEnabled){state.fixedEnabled=true;showToast("已启用固定词，LoRA 将写入前缀");}
    const tags=scanTags().filter(t=>t.name===item.name);
    if(tags.length)item.tagField=tags[tags.length-1].field;
    for(const tag of tags.reverse())replaceTagText(tag,enabled?tagText(item,tag.raw):"");
    if(enabled&&!tags.length){
      state.fixedPrefix+=(state.fixedPrefix?"\n":"")+tagText(item);
      item.tagField="fixedPrefix";
    }
    item.tagLinked=enabled;
    if(tags.length||enabled){arrangeTags(false,true);redrawTags();}
  }
  function syncSpeedText(add=false){
    const tags=scanTags().filter(t=>tagSpeed(t.name));
    const current=state.loras.find(l=>l.enabled!==false&&tagSpeed(l.name)===modelFamily()&&tagSpeed(l.name));
    if(!tags.length&&!add)return;
    for(const tag of tags.reverse())replaceTagText(tag,current?tagText(current):"");
    if(current){
      if(!tags.length)return writeTag(current);
      current.tagLinked=true;
      current.tagField=tags[0].field;
    }
    if(tags.length)redrawTags();
  }
  function setTagSpeed(name){
    rememberRecipe();
    if(!setupMoss(state.unet,name))return false;
    $("stepsRange").value=$("stepsVal").textContent=state.steps;
    $("cfgRange").value=state.cfg;
    $("cfgVal").textContent=Number(state.cfg).toFixed(1);
    $("samplerSelect").value=state.sampler;
    $("schedulerSelect").value=state.scheduler;
    renderDeck();
    return true;
  }
  let tagSnapshot,tagOwner,tagRows;
  function syncPromptRows(){
    if(!bootstrap)return;
    const snapshot=()=>JSON.stringify([state.mode,state.unet,state.fixedEnabled,...tagSources().map(k=>state[k])]);
    const adopt=tagOwner!==state||tagRows!==state.loras;
    if(!adopt&&tagSnapshot===snapshot())return;
    arrangeTags(adopt);
    const linked=new Map();
    let fast=null,changed=false;
    const tags=scanTags();
    const allowed=tags.length?new Set(availableLoras()):null;
    for(const t of tags){
      const family=tagSpeed(t.name);
      if(!family&&!allowed.has(t.name))continue;
      if(family){
        if(family===modelFamily())fast=t;
      }else linked.set(t.name,t);
    }
    const running=state.loras.find(l=>l.enabled!==false&&tagSpeed(l.name));
    const desired=fast&&fast.strength!==0?fast.name:"";
    if((fast||running?.tagLinked)&&(running?.name||"")!==desired){
      if(setTagSpeed(desired))changed=true;
    }
    if(fast&&desired&&state.loras.some(l=>l.name===desired&&l.enabled!==false))linked.set(desired,fast);
    const rows=new Map();
    for(const item of state.loras){
      if((item.tagLinked&&!linked.has(item.name))||rows.has(item.name)){changed=true;continue;}
      rows.set(item.name,item);
    }
    for(const [name,t] of linked){
      let item=rows.get(name);
      if(!item){item={name};rows.set(name,item);changed=true;}
      const enabled=t.strength!==0;
      if(item.enabled!==enabled||item.strength!==t.strength||item.clipStrength!==t.clip)changed=true;
      Object.assign(item,{enabled,strength:t.strength,tagLinked:true,tagField:t.field});
      if(t.clip===undefined)delete item.clipStrength;
      else item.clipStrength=t.clip;
    }
    if(changed)state.loras=[...rows.values()];
    tagOwner=state;tagSnapshot=snapshot();tagRows=state.loras;
    if(changed)renderLoras();
  }

  function resolveLoraName(rawName) {
    const all = bootstrap?.loras||[];
    const q = (rawName || "").trim();
    if (!q || !all.length) return null;
    const ql = q.toLowerCase();
    let hit = all.find((x) => x.toLowerCase() === ql);
    if (hit) return hit;
    const stripExt = (s) => s.replace(/\.(safetensors|ckpt|pt)$/i, "").toLowerCase();
    const baseOf = (s) => stripExt(s.split(/[\\/]/).pop());
    const qStem = baseOf(q);
    hit = all.find(x=>stripExt(x)===stripExt(q));
    if(hit)return hit;
    const candidates=all.filter(x=>baseOf(x)===qStem);
    if(candidates.length)return candidates.length===1?candidates[0]:null;
    return null;
  }

  function extractPromptLoras(text) {
    const found = [];
    const missing = [];
    const re = tagPattern();
    const cleanedRaw = (text || "").replace(re, (_, rawName, w1, w2) => {
      const matched = resolveLoraName(rawName);
      const strength = w1 !== undefined ? parseFloat(w1) : 1.0;
      const clipStr = w2 !== undefined ? parseFloat(w2) : strength;
      if (matched && (accelerator(matched)?matched===speed()?.name:availableLoras().includes(matched))) {
        if (!isNaN(strength) && strength !== 0) {
          found.push({ name: matched, strength, clipStrength: isNaN(clipStr) ? strength : clipStr });
        }
      } else {
        missing.push(rawName.trim());
      }
      return "";
    });
    const cleaned = cleanedRaw
      .replace(/^[ \t]*,[ \t]*/gm, "")
      .replace(/,[ \t]*,/g, ",")
      .replace(/[ \t]{2,}/g, " ")
      .trim();
    return { cleaned, found, missing };
  }

  // References only live in this tab. Queued jobs get their own image paths and roles.
  const mossRef = (() => {
    const refs=[];
    let enabled=false, busy=false, auto=false, replacing=-1, customBias=false, caps;
    const panel=$("crPanel"), open=$("crOpen");
    const isSft=()=>moss && kind(state.unet)==="sft";
    const current=()=>recentImages[currentIndex];
    const roles={
      identity:["仅身份 · 脸和发型","only for the character's identity, face, hair and eyes, ignoring clothing, pose, background and drawing style"],
      character:["角色 · 含服装","for the character and outfit, ignoring the drawing style and background"],
      style:["仅画风 · 线条和上色","only for linework, shading and drawing style, ignoring identity, clothes and composition"],
      outfit:["仅服装","only for the outfit, ignoring the character's face, hair, drawing style and background"],
      character_style:["角色与画风","for the character, outfit and drawing style, ignoring pose and background"]
    };
    const active=()=>!!(enabled && refs.length && caps?.ready && isSft());
    // The reference panel and main speed picker share one per-model recipe.
    function renderSpeed(){
      if(!isSft()||!bootstrap)return;
      const pick=$("crSpeed"),selected=speed()?.name||"";
      const options=speeds(state.unet);
      pick.replaceChildren();
      for(const name of ["",...options]){
        const saved=state.recipes?.[state.unet]?.[name||"standard"];
        const steps=name===selected?state.steps:saved?.steps??(four(name)?4:name?8:25);
        const option=new Option(speedName(name)+" · "+steps+" 步",name);
        option.title=name||"不使用加速 LoRA";
        pick.add(option);
      }
      pick.value=selected;
      pick.disabled=busy||!options.length;
      pick.title=selected||"不使用加速 LoRA";
      $("crSampling").textContent="SFT · CFG "+Number(state.cfg).toFixed(1)+" · "+state.sampler+" / "+state.scheduler;
    }
    function notice(text,error=false){
      $("crStatus").classList.toggle("error",error);
      $("crStatus").textContent=text;
    }
    function recommend(){
      $("crStrength").value=0.85;
      customBias=false;
      updateBias();
    }
    function updateBias(){
      const role=refs[0]?.role;
      if(!customBias)$("crBias").value=refs.length>1?0.45:auto?0.35:
        role==="style"||role==="outfit"?0.15:role==="character_style"?0.45:0.25;
      $("crValue").textContent=Number($("crStrength").value).toFixed(2);
      $("crBiasValue").textContent=Number($("crBias").value).toFixed(2);
    }
    function paint(){
      const on=active();
      open.classList.toggle("hidden",!isSft());
      open.setAttribute("aria-pressed",String(on));
      open.title=on?"MossRef · "+refs.length+" 张 · "+(auto?"自动":refs.map(r=>roles[r.role][0].split(" · ")[0]).join("、")):"角色与画风参考";
      open.setAttribute("aria-label",open.title);
      $("crMini").hidden=!on;
      $("crIcon").hidden=on;
      if(!on)$("crMini").removeAttribute("src");
      else if($("crMini").getAttribute("src")!==refs[0].url)$("crMini").src=refs[0].url;
      renderSpeed();
      $("crEnabled").checked=on;
      $("crEnabled").disabled=busy||!refs.length;
      $("crCurrent").disabled=busy||!current()||!caps?.ready;
      $("crDrop").disabled=busy||!caps?.ready;
      $("crActions").hidden=refs.length>=3;
      $("crCount").textContent=refs.length+" / 3";
      $("crClose").disabled=$("crDone").disabled=busy;
      $("crManual").disabled=$("crAuto").disabled=busy;
      $("crManual").setAttribute("aria-pressed",String(!auto));
      $("crAuto").setAttribute("aria-pressed",String(auto));
      $("crHint").textContent=!caps?.ready?"缺少 "+(caps?.missing?.join("、")||"MossRef v2")+"，请安装后重启 ComfyUI。":
        auto?"按提示词决定用途。可用 Picture 1、Picture 2、Picture 3 指定各图要保留的内容。":
        !refs.length?"最多 3 张，可多选。首图默认仅身份，第二张默认仅画风。":
        "按图号自动添加参考指令。最多两种用途，同类图片会排在一起。仅身份时建议用画风 LoRA 或提示词指定画风。";
      updateBias();
    }
    function makeButton(text,fn,description){
      const b=document.createElement("button");
      b.type="button";b.textContent=text;b.onclick=fn;b.disabled=busy;
      b.setAttribute("aria-label",description);
      return b;
    }
    function drawRows(){
      const list=$("crList");list.replaceChildren();
      refs.forEach((ref,i)=>{
        const label="图 "+(i+1);
        const row=document.createElement("div");row.className="cr-row";row.dataset.role=auto?"auto":ref.role;
        const pic=makeButton("",()=>choose(i),"替换"+label);
        pic.className="cr-pic";
        const thumb=document.createElement("img");thumb.src=ref.url;thumb.alt=label;thumb.draggable=false;
        const sub=document.createElement("small");sub.textContent="替换";pic.append(thumb,sub);
        const body=document.createElement("div");body.className="cr-details";
        const caption=document.createElement("div");caption.className="cr-caption";
        const title=document.createElement("b");title.textContent=label;caption.append(title);
        if(i)caption.append(makeButton("上移",()=>{
          const group=auto?[ref]:refs.filter(x=>x.role===ref.role);
          const from=refs.indexOf(group[0]);
          if(!auto && refs[i-1].role!==ref.role){
            refs.splice(from,group.length);refs.unshift(...group);
          }else [refs[i-1],refs[i]]=[refs[i],refs[i-1]];
          change();
        },"上移"+label+"，同类保持相邻"));
        caption.append(makeButton("移除",()=>{refs.splice(i,1);if(!refs.length)enabled=false;change();},"移除"+label));
        const select=document.createElement("select");select.setAttribute("aria-label",label+"的参考模式");
        if(auto)select.add(new Option("自动 · 根据提示词","auto"));
        else for(const [value,[text]] of Object.entries(roles))select.add(new Option(text,value));
        select.disabled=auto||busy;
        select.value=auto?"auto":ref.role;
        select.onchange=()=>{
          const proposed=refs.map(x=>x===ref?select.value:x.role);
          if(new Set(proposed).size>2){
            select.value=ref.role;
            notice("最多两种用途。可先合并另外两张的用途，或改用自动识别。",true);return;
          }
          ref.role=select.value;change();
        };
        body.append(caption,select);row.append(pic,body);list.append(row);
      });
    }
    function change(message="",error=false){
      if(!auto && refs.length===3 && refs[0].role===refs[2].role && refs[0].role!==refs[1].role){
        [refs[1],refs[2]]=[refs[2],refs[1]];
        message+=" 已将同用途的图片排在一起。";
      }
      notice(message,error);drawRows();paint();syncUIFromState();
    }
    function openPanel(){
      if(!isSft())return;
      if(!busy)notice("");
      drawRows();paint();
      if(!panel.open)panel.showModal();
    }
    function choose(index){
      replacing=index;
      $("crFile").multiple=index<0;
      $("crFile").click();
    }
    async function send(file){
      const ext={"image/jpeg":"jpg","image/png":"png","image/webp":"webp"}[file?.type];
      if(!ext)throw Error("请选择 PNG、JPG 或 WebP 图片");
      if(file.size>32*1024*1024)throw Error("单张图片请控制在 32 MB 以内");
      if(window.createImageBitmap){
        const bitmap=await createImageBitmap(file);bitmap.close();
      }
      const fd=new FormData();
      fd.append("image",file,"ref-"+(crypto.randomUUID?.()||Date.now())+"."+ext);
      fd.append("type","input");fd.append("subfolder","studio-mossref");
      const res=await fetch("/upload/image",{method:"POST",body:fd,signal:AbortSignal.timeout(90000)});
      if(!res.ok)throw Error("图片上传失败，请重试");
      const data=await res.json();
      if(!data.name||data.type!=="input")throw Error("未收到参考图文件名");
      return {path:[data.subfolder,data.name].filter(Boolean).join("/"),
        url:imageUrl({filename:data.name,subfolder:data.subfolder,type:"input"})};
    }
    async function upload(files,source,index=-1){
      if(busy||!caps?.ready||!isSft())return;
      const items=source?[source]:Array.from(files||[]);
      if(!items.length)return;
      if(items.length>(index>=0?1:3-refs.length)){
        notice("最多 3 张，请减少选择，或点缩略图替换。",true);return;
      }
      busy=true;paint();drawRows();
      let message="",failed=false;
      try{
        const additions=[];
        for(const item of items){
          notice("正在准备参考图 "+(additions.length+1)+" / "+items.length+"…");
          let file=item;
          if(source){
            const res=await fetch(imageUrl(source),{signal:AbortSignal.timeout(45000)});
            if(!res.ok)throw Error("当前图片已无法读取，请重新选择");
            file=await res.blob();
          }
          const result=await send(file);
          const previous=additions.at(-1)||refs.at(-1);
          const n=refs.length+additions.length;
          result.role=index>=0?refs[index].role:!n?"identity":n===1?"style":previous.role;
          additions.push(result);
        }
        if(index>=0)refs[index]=additions[0];
        else refs.push(...additions);
        enabled=true;
      }catch(e){
        failed=true;message=e.name==="Error"?e.message:"无法读取或上传图片，请重试";
      }finally{busy=false;change(message,failed);}
    }
    function init(){
      caps=bootstrap.mossref;
      $("crSpeed").onchange=e=>{
        switchProfile(true,state.unet,e.target.value);
        renderSpeed();
      };
      open.onclick=openPanel;
      $("crClose").onclick=$("crDone").onclick=()=>panel.close();
      panel.onclick=e=>{if(e.target===panel && !busy){
        const r=panel.getBoundingClientRect();
        if(e.clientY<r.top||e.clientY>r.bottom||e.clientX<r.left||e.clientX>r.right)panel.close();
      }};
      panel.onkeydown=e=>e.stopPropagation();
      panel.oncancel=e=>{if(busy)e.preventDefault();};
      $("crDrop").onclick=()=>choose(-1);
      $("crFile").onchange=e=>{
        const files=Array.from(e.target.files);e.target.value="";
        upload(files,null,replacing);replacing=-1;
      };
      $("crCurrent").onclick=()=>upload([],current());
      $("crEnabled").onchange=e=>{enabled=e.target.checked;change();};
      $("crStrength").oninput=updateBias;
      $("crBias").oninput=()=>{customBias=true;updateBias();};
      $("crReset").onclick=recommend;
      $("crManual").onclick=()=>{auto=false;change();};
      $("crAuto").onclick=()=>{auto=true;change();};
      panel.onpaste=e=>{
        e.stopPropagation();
        if(e.clipboardData?.files.length){e.preventDefault();upload(e.clipboardData.files);}
      };
      panel.ondragenter=panel.ondragover=e=>{
        e.stopPropagation();e.preventDefault();panel.classList.add("over");
      };
      panel.ondragleave=()=>panel.classList.remove("over");
      panel.ondrop=e=>{
        e.stopPropagation();e.preventDefault();panel.classList.remove("over");
        upload(e.dataTransfer.files);
      };
      paint();
    }
    function sync(){
      if(!caps){open.classList.add("hidden");return;}
      if(!isSft())enabled=false;
      paint();
    }
    function graph(prompt,seed,layers,batch){
      const g={};
      let next=0;
      function add(class_type,inputs){
        const id=String(++next);
        g[id]={class_type,inputs};
        return [id,0];
      }
      let model=add("UNETLoader",{unet_name:state.unet,weight_dtype:"default"});
      const clip=add("CLIPLoader",{clip_name:caps.clip,type:"moss_image",device:"default"});
      const vae=add("VAELoader",{vae_name:caps.vae});
      const guide=auto?"":refs.map((r,i)=>"Use Picture "+(i+1)+" "+roles[r.role][1]+".").join(" ");
      const text={clip,prompt:guide?guide+"\n\n"+prompt:prompt,edit_format:"ai-toolkit",image_strength:0.05};
      const inputs={model,vae,adapter:caps.adapter,cfg_reference:"positive",ref_edge:refs.length===1?768:512,
        ref_attn_bias:Number($("crBias").value),target_strength:Number($("crStrength").value)};
      refs.forEach((ref,i)=>{
        const image=add("LoadImage",{image:ref.path});
        const suffix=i?"_"+(i+1):"";
        inputs["reference_image"+suffix]=image;
        inputs["role"+suffix]=auto?"auto":ref.role;
        text["images.image_"+i]=image;
      });
      // MossRef supplies cached reference features. The text encoder must not receive a VAE.
      const positive=add("TextEncodeMOSSImageEdit",text);
      if(guide)g[positive[0]]._meta={studioGuide:guide};
      const negative=add("CLIPTextEncode",{clip,text:state.negPrompt||""});
      model=add("MossRefApply",{...inputs,positive});
      // Apply the selected SFT accelerator and style stack to denoising only.
      const selected=speed()?.name;
      for(const layer of layers){
        const family=accelerator(layer.name);
        if(layer.name===caps.legacy || (family && (family!=="sft" || layer.name!==selected)))continue;
        model=add("LoraLoaderModelOnly",{model,lora_name:layer.name,strength_model:layer.strength});
      }
      const latent=add("EmptyFlux2LatentImage",{width:+state.width||832,height:+state.height||1216,batch_size:batch});
      const samples=add("KSampler",{model,positive,negative,latent_image:latent,seed,steps:Number(state.steps),cfg:Number(state.cfg),
        sampler_name:state.sampler,scheduler:state.scheduler,denoise:1});
      const images=add("VAEDecode",{samples,vae});
      add("SaveImage",{images,filename_prefix:"MobileQuickGen"});
      return kj.apply(g);
    }
    return {init,sync,active,graph,openPanel,send,photos:()=>refs.slice(),busy:()=>busy};
  })();

  const kj = window.createStudioTools({
    state:()=>state, caps:()=>bootstrap?.kj, bridge:"QuickGenMossRefWeight",
    isMoss:()=>moss && !!kind(state.unet),
    editor:()=>$("posPrompt"),
    current:()=>recentImages[currentIndex],
    refs:mossRef.photos, send:mossRef.send, imageUrl,
  });

  function buildPromptGraph() {
    const seedVal =
      lockSeed && state.seed !== "" && !isNaN(Number(state.seed))
        ? Number(state.seed)
        : Math.floor(Math.random() * 2 ** 32);

    if (!lockSeed) {
      state.seed = String(seedVal);
      $("seedInput").value = state.seed;
      saveState();
    }

    const { cleaned: posClean, missing: missingLoras } = preparePositive();
    if (missingLoras.length) showToast("已跳过未安装或不兼容的 LoRA：" + missingLoras.join(", "), 3500);

    const loraMap = new Map();
    state.loras
      .filter((l) => l.enabled && l.name)
      .forEach((l) => loraMap.set(l.name, { name: l.name, strength: Number(l.strength), clipStrength: Number(l.clipStrength ?? l.strength) }));
    const activeLoras = Array.from(loraMap.values());
    if(mossRef.active())return mossRef.graph(posClean,seedVal,activeLoras,Number(state.batch)||1);
    const graph = {};
    let nextId = 1;
    const alloc = () => String(nextId++);

    let modelRef = null;
    let clipRef = null;
    let vaeRef = null;

    if (state.mode === "ckpt" && bootstrap && bootstrap.checkpoints.length) {
      const ckptId = alloc();
      graph[ckptId] = {
        class_type: "CheckpointLoaderSimple",
        inputs: { ckpt_name: state.ckpt },
      };
      modelRef = [ckptId, 0];
      clipRef = [ckptId, 1];
      vaeRef = [ckptId, 2];

      for (const lora of activeLoras) {
        const lid = alloc();
        graph[lid] = {
          class_type: "LoraLoader",
          inputs: {
            model: modelRef,
            clip: clipRef,
            lora_name: lora.name,
            strength_model: Number(lora.strength),
            strength_clip: Number(lora.clipStrength ?? lora.strength),
          },
        };
        modelRef = [lid, 0];
        clipRef = [lid, 1];
      }
    } else {
      const unetId = alloc();
      graph[unetId] = {
        class_type: "UNETLoader",
        inputs: { unet_name: state.unet, weight_dtype: "default" },
      };
      const clipId = alloc();
      graph[clipId] = {
        class_type: "CLIPLoader",
        inputs: {
          clip_name: state.clip,
          type: state.clipType || "stable_diffusion",
          device: "default",
        },
      };
      const vaeId = alloc();
      graph[vaeId] = {
        class_type: "VAELoader",
        inputs: { vae_name: state.vae },
      };

      modelRef = [unetId, 0];
      clipRef = [clipId, 0];
      vaeRef = [vaeId, 0];

      const useModelOnly = bootstrap ? bootstrap.has_lora_model_only !== false : true;
      for (const lora of activeLoras) {
        const lid = alloc();
        if (useModelOnly) {
          graph[lid] = {
            class_type: "LoraLoaderModelOnly",
            inputs: {
              model: modelRef,
              lora_name: lora.name,
              strength_model: Number(lora.strength),
            },
          };
          modelRef = [lid, 0];
        } else {
          graph[lid] = {
            class_type: "LoraLoader",
            inputs: {
              model: modelRef,
              clip: clipRef,
              lora_name: lora.name,
              strength_model: Number(lora.strength),
              strength_clip: Number(lora.clipStrength ?? lora.strength),
            },
          };
          modelRef = [lid, 0];
          clipRef = [lid, 1];
        }
      }
    }

    const posId = alloc();
    graph[posId] = {
      class_type: "CLIPTextEncode",
      inputs: { text: posClean, clip: clipRef },
    };

    const negId = alloc();
    graph[negId] = {
      class_type: "CLIPTextEncode",
      inputs: { text: state.negPrompt || "", clip: clipRef },
    };

    const latentId = alloc();
    graph[latentId] = {
      class_type: moss ? "EmptyFlux2LatentImage" : "EmptyLatentImage",
      inputs: {
        width: Number(state.width) || 832,
        height: Number(state.height) || 1216,
        batch_size: Number(state.batch) || 1,
      },
    };

    const samplerId = alloc();
    graph[samplerId] = {
      class_type: "KSampler",
      inputs: {
        model: modelRef,
        positive: [posId, 0],
        negative: [negId, 0],
        latent_image: [latentId, 0],
        seed: seedVal,
        steps: Number(state.steps) || 10,
        cfg: Number(state.cfg) || 1.0,
        sampler_name: state.sampler || "euler",
        scheduler: state.scheduler || "simple",
        denoise: 1.0,
      },
    };

    const decodeId = alloc();
    graph[decodeId] = {
      class_type: "VAEDecode",
      inputs: { samples: [samplerId, 0], vae: vaeRef },
    };

    const saveId = alloc();
    graph[saveId] = {
      class_type: "SaveImage",
      inputs: { filename_prefix: "MobileQuickGen", images: [decodeId, 0] },
    };

    return kj.apply(graph);
  }

  function updateHud(stageLabel, step, maxSteps, percent, indeterminate = false) {
    const elapsed = genStartTime ? ((Date.now() - genStartTime) / 1000).toFixed(1) : "0.0";
    const pct = Math.max(0, Math.min(100, Math.round(percent || 0)));
    const stepText = maxSteps > 0 ? ` ${step}/${maxSteps}` : "";
    $("hudStage").textContent = `${stageLabel || "处理中"}${stepText}`;
    $("hudMetric").textContent = `${pct}% · ${elapsed}s`;
    $("progressFill").style.width = `${pct}%`;
    const hudFill = $("hudFill");
    if (indeterminate && pct === 0) {
      hudFill.classList.add("indeterminate");
      hudFill.style.width = "38%";
    } else {
      hudFill.classList.remove("indeterminate");
      hudFill.style.width = `${pct}%`;
    }
    setStatus("busy", `${stageLabel}${stepText} (${pct}%)`);
  }

  function stopPollingTimers() {
    clearInterval(statusTimer);
    clearInterval(elapsedTimer);
    statusTimer = null;
    elapsedTimer = null;
  }

  function finishGeneration(newImages, errMsg = null) {
    if (!isGenerating && !activePromptId) return;
    stopPollingTimers();
    const totalSec = genStartTime ? ((Date.now() - genStartTime) / 1000).toFixed(1) : "";
    activePromptId = null;
    setGeneratingUI(false);

    if (errMsg) {
      setStatus("error", "执行报错");
      showToast("执行出错：" + errMsg, 4000);
      return;
    }

    setStatus("online", totalSec ? `完成 (${totalSec}s)` : "出图完成！");
    if (newImages && newImages.length) {
      const first = newImages[0];
      recentImages = newImages.concat(
        recentImages.filter((x) => !newImages.some((n) => n.filename === x.filename && (n.subfolder || "") === (x.subfolder || "")))
      );
      currentIndex = 0;
      renderMainImage();
      showToast(`出图完成！耗时 ${totalSec || "-"}s`);
    } else {
      refreshRecent(true);
    }
  }

  async function pollStatusOnce() {
    if (!isGenerating) return;
    try {
      const qs = activePromptId ? `?prompt_id=${encodeURIComponent(activePromptId)}` : "";
      const res = await fetch("/mobile/api/status" + qs, { cache: "no-store" });
      if (!res.ok) return;
      const st = await res.json();

      if (activePromptId && st.prompt_done) {
        if (st.prompt_status === "error") {
          finishGeneration(null, st.error || "后端执行报错");
        } else {
          finishGeneration(st.prompt_images || []);
        }
        return;
      }

      if (!st.running && st.queue_running === 0 && st.queue_pending === 0 && genStartTime && (Date.now() - genStartTime) > 1500) {
        await refreshRecent(true);
        finishGeneration(null);
        return;
      }

      if (st.queue_pos && st.queue_pos > 0) {
        updateHud(`排队中 (前有 ${st.queue_pos} 个)`, 0, 0, 0, true);
      } else {
        const indet = st.phase === "loading" || st.phase === "encoding" || (st.max_steps === 0 && st.percent === 0);
        updateHud(st.stage_label || "处理中", st.step || 0, st.max_steps || 0, st.percent || 0, indet);
      }
    } catch (_) {}
  }

  function startPollingTimers() {
    stopPollingTimers();
    statusTimer = setInterval(pollStatusOnce, 450);
    elapsedTimer = setInterval(() => {
      if (!isGenerating || !genStartTime) return;
      const curText = $("hudMetric").textContent;
      const pctPart = curText.split("·")[0].trim();
      const elapsed = ((Date.now() - genStartTime) / 1000).toFixed(1);
      $("hudMetric").textContent = `${pctPart} · ${elapsed}s`;
    }, 200);
  }

  function setGeneratingUI(running) {
    isGenerating = running;
    const btn = $("btnGenerate");
    btn.classList.toggle("running", running);
    $("genIcon").setAttribute("href", running ? "#i-stop" : "#i-spark");
    $("btnPasteGen").disabled = running;
    $("genLabel").textContent = running ? "停止" : "生图";
    $("progressWrap").classList.toggle("hidden", !running);
    $("progressHud").classList.toggle("hidden", !running);
    if (!running) {
      $("progressFill").style.width = "0%";
      $("hudFill").style.width = "0%";
      $("hudFill").classList.remove("indeterminate");
      $("livePreview").classList.add("hidden");
    }
  }

  async function triggerGenerate() {
    if (isGenerating) {
      try {
        await fetch("/interrupt", { method: "POST" });
        showToast("已发送停止信号");
      } catch (_) {}
      return;
    }

    if (!bootstrap) {
      showToast("模型列表还没加载完");
      return;
    }

    if(mossRef.busy())return showToast("请等参考图上传完成");
    const issue=kj.problem();
    if(issue)return showToast(issue);
    const absent=missing(state);
    if (absent.length) {
      showToast("缺少组件，请检查配置 · " + absent.map(short).join("、"), 5000);
      return;
    }
    const promptGraph = buildPromptGraph();
    activePromptId = null;
    genStartTime = Date.now();
    setGeneratingUI(true);
    updateHud("提交任务中", 0, 0, 0, true);

    try {
      const res = await fetch("/prompt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: promptGraph, client_id: clientId }),
      });
      const data = await res.json();
      if (!res.ok || data.error || (data.node_errors && Object.keys(data.node_errors).length)) {
        stopPollingTimers();
        setGeneratingUI(false);
        setStatus("error", "参数或节点有误");
        showToast("提交失败：" + (data.error?.message || "请检查底模/LoRA设置"), 3500);
        return;
      }
      activePromptId = data.prompt_id || null;
      toggleSheet(null);
      updateHud("准备模型中", 0, 0, 0, true);
      startPollingTimers();
      setTimeout(pollStatusOnce, 250);
    } catch (e) {
      stopPollingTimers();
      setGeneratingUI(false);
      setStatus("error", "网络提交失败");
      showToast("网络提交失败");
    }
  }

  const editorFields = ["posPrompt", "fixedPrefix", "fixedSuffix", "negPrompt"];
  const hasFixed = () => !!(state.fixedPrefix.trim() || state.fixedSuffix.trim());

  // Compare complete tags only. Don't split weighted groups, LoRA tags or escaped commas.
  function tagParts(text) {
    const parts = [];
    let start = 0;
    let depth = 0;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (c === "\\") { i++; continue; }
      if ("([{<".includes(c)) depth++;
      if (")]}>".includes(c)) depth = Math.max(0, depth - 1);
      if (!depth && /[,，\r\n]/.test(c)) {
        parts.push({ value: text.slice(start, i), sep: c });
        start = i + 1;
      }
    }
    parts.push({ value: text.slice(start), sep: "" });
    return parts;
  }

  function joinPrompt(a, b) {
    a = a.trim();
    b = b.trim();
    if (!a || !b) return a || b;
    if (/[,，]$/.test(a) || /^[,，]/.test(b)) return a + " " + b;
    return a + (moss || /[.!?。！？]$/.test(a) ? "\n" : ", ") + b;
  }

  function preparePositive() {
    const body = state.posPrompt.trim();
    if (!state.fixedEnabled || !hasFixed()) return extractPromptLoras(body);
    const key = s => s.trim().toLowerCase().replace(/\s+/g, " ");
    const seen = new Set(tagParts(body).map(part => key(part.value)).filter(Boolean));
    function uniqueFixed(text) {
      const raw = text.trim().replace(/[,，]+$/, "").trim();
      if (!raw) return "";
      // Keep punctuation and repetitions inside each original block intact.
      const parts = tagParts(raw);
      const keep = parts.filter(part => !seen.has(key(part.value)));
      for (const part of keep) if (part.value.trim()) seen.add(key(part.value));
      if (parts.length === keep.length) return raw;
      return keep.map(part => part.value + part.sep).join("").trim().replace(/^[,，\s]+|[,，\s]+$/g, "");
    }
    const before = uniqueFixed(state.fixedPrefix);
    const after = uniqueFixed(state.fixedSuffix);
    return extractPromptLoras(joinPrompt(joinPrompt(before, body), after));
  }

  function showEditorPage(page) {
    editorPage = page;
    hideAutocomplete();
    document.querySelectorAll("[data-page]").forEach(btn => {
      const selected = btn.dataset.page === page;
      btn.setAttribute("aria-pressed", String(selected));
      $(btn.getAttribute("aria-controls")).classList.toggle("hidden", !selected);
    });
    $("editorScroll").scrollTop = 0;
    updateEditor();
  }

  function updateEditor() {
    $("positivePeek").textContent=state.posPrompt.trim().slice(0,64)||"描述画面";
    $("negativePeek").textContent=state.negPrompt.trim().slice(0,40)||"未设置";
    const present = hasFixed();
    const enabled = present && state.fixedEnabled;
    const parts = [state.fixedPrefix.trim(), state.fixedSuffix.trim()].filter(Boolean);
    $("pinTitle").textContent = !present ? "设置固定词" : enabled ? "固定词已启用" : "固定词已暂停";
    $("pinSummary").textContent = editorPage === "main" && present
      ? parts.join("  ·  ") : "生图和粘贴生图共用，正文保持独立";
    $("pinStrip").classList.toggle("active", enabled);
    $("openFixed").disabled = editorPage === "fixed";
    $("fixedSwitch").setAttribute("aria-checked", String(enabled));
    $("fixedSwitch").classList.toggle("hidden", !present);
    $("pinDot").classList.toggle("hidden", !enabled);
    $("savePair").disabled = !present;
    $("pinSelection").disabled = !state.posPrompt.trim();
    document.querySelectorAll("[data-clear]").forEach(btn => {
      btn.disabled = !state[btn.dataset.clear];
    });
    if (editorPage === "preview") {
      const result = preparePositive();
      $("promptResult").value = result.cleaned;
      $("copyPrompt").disabled = !result.cleaned;
      $("previewNegWrap").classList.toggle("hidden", !state.negPrompt.trim());
      $("previewNeg").value = state.negPrompt;
      const notes = [];
      if (result.found.length) notes.push("已同步到面板的 LoRA · " + result.found.map(l => l.name + " × " + l.strength).join("、"));
      if (result.missing.length) notes.push("未匹配，已跳过 " + result.missing.join("、"));
      $("loraInfo").textContent = notes.join("\n");
    }
  }

  function syncEditor() {
    for (const id of editorFields) $(id).value = state[id];
    $("promptProfile").textContent = moss ? "MOSS · "+(labels[kind(state.unet)]||"") : state.mode === "ckpt" ? "Checkpoint" :
      /anima/i.test(state.unet) ? "Anima" : "分体模型";
    $("pairForm").classList.add("hidden");
    $("pairName").value = "";
    hideAutocomplete();
    updateSelectionLabel();
    renderPairs();
    syncPasteMode();
    updateEditor();
  }

  function syncPasteMode() {
    document.querySelectorAll("[data-paste]").forEach(btn =>
      btn.setAttribute("aria-pressed", String(btn.dataset.paste === state.pasteMode)));
  }

  // Undo only while the affected fields still contain this exact edit.
  function editFields(values, notice) {
    const original = state;
    const previous = {};
    const fields=new Set([...Object.keys(values),"fixedEnabled","fixedPrefix","fixedSuffix","posPrompt"]);
    for (const id of fields) previous[id]=state[id];
    Object.assign(state, values);
    syncEditor();
    saveState();
    const after=Array.from(fields,id=>[id,state[id]]);
    if (notice && !storageWarning) showToast(notice, 4600, () => {
      if (state !== original || after.some(([id,value])=>state[id]!==value)) {
        showToast("内容已经改变，已保留最新编辑");
        return;
      }
      editFields(previous);
    });
  }

  function renderPairs() {
    const root = $("savedPairs");
    root.replaceChildren();
    for (const pair of state.pairs) {
      const row = document.createElement("div");
      row.className = "pair-row";
      const use = document.createElement("button");
      use.className = "use-pair";
      const label = document.createElement("strong");
      label.textContent = pair.name;
      const sample = document.createElement("span");
      sample.textContent = [pair.prefix, pair.suffix].filter(Boolean).join(" · ");
      use.append(label, sample);
      use.onclick = () => editFields({ fixedPrefix: pair.prefix, fixedSuffix: pair.suffix, fixedEnabled: true }, "已套用 " + pair.name);
      const del = document.createElement("button");
      del.className = "text-btn muted";
      del.textContent = "删除";
      del.setAttribute("aria-label", "删除组合 " + pair.name);
      del.onclick = () => editFields({ pairs: state.pairs.filter(x => x !== pair) }, "已删除组合");
      row.append(use, del);
      root.append(row);
    }
    if (!state.pairs.length) root.textContent = "保存一组前后缀，下次点一下就能套用。";
  }

  function updateSelectionLabel() {
    const ta = $("posPrompt");
    $("pinSelectionLabel").textContent = ta.selectionStart !== ta.selectionEnd ? "固定选中" : "固定整段";
  }

  function pinSelection() {
    const ta = $("posPrompt");
    const some = ta.selectionStart !== ta.selectionEnd;
    const from = some ? ta.selectionStart : 0;
    const to = some ? ta.selectionEnd : ta.value.length;
    const part = ta.value.slice(from, to).trim().replace(/^[,，\s]+|[,，\s]+$/g, "");
    if (!part) return;
    const left = ta.value.slice(0, from);
    let right = ta.value.slice(to);
    if (!left.trim() || /[,，]\s*$/.test(left)) right = right.replace(/^\s*[,，]\s*/, "");
    if (/[ \t]$/.test(left)) right = right.replace(/^[ \t]+/, "");
    const rest = right.trim() ? left + right : left.replace(/[,，\s]+$/, "");
    editFields({ posPrompt: rest.trim(), fixedPrefix: joinPrompt(state.fixedPrefix, part), fixedEnabled: true }, "已移到固定前缀");
  }

  function applyPastedText(rawText) {
    const incoming = (rawText || "").trim();
    if (!incoming) return false;
    const append = state.pasteMode === "append";
    editFields({ posPrompt: append ? joinPrompt(state.posPrompt, incoming) : incoming },
      append ? "已追加到正文" : "已替换正文");
    return true;
  }

  function finishPaste(text, generate) {
    if (generate && isGenerating) return false;
    if (!applyPastedText(text)) return false;
    closePasteModal();
    if (generate) triggerGenerate();
    return true;
  }

  async function requestPaste(generate) {
    if (clipboardBusy || (generate && isGenerating)) return;
    const profile = state;
    clipboardBusy = true;
    let text;
    try { text = await navigator.clipboard?.readText(); }
    catch (_) { /* Use the native paste sheet below. */ }
    finally { clipboardBusy = false; }
    if (profile !== state || (generate && isGenerating)) return;
    if (text?.trim() && finishPaste(text, generate)) return;
    pasteGenerates = generate;
    const action = state.pasteMode === "append" ? "追加" : "替换";
    $("pasteTitle").textContent = action + "正文" + (generate ? "并立即生图" : "");
    $("btnPasteConfirm").textContent = generate ? "粘贴并生图" : "粘贴到正文";
    $("pasteFallbackBox").value = "";
    $("pasteModal").classList.remove("hidden");
    $("pasteFallbackBox").focus();
  }

  function closePasteModal() {
    $("pasteFallbackBox").blur();
    $("pasteModal").classList.add("hidden");
  }

  function connectWS() {
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    ws = new WebSocket(`${proto}//${location.host}/ws?client_id=${encodeURIComponent(clientId)}`);
    ws.binaryType = "arraybuffer";

    ws.onopen = () => {
      if (!isGenerating) setStatus("online", "已连接 · 就绪");
    };
    ws.onclose = () => {
      setStatus("error", "连接断开，重连中...");
      setTimeout(connectWS, 2500);
    };
    ws.onmessage = (ev) => {
      if (typeof ev.data !== "string") {
        // Binary latent preview (8-byte header)
        if (ev.data.byteLength > 8 && isGenerating) {
          const view = new DataView(ev.data);
          const type = view.getUint32(0);
          if (type === 1 || type === 2) {
            const fmt = view.getUint32(4) === 2 ? "image/png" : "image/jpeg";
            const blob = new Blob([ev.data.slice(8)], { type: fmt });
            const url = URL.createObjectURL(blob);
            const lp = $("livePreview");
            if (lp._oldUrl) URL.revokeObjectURL(lp._oldUrl);
            lp._oldUrl = url;
            lp.src = url;
            lp.classList.remove("hidden");
          }
        }
        return;
      }

      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch (_) {
        return;
      }

      if (msg.type === "progress" && msg.data) {
        const { value, max } = msg.data;
        const pct = max ? Math.round((value / max) * 100) : 0;
        if (isGenerating) updateHud("采样生成中", value, max, pct, false);
      } else if (msg.type === "progress_state" && msg.data && msg.data.nodes && isGenerating) {
        for (const nd of Object.values(msg.data.nodes)) {
          if (nd && nd.state === "running" && nd.max > 0) {
            const pct = Math.round((nd.value / nd.max) * 100);
            updateHud("采样生成中", nd.value, nd.max, pct, false);
            break;
          }
        }
      } else if (msg.type === "executing" && msg.data) {
        if (msg.data.node === null && isGenerating) {
          finishGeneration(null);
        }
      } else if (msg.type === "executed" && msg.data && msg.data.output && msg.data.output.images) {
        const imgs = msg.data.output.images;
        if (imgs.length) {
          finishGeneration(imgs);
        }
      } else if (msg.type === "execution_success" && isGenerating) {
        finishGeneration(null);
      } else if (msg.type === "execution_interrupted" && isGenerating) {
        stopPollingTimers();
        activePromptId = null;
        setGeneratingUI(false);
        setStatus("online", "已停止");
      } else if (msg.type === "execution_error") {
        finishGeneration(null, msg.data?.exception_message || "请检查参数");
      }
    };
  }

  async function loadAutocomplete() {
    if (!bootstrap || !bootstrap.has_autocomplete) return;
    try {
      const res = await fetch("/pysssss/autocomplete");
      if (!res.ok) return;
      const text = await res.text();
      acEntries = text
        .split(/\r?\n/)
        .slice(0, 35000)
        .map((line) => {
          const cols = line.split(",");
          const tag = (cols[0] || "").trim();
          const label = cols[1] && !/^\d+$/.test(cols[1].trim()) ? cols[1].trim() : tag;
          return { tag, label, lower: (tag + " " + label).toLowerCase() };
        })
        .filter((x) => x.tag);
    } catch (_) {}
  }

  function hideAutocomplete() {
    $("acBar").classList.add("hidden");
  }

  function updateAutocomplete(ta) {
    const bar = $("acBar");
    const pos = ta.selectionStart;
    const prior = ta.value;
    if (ta.nextElementSibling !== bar) ta.after(bar);
    const before = ta.value.slice(0, pos);
    const segRaw = before.split(/[,，\n]/).pop().trim();
    const seg = segRaw.toLowerCase();

    const loraMatch = segRaw.match(/^<l(?:o(?:r(?:a(?::([^>]*))?)?)?)?$/i);
    let matches = [];
    if (loraMatch && bootstrap && bootstrap.loras && bootstrap.loras.length) {
      const kw = (loraMatch[1] || "").trim().toLowerCase();
      matches = availableLoras()
        .filter((n) => !kw || n.toLowerCase().includes(kw))
        .slice(0, 12)
        .map((n) => {
          const stem = n.replace(/\.(safetensors|ckpt|pt)$/i, "").split(/[\\/]/).pop();
          return { tag: `<lora:${stem}:0.9>`, label: `LoRA: ${stem}` };
        });
    } else if (acEntries.length && seg.length >= 2) {
      matches = acEntries.filter((e) => e.lower.includes(seg)).slice(0, 12);
    }

    if (!matches.length) {
      bar.classList.add("hidden");
      return;
    }
    bar.innerHTML = "";
    matches.forEach((m) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ac-item";
      btn.textContent = m.label;
      btn.onpointerdown = e => e.preventDefault();
      btn.onclick = () => {
        if (prior !== ta.value) return hideAutocomplete();
        const escapeTagParens = (t) => (!t || t.startsWith("<lora:")) ? t : t.replace(/\\([()])/g, "$1").replace(/([()])/g, "\\$1");
        const safeTag = escapeTagParens(m.tag);
        const prefix = before.slice(0, before.length - before.split(/[,，\n]/).pop().length);
        const after = ta.value.slice(pos);
        const sep = prefix && !prefix.endsWith(" ") && !prefix.endsWith(",") ? " " : "";
        const cleanAfter = after.replace(/^[ \t]*,?[ \t]*/, "");
        const insert = ta.id==="posPrompt"&&/^<lora:/i.test(safeTag)?safeTag:(cleanAfter.startsWith("\n") || cleanAfter.startsWith("\r\n") ? safeTag + "," : safeTag + ", ");
        const nextVal = prefix + sep + insert + cleanAfter;
        ta.value = nextVal;
        state[ta.id] = nextVal;
        updateEditor();
        saveState();
        bar.classList.add("hidden");
        ta.focus();
        const caret = Math.max(0,ta.value.length - cleanAfter.length);
        ta.setSelectionRange(caret, caret);
      };
      bar.appendChild(btn);
    });
    bar.classList.remove("hidden");
  }

  function bindEvents() {
    $("btnPromptSheet").onclick = () => toggleSheet("sheetPrompt");
    $("btnParamsSheet").onclick = () => toggleSheet("sheetParams");
    $("sheetBackdrop").onclick = () => toggleSheet(null);
    document.querySelectorAll("[data-close]").forEach((el) => {
      el.onclick = () => toggleSheet(null);
    });

    $("btnPasteGen").onclick = () => requestPaste(true);
    $("btnGenerate").onclick = triggerGenerate;
    $("btnRefresh").onclick = () => refreshRecent(true);

    $("btnSaveImg").onclick = () => {
      if (!recentImages.length) return showToast("还没有可保存的图片");
      const cur = recentImages[currentIndex];
      const a = document.createElement("a");
      a.href = imageUrl(cur);
      a.download = cur.filename;
      a.click();
    };

    $("btnGallery").onclick = () => {
      const grid = $("galleryGrid");
      grid.innerHTML = "";
      recentImages.forEach((item, idx) => {
        const im = document.createElement("img");
        im.className = "gallery-item";
        im.src = imageUrl(item);
        im.loading = "lazy";
        im.onclick = () => {
          currentIndex = idx;
          renderMainImage();
          $("galleryModal").classList.add("hidden");
        };
        grid.appendChild(im);
      });
      $("galleryModal").classList.remove("hidden");
    };
    $("btnCloseGallery").onclick = () => $("galleryModal").classList.add("hidden");

    $("mainImage").onclick = () => {
      if (!recentImages.length) return;
      $("lightboxImg").src = imageUrl(recentImages[currentIndex]);
      $("lightbox").classList.remove("hidden");
    };
    $("btnLightboxClose").onclick = () => $("lightbox").classList.add("hidden");
    $("btnLightboxSave").onclick = () => $("btnSaveImg").click();

    // Swipe Left/Right on Main Image
    const wrap = $("imageWrap");
    wrap.addEventListener("touchstart", (e) => {
      if (e.touches.length === 1) touchStartX = e.touches[0].clientX;
    }, { passive: true });
    wrap.addEventListener("touchend", (e) => {
      if (!recentImages.length || e.changedTouches.length !== 1) return;
      const dx = e.changedTouches[0].clientX - touchStartX;
      if (Math.abs(dx) > 48) {
        if (dx < 0 && currentIndex < recentImages.length - 1) currentIndex += 1;
        else if (dx > 0 && currentIndex > 0) currentIndex -= 1;
        renderMainImage();
      }
    }, { passive: true });

    document.querySelectorAll("[data-page]").forEach(btn => {
      btn.onclick = () => showEditorPage(btn.dataset.page);
    });
    $("openFixed").onclick = () => showEditorPage("fixed");
    $("fixedSwitch").onclick = () => {
      state.fixedEnabled = !state.fixedEnabled;
      updateEditor();
      saveState();
    };
    for (const id of editorFields) {
      const input = $(id);
      input.oninput = e => {
        const wasEmpty = !hasFixed();
        state[id] = input.value;
        if (wasEmpty && hasFixed()) state.fixedEnabled = true;
        updateEditor();
        if(!e.isComposing)saveState();
        if (!e.isComposing && id !== "negPrompt") updateAutocomplete(input);
        else hideAutocomplete();
      };
      input.oncompositionend=()=>{state[id]=input.value;saveState();updateEditor();};
      input.onfocus = hideAutocomplete;
      input.onblur = () => {
        if(id==="fixedPrefix")commitPrefix();
        // Leave time for a suggestion tap on touch keyboards.
        setTimeout(() => {
          if ($("acBar").previousElementSibling === input && document.activeElement !== input) hideAutocomplete();
        }, 160);
      };
    }
    document.querySelectorAll("[data-clear]").forEach(btn => {
      btn.onclick = () => editFields({ [btn.dataset.clear]: "" }, "已清空");
    });
    document.querySelectorAll("[data-paste]").forEach(btn => {
      btn.onclick = () => {
        state.pasteMode = btn.dataset.paste;
        syncPasteMode();
        saveState();
        showToast(state.pasteMode === "append" ? "两个粘贴按钮都会追加正文" : "两个粘贴按钮都会替换正文");
      };
    });
    $("btnPasteToPos").onclick = () => requestPaste(false);
    $("btnResetNeg").onclick = () => editFields({ negPrompt: moss ? "" : DEFAULT_NEG }, "已恢复默认负面提示词");
    $("btnToggleNeg").onclick = () => {
      const hidden = $("negBody").classList.toggle("hidden");
      $("btnToggleNeg").setAttribute("aria-expanded", String(!hidden));
      $("negArrow").textContent = hidden ? "展开 ▾" : "收起 ▴";
      if (!hidden) $("negBody").scrollIntoView({ block: "nearest" });
    };
    $("posPrompt").onselect = updateSelectionLabel;
    $("posPrompt").onselectionchange = updateSelectionLabel;
    $("posPrompt").onclick = updateSelectionLabel;
    $("pinSelection").onpointerdown = e => e.preventDefault();
    $("pinSelection").onclick = pinSelection;
    $("savePair").onclick = () => {
      $("pairForm").classList.remove("hidden");
      $("pairName").focus();
    };
    $("cancelPair").onclick = () => $("pairForm").classList.add("hidden");
    $("pairForm").onsubmit = e => {
      e.preventDefault();
      const name = $("pairName").value.trim();
      if (!name || !hasFixed()) return showToast("请填写名称和固定词");
      if (state.pairs.some(x => x.name === name)) return showToast("这个名字已经用过了");
      const pair = { name, prefix: state.fixedPrefix, suffix: state.fixedSuffix };
      editFields({ pairs: [pair, ...state.pairs] }, "已保存组合");
    };
    $("copyPrompt").onclick = async () => {
      const result = $("promptResult");
      try {
        await navigator.clipboard.writeText(result.value);
        showToast("已复制正面提示词");
      } catch (_) {
        result.focus();
        result.select();
        showToast("请长按选中的文字复制");
      }
    };

    // Params Sheet Inputs
    bindDeck();
    document.querySelectorAll("#resPresets .preset-btn").forEach((btn) => {
      btn.onclick = () => {
        state.width = Number(btn.dataset.w);
        state.height = Number(btn.dataset.h);
        saveState();
        syncUIFromState();
      };
    });
    $("btnSwapRes").onclick = () => {
      const tmp = state.width;
      state.width = state.height;
      state.height = tmp;
      saveState();
      syncUIFromState();
    };
    $("widthInput").onchange = (e) => {
      state.width = Number(e.target.value) || 832;
      saveState();
      syncUIFromState();
    };
    $("heightInput").onchange = (e) => {
      state.height = Number(e.target.value) || 1216;
      saveState();
      syncUIFromState();
    };
    $("stepsRange").oninput = (e) => {
      state.steps = Number(e.target.value);
      $("stepsVal").textContent = String(state.steps);updateDeck();
      saveState();
    };
    $("cfgRange").oninput = (e) => {
      state.cfg = parseFloat(e.target.value);
      $("cfgVal").textContent = state.cfg.toFixed(1);updateDeck();
      saveState();
    };
    $("samplerSelect").onchange = (e) => { state.sampler = e.target.value; saveState(); };
    $("schedulerSelect").onchange = (e) => { state.scheduler = e.target.value; saveState(); };
    $("batchSelect").onchange = (e) => { state.batch = Number(e.target.value); saveState(); };
    $("seedInput").onchange = (e) => {
      state.seed = e.target.value;
      lockSeed = !!state.seed;
      $("btnLockSeed").textContent = lockSeed ? "🔒" : "🎲";
      saveState();
    };
    $("btnLockSeed").onclick = () => {
      lockSeed = !lockSeed;
      $("btnLockSeed").textContent = lockSeed ? "🔒" : "🎲";
      showToast(lockSeed ? "已锁定当前种子" : "已切回随机种子");
    };

    $("btnToggleModel").onclick = () => {
      const body = $("modelBody");
      const hidden = body.classList.toggle("hidden");
      $("modelArrow").textContent = hidden ? "展开 ▾" : "收起 ▴";
    };
    $("tabSplit").onclick = () => { state.mode = "split"; saveState(); syncUIFromState(); };
    $("tabCkpt").onclick = () => { state.mode = "ckpt"; saveState(); syncUIFromState(); };
    $("unetSelect").onchange = (e) => {
      const name = e.target.value;
      if (kind(name) || moss) return switchProfile(!!kind(name), name);
      state.unet = name;
      saveState();renderDeck();
    };
    $("clipSelect").onchange = (e) => { state.clip = e.target.value; saveState(); };
    $("clipTypeSelect").onchange = (e) => { state.clipType = e.target.value; saveState(); };
    $("vaeSelect").onchange = (e) => { state.vae = e.target.value; saveState(); };
    $("ckptSelect").onchange = (e) => { state.ckpt = e.target.value; saveState();renderDeck(); };

    // The native paste event and the confirmation button share one submission path.
    $("pasteFallbackBox").addEventListener("paste", e => {
      const text = e.clipboardData?.getData("text/plain");
      if (text?.trim() && !$("pasteFallbackBox").value.trim()) {
        e.preventDefault();
        finishPaste(text, pasteGenerates);
      }
    });
    $("btnPasteConfirm").onclick = () => {
      if (!finishPaste($("pasteFallbackBox").value, pasteGenerates)) showToast("请先粘贴正文");
    };
    $("btnPasteCancel").onclick = closePasteModal;
    document.addEventListener("keydown", e => {
      if (e.key !== "Escape") return;
      if (!$("pasteModal").classList.contains("hidden")) closePasteModal();
      else if (activeSheet) toggleSheet(null);
      else setPreviewOverlay();
    });
  }

  async function init() {
    // Some mobile keyboards shrink only the visual viewport, leaving fixed controls behind them.
    const viewport = window.visualViewport;
    if (viewport) {
      const fitKeyboard = () => {
        const gap = viewport.scale === 1 ? window.innerHeight - viewport.height - viewport.offsetTop : 0;
        document.documentElement.style.setProperty("--keyboard", Math.max(0, Math.round(gap)) + "px");
      };
      viewport.addEventListener("resize", fitKeyboard);
      viewport.addEventListener("scroll", fitKeyboard);
      fitKeyboard();
    }
    bindEvents();
    syncEditor();
    connectWS();
    try {
      const res = await fetch("/mobile/api/bootstrap");
      bootstrap = await res.json();
      mossRef.init();
      kj.sync();
      initDefaultsFromBootstrap();
      syncUIFromState();
      loadAutocomplete();
    } catch (e) {
      setStatus("error", "初始化失败");
      showToast("无法读取 ComfyUI 模型列表");
    }
    await refreshRecent(true);
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      if (!ws || ws.readyState > 1) connectWS();
      if(activeSheet==="sheetMix")pullMix();
      if (isGenerating) pollStatusOnce();
      else refreshRecent(false);
    }
  });

  init();
})();

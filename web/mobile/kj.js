// Shared by the standalone desktop and mobile pages. Do not register on Comfy's canvas.
(() => {
  if (!document.getElementById("kjPanel")) return;
  window.createStudioTools = ({state, caps, isMoss, storageId, editor, current, imageUrl}) => {
    const $ = id => document.getElementById(id);
    const panel = $("kjPanel"), open = $("kjOpen"), board = $("kjBoard");
    const names = {weight:"MossImagePromptWeight",layout:"MossImagePromptBuilderKJ",color:"ColorMatchV2"};
    const labels = {character:"人物",object:"物体",text:"文字"};
    const switches = {weight:$("kjWeight"), layout:$("kjLayout"), color:$("kjColor")};
    const available = key => !!caps()?.[names[key]] && (key === "color" || isMoss());
    const hasWeight = s => /\(([^():]+):(-?\d*\.?\d+)\)/.test(s);
    const size = () => [+state().width || 832,+state().height || 1216];
    const clamp = (v, lo=0, hi=1) => Math.max(lo,Math.min(hi,v));
    const key = "kjTools.1." + storageId;
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(key)) || {}; } catch {}
    const boxes = Array.isArray(saved.boxes) ? saved.boxes : [];
    // Empty layouts must bypass both validation and graph construction, even on form restore.
    const canEnable = key => available(key) && (key !== "layout" || boxes.length > 0);
    const active = key => canEnable(key) && switches[key].checked;
    let selected = boxes.length-1, drag = null, tab = "weight", photo = null, busy = false, selection;
    switches.weight.checked = saved.weight !== false;
    switches.layout.checked = !!saved.layout && boxes.length > 0;
    $("kjGain").value = saved.gain ?? 1;
    $("kjMix").value = saved.mix ?? .35;
    $("kjMethod").value = saved.method || "mkl";
    function save() {
      try {
        localStorage.setItem(key,JSON.stringify({boxes,layout:boxes.length > 0 && switches.layout.checked,
          weight:switches.weight.checked,gain:$("kjGain").value,mix:$("kjMix").value,method:$("kjMethod").value}));
      } catch {}
      sync();
    }
    function message(text="") {
      $("kjMessage").textContent = text;
      $("kjMessage").hidden = !text;
    }
    function sync() {
      if (!boxes.length) switches.layout.checked = false;
      const on = active("layout") || active("color") && photo;
      open.classList.toggle("kjOn",!!on);
      open.title = ["词权重","区域构图","参考调色"].filter((_,i)=>active(Object.keys(names)[i])).join(" · ") || "画面工具";
      for (const btn of panel.querySelectorAll("[data-kj]")) {
        const k = btn.dataset.kj;
        btn.classList.toggle("kjOn",active(k));
        switches[k].disabled = !canEnable(k);
      }
      $("kjGainValue").value = Number($("kjGain").value).toFixed(2);
      $("kjMixValue").value = Math.round($("kjMix").value*100)+"%";
      $("kjSample").value = Number($("kjAmount").value).toFixed(2);
      $("kjInsert").disabled = !available("weight") || !selection;
    }
    function show(k) {
      tab = k;
      for (const b of panel.querySelectorAll("[data-kj]")) {
        const chosen = b.dataset.kj === k;
        b.setAttribute("aria-pressed",String(chosen));
        $("kj-"+b.dataset.kj).hidden = !chosen;
      }
      panel.querySelector(".kjBody").scrollTop = 0;
      message(available(k) ? "" : !isMoss() && k !== "color" ? "切换到 MOSS 后可用，当前仅支持调色。" :
        "缺少 "+names[k]+"，请安装或更新 KJNodes 后重启 ComfyUI。");
      if (k==="weight" && !selection && available(k)) message("请切回正面提示词后再添加词语。");
      if (k==="layout") { draw(); fit(); }
      if (k==="color") renderPhoto();
      sync();
    }
    open.onclick = () => {
      const ed = editor();
      const range=ed && weightTarget(ed);
      selection = ed && {ed, start:range?.start ?? ed.selectionStart, end:range?.end ?? ed.selectionEnd};
      const part = range?.raw || "";
      const term = part.match(/^\(([^():]+):(-?\d*\.?\d+)\)$/);
      $("kjPhrase").value = term ? term[1] : part;
      $("kjAmount").value = term ? term[2] : 1.3;
      $("kjSize").textContent = size().join(" × ");
      panel.showModal();
      show(!isMoss() ? "color" : part ? "weight" : tab);
    };
    $("kjDone").onclick = () => panel.close();
    panel.onkeydown = panel.onpaste = e => e.stopPropagation();
    panel.onclick = e => { 
      if(e.target===panel) {
        const r=panel.getBoundingClientRect();
        if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom) panel.close();
      }
    };
    for(const b of panel.querySelectorAll("[data-kj]")) b.onclick=()=>show(b.dataset.kj);
    for(const b of panel.querySelectorAll("[data-w]")) b.onclick=()=>{ $("kjAmount").value=b.dataset.w; sync(); };
    panel.oninput = e => { if (e.target.type==="range") sync(); };
    panel.onchange = save;
    $("kjInsert").onclick = () => {
      const phrase=$("kjPhrase").value.trim();
      if(!phrase || /[():\n]/.test(phrase)) return message("请输入一个短语，去掉英文括号、冒号和换行。");
      if(!selection) return;
      const {ed,start,end} = selection;
      const token="("+phrase+":"+$("kjAmount").value+")";
      if(start===end) {
        const pos=ed.value.length;
        ed.setRangeText((pos && !/[,，\s]$/.test(ed.value)?", ":"")+token,pos,pos,"end");
      } else ed.setRangeText(token,start,end,"end");
      switches.weight.checked=true;
      save();
      panel.close();
      ed.dispatchEvent(new Event("input",{bubbles:true}));
      ed.focus();
    };

    // Region geometry stays normalized. Pixel conversion belongs to the builder.
    const button = (text,fn) => {
      const b=document.createElement("button"); b.type="button"; b.textContent=text; b.onclick=fn; return b;
    };
    function fit() {
      if(!panel.open || tab!=="layout")return;
      const [w,h]=size(), frame=board.parentElement;
      board.style.width=Math.min(frame.clientWidth,frame.clientHeight*w/h)+"px";
      board.style.aspectRatio=w+" / "+h;
    }
    new ResizeObserver(fit).observe(board.parentElement);
    function place(node,b) {
      Object.assign(node.style,{left:b.x*100+"%",top:b.y*100+"%",width:b.w*100+"%",height:b.h*100+"%"});
    }
    function draw() {
      board.replaceChildren();
      $("kjList").replaceChildren();
      boxes.forEach((b,i)=>{
        const title=labels[b.type]+" "+(i+1);
        const box=document.createElement("div");
        box.dataset.box=i; box.className="kjBox"+(i===selected?" chosen":"");
        box.style.setProperty("--tint",b.palette[0] || ["#95e6d9","#eccf95","#b7a2ff"][i%3]);
        const label=document.createElement("span");label.textContent=title;box.append(label);
        if(i===selected)box.append(document.createElement("i"));
        place(box,b);board.append(box);
        const pick=button(title,()=>{selected=i;draw();});
        pick.setAttribute("aria-pressed",String(i===selected));$("kjList").append(pick);
      });
      const b=boxes[selected];
      $("kjRemove").disabled=!b; $("kjProps").hidden=!b;
      $("kjAdd").disabled=!available("layout");
      if(!b)return;
      for(const k of ["Type","Text","Desc","Tags"]) $("kj"+k).value=b[k.toLowerCase()];
      $("kjLiteral").hidden=b.type!=="text";
      $("kjPalette").replaceChildren();
      b.palette.forEach((color,i)=>{
        const chip=button("×",()=>{b.palette.splice(i,1);draw();save();});
        chip.style.background=color;chip.title="移除 "+color;$("kjPalette").append(chip);
      });
    }
    function add(x,y,w,h) {
      selected=boxes.push({x,y,w,h,type:"character",desc:"",text:"",tags:"",palette:[]})-1;
      switches.layout.checked=true;draw();
    }
    $("kjAdd").onclick=()=>{const d=boxes.length%5*.055;add(.16+d,.12+d,.45,.55);save();};
    $("kjRemove").onclick=()=>{
      boxes.splice(selected,1);selected=Math.min(selected,boxes.length-1);
      if(!boxes.length)switches.layout.checked=false;
      draw();save();
    };
    for(const k of ["Type","Text","Desc","Tags"]) $("kj"+k).oninput=e=>{
      boxes[selected][k.toLowerCase()]=e.target.value;
      if(k==="Type")draw();
      save();
    };
    $("kjSwatch").onclick=()=>{
      const colors=boxes[selected].palette, value=$("kjTint").value;
      if(!colors.includes(value))colors.push(value);
      draw();save();
    };
    function point(e) {
      const r=board.getBoundingClientRect();
      return [clamp((e.clientX-r.left)/r.width),clamp((e.clientY-r.top)/r.height)];
    }
    board.onpointerdown=e=>{
      if(!available("layout") || drag || e.button!==0)return;
      e.preventDefault();board.setPointerCapture(e.pointerId);
      const [x,y]=point(e), hit=e.target.closest("[data-box]");
      const mode=!hit?"new":e.target.tagName==="I"?"resize":"move";
      const prior=selected, enabled=switches.layout.checked;
      if(hit){selected=+hit.dataset.box;draw();}else add(x,y,0,0);
      drag={id:e.pointerId,mode,x,y,prior,enabled,base:{...boxes[selected]}};
    };
    board.onpointermove=e=>{
      if(drag?.id!==e.pointerId)return;
      const [x,y]=point(e), dx=x-drag.x,dy=y-drag.y, a=drag.base,b=boxes[selected];
      if(drag.mode==="new")Object.assign(b,{x:Math.min(x,a.x),y:Math.min(y,a.y),w:Math.abs(dx),h:Math.abs(dy)});
      else if(drag.mode==="move")Object.assign(b,{x:clamp(a.x+dx,0,1-a.w),y:clamp(a.y+dy,0,1-a.h)});
      else Object.assign(b,{w:clamp(a.w+dx,.045,1-a.x),h:clamp(a.h+dy,.045,1-a.y)});
      place(board.children[selected],b);
    };
    board.onpointerup=board.onpointercancel=board.onlostpointercapture=e=>{
      if(drag?.id!==e.pointerId)return;
      const b=boxes[selected];
      if(e.type!=="pointerup" || b.w<.045 || b.h<.045) {
        if(drag.mode==="new"){boxes.pop();selected=drag.prior;switches.layout.checked=drag.enabled;}
        else boxes[selected]=drag.base;
      }
      drag=null;draw();save();
    };

    function renderPhoto() {
      $("kjPhoto").hidden=!photo;
      if(photo)$("kjPhoto").src=photo.url;else $("kjPhoto").removeAttribute("src");
      $("kjEmpty").hidden=!!photo && !busy;
      $("kjEmpty").textContent=busy?"正在上传…":"选择一张喜欢的色调参考图";
      $("kjPick").disabled=busy || !available("color");
      $("kjCurrent").disabled=$("kjPick").disabled || !current();
      $("kjClear").disabled=busy || !photo;
    }
    function usePhoto(ref) {
      photo=ref;switches.color.checked=!!ref;
      renderPhoto();save();
      if(tab==="color")message();
    }
    async function send(file){
      const ext={"image/jpeg":"jpg","image/png":"png","image/webp":"webp"}[file?.type];
      if(!ext)throw Error("请选择 PNG、JPG 或 WebP 图片");
      if(file.size>32*1024*1024)throw Error("单张图片请控制在 32 MB 以内");
      if(window.createImageBitmap){
        const bitmap=await createImageBitmap(file);bitmap.close();
      }
      const fd=new FormData();
      fd.append("image",file,"color-"+(crypto.randomUUID?.()||Date.now())+"."+ext);
      fd.append("type","input");fd.append("subfolder","studio-color");
      const res=await fetch("/upload/image",{method:"POST",body:fd,signal:AbortSignal.timeout(90000)});
      if(!res.ok)throw Error("图片上传失败，请重试");
      const data=await res.json();
      if(!data.name||data.type!=="input")throw Error("未收到参考图文件名");
      return {path:[data.subfolder,data.name].filter(Boolean).join("/"),
        url:imageUrl({filename:data.name,subfolder:data.subfolder,type:"input"})};
    }
    async function upload(file) {
      if(busy || !available("color"))return;
      busy=true;renderPhoto();message();
      try {
        if(!file) {
          const res=await fetch(imageUrl(current()),{signal:AbortSignal.timeout(45000)});
          if(!res.ok)throw Error("当前图读取失败");
          file=await res.blob();
        }
        usePhoto(await send(file));
      } catch(err) {message(err.message || "上传失败，请重试");}
      finally { busy=false;renderPhoto(); }
    }
    $("kjCurrent").onclick=()=>upload();
    $("kjPick").onclick=()=>$("kjFile").click();
    $("kjFile").onchange=e=>{
      const file=e.target.files[0];e.target.value="";
      if(file)upload(file);
    };
    $("kjClear").onclick=()=>usePhoto(null);
    function problem() {
      if(busy)return "请等调色参考图上传完成";
      if(active("color") && !photo)return "请在画面工具中选择调色参考图或关闭调色";
      if(active("layout")) {
        const i=boxes.findIndex(b=>!(b.type==="text"?b.text:b.desc).trim());
        if(i>=0)return "请填写构图区域 "+(i+1)+" 的"+(boxes[i].type==="text"?"文字":"描述");
      }
    }

    // Rewrite only the positive encoder and the image link to SaveImage.
    // Keep the sampler, negative branch, LoRA order and batch intact.
    function apply(graph) {
      const find=type=>Object.values(graph).find(n=>n.class_type===type);
      const sampler=find("KSampler").inputs;
      let next=Math.max(...Object.keys(graph).map(Number));
      function add(class_type,inputs) {
        const id=String(++next);graph[id]={class_type,inputs};return [id,0];
      }
      const id=sampler.positive[0], node=graph[id], original=node.inputs;
      let text=original.text;
      const layout=active("layout");
      const weight=active("weight") && (hasWeight(text) || (layout && boxes.some(b=>hasWeight(b.desc))));
      if(layout) {
        const {width,height}=graph[sampler.latent_image[0]].inputs;
        text=add("MossImagePromptBuilderKJ",{width,height,prompt:text,meta:"",canvas:"single",
          elements_data:JSON.stringify(boxes),style_palette_data:"[]",bg_brightness:25,
          import_mode:"when empty",output_format:"compact"});
        original.text=text;
      }
      if(weight) {
        const inputs={clip:original.clip,text,strength:+$("kjGain").value};
        inputs.model=sampler.model;
        sampler.model=[id,0];
        node.class_type=names.weight;
        node.inputs=inputs;
        sampler.positive=[id,1];
      }
      if(active("color") && photo && +$("kjMix").value>0) {
        const save=find("SaveImage").inputs;
        save.images=add("ColorMatchV2",{image_target:save.images,image_ref:add("LoadImage",{image:photo.path}),
          method:$("kjMethod").value,strength:+$("kjMix").value,multithread:true});
      }
      return graph;
    }
    // A selection inside an existing weighted phrase edits the original wrapper.
    function weightTarget(ed, start=ed.selectionStart, end=ed.selectionEnd) {
      const value=ed.value;
      while(start<end && /\s/.test(value[start]))start++;
      while(start<end && /\s/.test(value[end-1]))end--;
      if(start===end)return null;
      for(const m of value.matchAll(/\(([^():\n]+):([+-]?\d*\.?\d+)\)/g)) {
        if(m.index>start)break;
        if(start>=m.index && end<=m.index+m[0].length) {
          start=m.index;end=start+m[0].length;break;
        }
      }
      const raw=value.slice(start,end);
      const weighted=raw.match(/^\((.+):([+-]?\d*\.?\d+)\)$/);
      return {start,end,raw,phrase:weighted?weighted[1]:raw,weight:weighted?Number(weighted[2]):1};
    }
    function weightText(target,delta,exact) {
      const value=clamp(Math.round((exact ?? (target.weight+delta))*100)/100,-1,3);
      if(value===1)return target.phrase;
      const amount=Number.isInteger(value*10)?value.toFixed(1):String(value);
      return "("+target.phrase+":"+amount+")";
    }
    return {apply,problem,sync,weightTarget,weightText};
  };
})();

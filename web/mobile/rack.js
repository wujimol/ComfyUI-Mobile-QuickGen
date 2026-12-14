// One style editor for both standalone pages. Accelerators never enter a snapshot.
(() => {
  if (!document.getElementById("rackBar")) return;
  window.createStyleRack = ({mobile, read, apply, catalog, short, scope, openLibrary, notify}) => {
    const $ = id => document.getElementById(id);
    const bar=$("rackBar"), library=$("rackLibrary"), modal=$("rackEdit");
    const key="studio.styleLibrary.v1";
    const load=()=>{
      try {
        const data=JSON.parse(localStorage.getItem(key));
        if(data && Array.isArray(data.entries) && Array.isArray(data.sets))return data;
      }catch{}
      return {entries:[],sets:[]};
    };
    let data=load(), info=new Map(data.entries), filter="all", group="", query="";
    let known=new Set(), signature="", family="", transient=null, editing=false, lastEdit=null;
    const history=[];
    const store=()=>{
      data.entries=[...info];
      try { localStorage.setItem(key,JSON.stringify(data)); }
      catch { notify("浏览器空间不足，画风设置仅在本页生效"); }
    };
    const meta=n=>info.get(n)||{};
    const label=n=>meta(n).alias||short(n);
    const number=v=>Math.max(-10,Math.min(10,Math.round(v*100)/100));
    const value=v=>Number(v).toFixed(2);
    const serialize=rows=>JSON.stringify(rows);
    const snapshot=()=>read().map(({name,enabled,strength,clipStrength})=>({
      name,enabled:enabled!==false,strength:Number(strength??1),
      ...(clipStrength==null?{}:{clipStrength})
    }));
    const element=(tag,cls,text)=>{
      const el=document.createElement(tag);
      if(cls)el.className=cls;
      if(text!=null)el.textContent=text;
      return el;
    };
    function button(name,cls,fn,title=name) {
      const b=element("button",cls,name);
      b.type="button";b.title=title;b.setAttribute("aria-label",title);b.onclick=fn;
      return b;
    }
    const pressed=(b,on)=>b.setAttribute("aria-pressed",String(!!on));
    const glyphs={
      layers:"M3 7l9-4 9 4-9 4zM3 12l9 4 9-4M3 17l9 4 9-4",
      undo:"M9 5l-5 5 5 5M4 10h10a6 6 0 0 1 0 12h-3",
      power:"M12 2v10M6 5a9 9 0 1 0 12 0",
      add:"M12 5v14M5 12h14",
      edit:"M5 12h.1M12 12h.1M19 12h.1"
    };
    function icon(which,title,fn,cls="") {
      const b=button("","rkIcon "+cls,fn,title);
      const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
      const path=document.createElementNS(svg.namespaceURI,"path");
      svg.setAttribute("viewBox","0 0 24 24");svg.setAttribute("aria-hidden","true");
      path.setAttribute("d",glyphs[which]);svg.append(path);b.append(svg);
      return b;
    }
    const find=name=>snapshot().find(x=>x.name===name);
    const remembered=name=>meta(name).strength??1;
    const setMeta=(name,patch)=>info.set(name,{...meta(name),...patch});
    function remember(rows,old) {
      const prior=new Map(old.map(s=>[s.name,s]));
      let changed=false;
      for(const r of rows) {
        const was=prior.get(r.name);
        if(was?.strength===r.strength && was.enabled===r.enabled)continue;
        const recent=r.enabled && (!was?.enabled || !meta(r.name).recent);
        if(recent || meta(r.name).strength!==r.strength) {
          setMeta(r.name,{strength:r.strength,...(recent?{recent:Date.now()}:{})});
          changed=true;
        }
      }
      if(changed)store();
    }
    function commit(rows,mode=null,mergeKey="",undo=false) {
      const before=snapshot();
      const missing=rows.find(r=>r.enabled&&!known.has(r.name)&&!before.some(b=>b.enabled&&b.name===r.name));
      if(missing){notice("当前底模下不可用 · "+label(missing.name));return false;}
      const now=Date.now();
      if(!undo) {
        if(!mergeKey || lastEdit?.key!==mergeKey || now-lastEdit.at>480) {
          history.push({rows:before,mode:transient});
          if(history.length>30)history.shift();
        }
        lastEdit={key:mergeKey,at:now};
      } else lastEdit=null;
      transient=mode;
      editing=true;
      try { apply(rows); } finally { editing=false; }
      remember(snapshot(),before);
      signature=serialize(snapshot());
      if(mergeKey && filter!=="on" && filter!=="recent") {
        const rows=snapshot();
        renderBar(rows);
        cards.get(mergeKey)?.update(rows.find(r=>r.name===mergeKey));
      } else render();
      return true;
    }
    function undo() {
      const prev=history.pop();
      if(prev && !commit(prev.rows,prev.mode,"",true))history.push(prev);
    }
    function toggle(name) {
      const rows=snapshot();
      const row=rows.find(x=>x.name===name);
      if(row) {
        row.enabled=!row.enabled;
        if(row.enabled&&!row.strength)row.strength=remembered(name)||1;
      } else rows.push({name,enabled:true,strength:remembered(name)||1});
      commit(rows);
    }
    function adjust(name,amount) {
      if(!Number.isFinite(amount))return;
      const rows=snapshot(), row=rows.find(x=>x.name===name);
      if(!row)return;
      const strength=number(amount);
      if(row.strength===strength)return;
      row.strength=strength;
      if(!strength)row.enabled=false;
      commit(rows,null,name);
    }
    function isolate(name) {
      if(transient && transient.name===name)return commit(transient.rows);
      const original=transient?.rows||snapshot();
      const rows=original.map(x=>({...x,enabled:x.name===name}));
      if(name) {
        const row=rows.find(x=>x.name===name);
        if(!row)rows.push({name,enabled:true,strength:remembered(name)||1});
        else if(!row.strength)row.strength=remembered(name)||1;
      }
      commit(rows,{name,rows:original});
    }
    function power() {
      if(transient)commit(transient.rows);
      else if(snapshot().some(r=>r.enabled))isolate(null);
    }
    function favorite(name) {
      setMeta(name,{fav:!meta(name).fav});store();render();
    }
    function notice(text) {
      if(!modal.open)return notify(text);
      $("rackNote").textContent=text;
    }
    function dialog(title) {
      modal.replaceChildren();
      const head=element("div","rkLine");
      head.append(element("strong","",title),button("×","rkClose",()=>modal.close(),"关闭"));
      const note=element("small","rkNote");note.id="rackNote";
      modal.append(head,note);
      if(!modal.open)modal.showModal();
    }
    modal.onkeydown=e=>e.stopPropagation();
    modal.onpaste=e=>e.stopPropagation();
    modal.onclick=e=>{
      if(e.target!==modal)return;
      const r=modal.getBoundingClientRect();
      if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)modal.close();
    };
    function field(title,val,placeholder="") {
      const line=element("label","rkField",title);
      const input=element("input");input.value=val;input.placeholder=placeholder;input.maxLength=48;
      input.autocomplete="off";line.append(input);modal.append(line);
      return input;
    }
    function manage(name,numeric=false) {
      const row=find(name), m=meta(name);
      dialog(label(name));
      modal.append(element("small","rkPath",name));
      const amount=field("强度",value(row?.strength??remembered(name)));
      amount.type="number";amount.step=".01";amount.min="-10";amount.max="10";amount.required=true;
      const alias=field("显示名称",m.alias||"",short(name));
      const category=field("分类",m.group||"","例如 光影、画风、细节");
      const categories=element("datalist");categories.id="rackGroups";
      for(const g of groups())categories.append(new Option(g,g));
      category.setAttribute("list",categories.id);modal.append(categories);
      const tools=element("div","rkLine");
      const fav=button(m.fav?"★ 已收藏":"☆ 收藏","",()=>{
        favorite(name);fav.textContent=meta(name).fav?"★ 已收藏":"☆ 收藏";pressed(fav,meta(name).fav);
      });
      pressed(fav,m.fav);
      const solo=button(transient?.name===name?"恢复组合":"独奏","",()=>{
        modal.close();isolate(name);
      });
      solo.disabled=!known.has(name);
      tools.append(fav,solo);
      if(row)tools.append(button("移除","rkDanger",()=>{
        modal.close();commit(snapshot().filter(r=>r.name!==name));
      },"从快捷栏移除，保留模型文件"));
      modal.append(tools);
      const save=()=>{
        if(!amount.reportValidity())return;
        const strength=number(amount.valueAsNumber);
        setMeta(name,{alias:alias.value.trim(),group:category.value.trim(),strength});
        store();modal.close();
        if(row && strength!==row.strength)adjust(name,strength);
        else render();
      };
      modal.append(button("保存","rkSave",save));
      for(const el of [alias,category,amount])el.onkeydown=e=>{
        if(e.key==="Enter"&&!e.isComposing){e.preventDefault();save();}
      };
      if(numeric){amount.focus();amount.select();}
      else if(!mobile)alias.focus();
    }
    function saveSet(existing) {
      const rows=snapshot();
      dialog(existing?"管理画风组合":"保存画风组合");
      const input=field("组合名称",existing?.name||"","例如 暖调人像");
      modal.append(element("small","rkPath","只记录画风的开关和强度，保留底模、加速、采样和提示词正文。"));
      const save=replace=>{
        const name=input.value.trim();
        if(!name)return notice("请输入组合名称");
        if(data.sets.some(s=>s!==existing&&s.name===name&&s.family===family))return notice("当前已有同名组合");
        if(replace&&!rows.length)return notice("请先添加画风");
        if(existing){existing.name=name;if(replace)existing.rows=rows;}
        else data.sets.push({name,family,rows});
        store();modal.close();render();
      };
      if(existing) {
        const actions=element("div","rkLine");
        actions.append(button("改名","",()=>save(false)),button("删除","rkDanger",e=>{
          if(!e.currentTarget.dataset.armed){
            e.currentTarget.dataset.armed="1";e.currentTarget.textContent="确认删除";return;
          }
          data.sets=data.sets.filter(x=>x!==existing);store();modal.close();render();
        }));modal.append(actions);
      }
      modal.append(button(existing?"用当前画风覆盖":"保存当前组合","rkSave",()=>save(true)));
      input.onkeydown=e=>{if(e.key==="Enter"&&!e.isComposing)save(!existing);};
      input.focus();input.select();
    }
    function applySet(s) {
      const missing=s.rows.filter(r=>r.enabled&&!known.has(r.name));
      if(missing.length)return notice("未切换，缺少或不兼容 · "+missing.map(r=>label(r.name)).join("、"));
      if(commit(s.rows.map(r=>({...r})))&&modal.open)modal.close();
    }
    const sets=()=>data.sets.filter(s=>s.family===family);
    function showSets() {
      dialog("画风组合");
      if(!sets().length)modal.append(element("small","rkPath","保存当前画风，以后一键切换。"));
      for(const s of sets()){
        const row=element("div","rkLine");
        const use=button(s.name+" · "+s.rows.filter(x=>x.enabled).length+" 个启用","rkPreset",()=>applySet(s));
        pressed(use,serialize(s.rows)===signature);
        row.append(use,icon("edit","管理 "+s.name,()=>saveSet(s)));modal.append(row);
      }
      modal.append(button("＋ 保存当前组合","rkSave",()=>saveSet()));
    }
    function hold(el,fn) {
      let timer,x,y,skip=false;
      const cancel=()=>clearTimeout(timer);
      el.addEventListener("pointerdown",e=>{
        skip=false;
        if(e.pointerType==="mouse"||e.button!==0||e.target.closest(".rkDial"))return;
        x=e.clientX;y=e.clientY;
        timer=setTimeout(()=>{skip=true;fn();},480);
      });
      el.addEventListener("pointermove",e=>{if(Math.hypot(e.clientX-x,e.clientY-y)>7)cancel();});
      for(const type of ["pointerup","pointerleave","pointercancel"])el.addEventListener(type,cancel);
      el.addEventListener("click",e=>{if(skip){e.preventDefault();e.stopImmediatePropagation();skip=false;}},true);
      el.oncontextmenu=e=>{e.preventDefault();cancel();if(!skip)fn();};
    }
    function wheel(el,name) {
      el.addEventListener("wheel",e=>{
        if(!e.deltaY || e.ctrlKey)return;
        const r=find(name);if(!r)return;
        e.preventDefault();e.stopPropagation();
        adjust(name,r.strength-Math.sign(e.deltaY)*(e.shiftKey ? .01 : .05));
      },{passive:false});
    }
    // Drag locally; update the tag once on release so editing never loses pointer capture.
    function dial(name) {
      const b=button("","rkDial",null,"左右拖动调整强度，双击输入数值");
      let drag=null, moved=false;
      b.onpointerdown=e=>{
        if(e.button!==0||drag)return;
        const r=find(name);if(!r)return;
        moved=false;b.setPointerCapture(e.pointerId);
        drag={id:e.pointerId,x:e.clientX,value:r.strength,next:r.strength};
      };
      b.onpointermove=e=>{
        if(!drag||drag.id!==e.pointerId)return;
        const dx=e.clientX-drag.x;
        if(!moved&&Math.abs(dx)<4)return;
        moved=true;drag.next=number(drag.value+Math.round(dx/(e.pointerType==="mouse"?3:2))*(e.shiftKey ? .002 : .01));
        b.textContent=value(drag.next);b.classList.add("rkMoving");
      };
      b.onpointerup=b.onpointercancel=b.onlostpointercapture=e=>{
        if(!drag||e.pointerId!==drag.id)return;
        const d=drag;drag=null;b.classList.remove("rkMoving");
        b.textContent=value(d.value);
        if(moved&&e.type==="pointerup")adjust(name,d.next);
      };
      b.onclick=e=>{if(!moved&&(mobile||e.detail===0||e.detail===2))manage(name,true);};
      b.onkeydown=e=>{
        if(["ArrowUp","ArrowRight","ArrowDown","ArrowLeft"].includes(e.key)){
          e.preventDefault();e.stopPropagation();
          const r=find(name);
          if(r)adjust(name,r.strength+(/Up|Right/.test(e.key)?1:-1)*(e.shiftKey ? .01 : .05));
        }
      };
      return b;
    }

    const strip=element("div","rkStrip"), combos=element("div","rkCombos");
    const setButton=icon("layers","画风组合",showSets,"rkSetButton");
    const powerBtn=icon("power","全部暂时关闭",power);
    const undoBtn=icon("undo","撤销上一次画风调整",undo);
    const browse=icon("add","打开画风库",openLibrary,"rkBrowse");
    const line=element("div","rkBarLine");
    line.append(setButton,strip,browse,powerBtn,undoBtn);
    bar.append(line,combos);
    function actions(host) {
      const all=icon("power","全部暂时关闭",power,"rkPower");
      const back=icon("undo","撤销上一次画风调整",undo,"rkUndo");
      host.append(all,back);
      return [all,back];
    }
    const controls=element("div","rkLine rkControls");
    const search=element("input","rkSearch");search.type="search";search.autocomplete="off";
    search.placeholder="搜索名称、文件或分类";search.setAttribute("aria-label","搜索画风 LoRA");
    controls.append(search,icon("layers","保存与管理画风组合",showSets));
    const [powerLib,undoLib]=actions(controls);
    const tabs=element("div","rkTabs"), list=element("div","rkList");
    list.setAttribute("aria-label","可用画风");
    const tags=element("div","rkTags");
    const hint=element("small","rkHelp",mobile?"点名称开关 · 拖数字调强度 · 长按管理":"点名称开关 · Alt + 单击独奏 · 滚轮调强度 · 右键管理");
    library.append(controls,tabs,tags,list,hint);
    const groups=()=>[...new Set([...known].map(n=>meta(n).group).filter(Boolean))].sort((a,b)=>a.localeCompare(b,"zh"));
    const filters=[["all","全部"],["on","已启用"],["fav","收藏"],["recent","最近"]];
    for(const [id,text] of filters){
      const b=button(text,"",()=>{filter=id;list.scrollTop=0;renderLibrary();});b.dataset.filter=id;tabs.append(b);
    }
    search.oninput=()=>{query=search.value.trim().toLowerCase();list.scrollTop=0;renderLibrary();};
    const chips=new Map();
    function renderBar(rows) {
      bar.hidden=false;
      const canOff=rows.some(x=>x.enabled);
      for(const b of [powerBtn,powerLib]) {
        b.disabled=!transient&&!canOff;
        b.title=transient?"恢复之前的组合":"全部暂时关闭";
        b.setAttribute("aria-label",b.title);pressed(b,transient);
      }
      undoBtn.disabled=undoLib.disabled=!history.length;
      const present=new Set(rows.map(x=>x.name));
      for(const [name,chip] of chips)if(!present.has(name)){chip.remove();chips.delete(name);}
      strip.querySelector(".rkEmpty")?.remove();
      rows.forEach(({name,enabled,strength},index)=>{
        let chip=chips.get(name);
        if(!chip){
          chip=element("div","rkChip");
          const key=button("","rkLabel",e=>e.altKey?isolate(name):toggle(name));
          chip.append(key,dial(name));
          hold(chip,()=>manage(name));wheel(chip,name);
          chips.set(name,chip);
        }
        const key=chip.firstElementChild, num=chip.lastElementChild;
        key.textContent=label(name);
        key.title=label(name)+" · "+name+(known.has(name)?"":" · 不可用");
        key.setAttribute("aria-label",key.title);pressed(key,enabled);
        key.disabled=!known.has(name)&&!enabled;
        chip.classList.toggle("rkOn",enabled);chip.classList.toggle("rkSolo",transient?.name===name);
        if(!num.classList.contains("rkMoving"))num.textContent=value(strength);
        if(strip.children[index]!==chip)strip.insertBefore(chip,strip.children[index]||null);
      });
      if(!rows.length)strip.append(button("选择画风","rkEmpty",openLibrary));
      const x=combos.scrollLeft;
      combos.replaceChildren();
      for(const s of sets()){
        const b=button(s.name,"rkPreset",()=>applySet(s),s.name+" · 右键或长按管理");
        hold(b,()=>saveSet(s));pressed(b,serialize(s.rows)===signature);combos.append(b);
      }
      if(combos.children.length)combos.append(button("＋ 存组合","rkNew",()=>saveSet()));
      combos.scrollLeft=x;
    }
    function card(name) {
      const root=element("div","rkCard");
      const star=button("☆","rkStar",()=>favorite(name),"收藏或取消收藏");
      const nameKey=button("","rkName",e=>e.altKey?isolate(name):toggle(name));
      const nameLabel=element("span","rkText"), sub=element("small");
      nameKey.append(nameLabel,sub);
      const sw=button("","rkSwitch",()=>toggle(name),"开启或关闭");
      const more=icon("edit","管理画风",()=>manage(name));
      const meter=element("div","rkMeter");
      const range=element("input");range.type="range";range.step=".01";
      const change=step=>{const r=find(name);if(r)adjust(name,r.strength+step);};
      const num=dial(name);
      range.oninput=()=>{num.textContent=value(range.valueAsNumber);};
      range.onchange=()=>adjust(name,range.valueAsNumber);
      meter.append(range,button("−","",()=>change(-.05),"减少 0.05"),num,button("＋","",()=>change(.05),"增加 0.05"));
      root.append(star,nameKey,sw,more,meter);
      hold(nameKey,()=>manage(name));wheel(num,name);
      root.oncontextmenu=e=>{
        if(e.defaultPrevented)return;
        e.preventDefault();manage(name);
      };
      return {root,update(row) {
        const m=meta(name), enabled=!!row?.enabled, amount=row?.strength??remembered(name);
        const installed=known.has(name);
        star.textContent=m.fav?"★":"☆";pressed(star,m.fav);
        nameLabel.textContent=label(name);
        nameKey.title=name;nameKey.setAttribute("aria-label",label(name));pressed(nameKey,enabled);
        sub.textContent=[!installed?"不可用":m.group,transient?.name===name?"独奏":"",!row?"强度 "+value(amount):"",m.alias?short(name):name.includes("/")||name.includes("\\")?name:""].filter(Boolean).join(" · ");
        sw.setAttribute("aria-label","切换 "+label(name));pressed(sw,enabled);
        nameKey.disabled=sw.disabled=!installed&&!enabled;
        more.setAttribute("aria-label","管理 "+label(name));
        root.classList.toggle("rkOn",enabled);meter.hidden=!row;
        range.min=Math.min(0,amount);range.max=Math.max(2,amount);range.value=amount;
        range.setAttribute("aria-label",label(name)+" 强度");
        if(!num.classList.contains("rkMoving"))num.textContent=value(amount);
      }};
    }
    const cards=new Map();
    function renderLibrary(rows=snapshot()) {
      const byName=new Map(rows.map(r=>[r.name,r]));
      const categories=groups();
      if(!categories.includes(group))group="";
      const x=tags.scrollLeft;tags.replaceChildren();
      if(categories.length)for(const category of ["",...categories]){
        const b=button(category||"全部分类","",()=>{group=category;list.scrollTop=0;renderLibrary();});
        pressed(b,group===category);tags.append(b);
      }
      tags.scrollLeft=x;
      for(const b of tabs.children)pressed(b,b.dataset.filter===filter);
      const names=[...new Set([...byName.keys(),...known])].filter(n=>{
        const m=meta(n);
        if(group&&m.group!==group)return false;
        if(query&&![n,m.alias,m.group].some(t=>t?.toLowerCase().includes(query)))return false;
        if(filter==="on")return byName.get(n)?.enabled;
        if(filter==="fav")return m.fav;
        if(filter==="recent")return m.recent;
        return true;
      });
      if(filter==="recent")names.sort((a,b)=>meta(b).recent-meta(a).recent);
      const oldY=list.scrollTop, showing=new Set(names);
      for(const [n,c] of cards)if(!showing.has(n)){c.root.remove();cards.delete(n);}
      list.querySelector(".rkEmpty")?.remove();
      names.forEach((name,i)=>{
        if(!cards.has(name))cards.set(name,card(name));
        const c=cards.get(name);c.update(byName.get(name));
        if(list.children[i]!==c.root)list.insertBefore(c.root,list.children[i]||null);
      });
      if(!names.length)list.append(element("div","rkEmpty",query?"没有匹配的画风":"这里还没有画风"));
      list.scrollTop=oldY;
    }
    function render() {
      const rows=snapshot();
      renderBar(rows);renderLibrary(rows);
    }
    function sync() {
      if(editing)return;
      const domain=scope(), rows=snapshot(), next=serialize(rows);
      known=new Set(catalog());
      if(domain!==family||signature!==next) {
        const old=signature?JSON.parse(signature):[];
        if(domain!==family){filter="all";group=query=search.value="";}
        transient=null;history.length=0;lastEdit=null;
        remember(rows,old);
        family=domain;signature=next;
      }
      render();
    }
    window.addEventListener("storage",e=>{
      if(e.key!==key || modal.open)return;
      data=load();info=new Map(data.entries);render();
    });
    return {sync};
  };
})();

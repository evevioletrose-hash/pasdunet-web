"use strict";
(async function () {
  const $=id=>document.getElementById(id), canvas=$("face"), status=$("status");
  const ctx=canvas.getContext("2d",{alpha:false});
  const enc=new TextEncoder(), dec=new TextDecoder();
  let mem,api,ready=false,admitted=false,failed=false,initializing=true;
  const booting=()=>ready&&api.face_boot_phase()!==0;
  const editionPath=new URLSearchParams(location.search).get("edition");
  let edition=null,editionBase=null,themeSerial=0;
  const keyCodes={Enter:256,Tab:257,Escape:258,ArrowUp:259,ArrowDown:260,ArrowLeft:261,ArrowRight:262,Home:263,End:264,Backspace:265,Delete:266,PageUp:267,PageDown:268,F1:269,F4:270,F10:271,F3:272};
  const report=(msg,error=false)=>{status.textContent=msg;status.classList.toggle("error",error);};
  function controls(){
    const active=ready&&!failed&&api.web_active()===1;
    const boot=booting();
    for(const b of document.querySelectorAll("[data-key]"))b.disabled=!active||(boot&&!["256","258"].includes(b.dataset.key));
    $("resume").disabled=!ready||failed||!admitted||active;
    $("save").disabled=!ready||failed||!admitted||boot;
    $("open").disabled=$("reset").disabled=!ready||failed||boot;
    $("theme").disabled=boot;
    if(edition) $("resume").hidden=active||!admitted;
  }
  function fail(err){failed=true;report("FACE stopped: "+err.message+". Reload to recover; unsaved memory may be lost.",true);controls();}
  function bytesIn(bytes){
    if(bytes.length>api.web_input_limit())throw Error("Input exceeds 1 MiB.");
    const ptr=api.web_input();
    new Uint8Array(mem.memory.buffer,ptr,bytes.length).set(bytes);
    return bytes.length;
  }
  function bytesOut(){
    const ptr=api.web_output(),length=api.web_output_length();
    return new Uint8Array(mem.memory.buffer,ptr,length).slice();
  }
  // A WASM call may grow linear memory and detach its previous ArrayBuffer.
  // Obtain the buffer AFTER all exports return; copy snapshots before any
  // subsequent WASM call. Never retain a borrowed view across calls.
  function frameSnapshot(){
    const ptr=api.face_pixels(),w=api.face_width(),h=api.face_height();
    return new Uint8Array(mem.memory.buffer,ptr,w*h*4).slice();
  }
  function paint(){
    if(initializing)return;
    const ptr=api.face_pixels(),w=api.face_width(),h=api.face_height();
    const pixels=new Uint8ClampedArray(mem.memory.buffer,ptr,w*h*4);
    ctx.imageSmoothingEnabled=false;
    ctx.putImageData(new ImageData(pixels,w,h),0,0);
  }
  function call(fn){
    if(!ready||failed)return;
    try{fn();paint();controls();}catch(err){fail(err);}
  }
  function key(code){call(()=>{const was=booting();api.face_key(code);if(was&&!booting())report("Click screen to type.");});}
  function focus(){canvas.focus({preventScroll:true});}
  let pointerId=null,pointerObserved=false,buttonObserved=false,wheelObserved=false,cancelObserved=false,lastBox="";
  function pointerSample(clientX,clientY,down,focused,wheel=0){
    const r=canvas.getBoundingClientRect(),w=api.face_width(),h=api.face_height();
    const boxKey=[r.left,r.top,r.width,r.height].join(",");
    if(lastBox!==boxKey){
      if(lastBox!=="")api.face_pointer(0,0,0,0,0,0,0);
      lastBox=boxKey;
      const scale=Math.min(r.width/w,r.height/h);
      console.info("BIAS0 BROWSER VIEWPORT: CSS box",r.width,r.height,
        "logical",w,h,"content", (r.width-w*scale)/2,(r.height-h*scale)/2,w*scale,h*scale);
    }
    const changed=api.face_pointer(clientX-r.left,clientY-r.top,r.width,r.height,wheel,down?1:0,focused?1:0);
    return changed;
  }
  function cancelPointer(event){
    if(!ready||failed)return;
    if(event?.isTrusted&&!cancelObserved){cancelObserved=true;console.info("BIAS0 BROWSER: observed cancellation signal");}
    const id=pointerId;pointerId=null;
    api.face_pointer(0,0,0,0,0,0,0);
    if(id!==null&&canvas.hasPointerCapture(id))canvas.releasePointerCapture(id);
  }
  function pointerEvent(e){
    if(!ready||failed||e.pointerType!=="mouse")return;
    if(pointerId!==null&&e.pointerId!==pointerId)return;
    if(e.isTrusted&&!pointerObserved){
      pointerObserved=true;console.info("BIAS0 BROWSER: observed mouse-class pointer; physical identity unknown");
    }
    try{
      if(e.type==="pointerdown"){
        if(e.button!==0)return;
        e.preventDefault();focus();
        pointerId=e.pointerId;
        try{canvas.setPointerCapture(pointerId);}
        catch(_){cancelPointer();report("Pointer capture unavailable; keyboard remains available.",true);return;}
      }
      const changed=pointerSample(e.clientX,e.clientY,(e.buttons&1)!==0,document.hasFocus()&&document.activeElement===canvas);
      if(e.isTrusted&&!buttonObserved&&(api.face_pointer_flags()&6)!==0){
        buttonObserved=true;console.info("BIAS0 BROWSER: observed logical primary transition");
      }
      if(changed===1)paint();
      if(e.type==="pointerup"&&e.button===0&&pointerId!==null){
        const id=pointerId;pointerId=null;
        if(canvas.hasPointerCapture(id))canvas.releasePointerCapture(id);
      }
    }catch(err){cancelPointer();fail(err);}
  }
  function pointerWitness(expect){
    const r=canvas.getBoundingClientRect(),w=api.face_width(),h=api.face_height();
    const scale=Math.min(r.width/w,r.height/h),left=(r.width-w*scale)/2,top=(r.height-h*scale)/2;
    api.face_pointer(0,0,0,0,0,0,0);
    pointerSample(r.left+left+368*scale,r.top+top+198*scale,false,true);
    expect((api.face_pointer_flags()&33)===33&&Math.abs(api.face_pointer_x()-368)<.001&&Math.abs(api.face_pointer_y()-198)<.001,"CSS viewport transform");
    pointerSample(r.left+left+368*scale,r.top+top+198*scale,true,true);
    expect((api.face_pointer_flags()&3)===3,"logical primary press");
    pointerSample(r.right+10,r.bottom+10,false,true);
    expect((api.face_pointer_flags()&5)===4,"captured outside release");
    api.face_pointer(0,0,0,0,0,0,0);
    expect((api.face_pointer_flags()&8)===8,"focus cancellation");
    api.face_pointer(0,0,1200,1000,0,0,1);
    expect((api.face_pointer_flags()&1)===0,"letterbox rejection");
    api.face_pointer(0,0,0,0,0,0,0);
    console.info("BIAS0 BROWSER POINTER PASS: actual CSS box transform, press, outside release, cancel, letterbox (synthetic input).");
  }
  function open(bytes){
    if(bytes.length>api.web_input_limit()){report("World exceeds the 1 MiB limit.",true);return;}
    if(api.face_open(bytesIn(bytes))!==1){report("World admission or attachment refused.",true);return;}
    admitted=true;paint();controls();report(edition?"Click screen to type.":"FACE / browser specimen · Click screen to type.");focus();
  }
  // A web edition admits only bounded same-origin, relative public resources.
  function resource(base,path){
    if(typeof path!=="string"||! /^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.json$/.test(path))throw Error("Invalid edition resource path");
    const url=new URL(path,base);
    if(url.origin!==location.origin)throw Error("Cross-origin edition resource");
    return url;
  }
  async function bounded(url,limit){
    const r=await fetch(url,{credentials:"omit",redirect:"error",cache:"no-cache"});
    if(!r.ok||!r.body)throw Error("Resource unavailable: "+r.status);
    const reader=r.body.getReader(),chunks=[];let size=0;
    try{
      while(true){const {done,value}=await reader.read();if(done)break;
        size+=value.length;if(size>limit){await reader.cancel();throw Error("Resource exceeds limit");}
        chunks.push(value);}
    }finally{reader.releaseLock();}
    const bytes=new Uint8Array(size);let at=0;
    for(const chunk of chunks){bytes.set(chunk,at);at+=chunk.length;}
    return bytes;
  }
  async function selectTheme(index){
    const serial=++themeSerial;
    if(index===-1){
      if(api.face_theme(0)!==1)throw Error("Default theme refused");
      document.documentElement.style.removeProperty("--edition-bg");
      document.documentElement.style.removeProperty("--edition-panel");
      document.documentElement.style.removeProperty("--edition-accent");
      document.documentElement.style.removeProperty("--edition-text");
      paint();return;
    }
    const theme=edition.themes[index];
    const palette=await bounded(resource(editionBase,theme.palette),65536);
    if(serial!==themeSerial||failed)return;
    const prefix=enc.encode(theme.roles.join("\n")+"\n"),payload=new Uint8Array(prefix.length+palette.length);
    payload.set(prefix);payload.set(palette,prefix.length);
    if(api.face_theme(bytesIn(payload))!==1)throw Error("Native palette or theme refused");
    // Read native rendered pixels for the background; other browser chrome
    // stays deliberately neutral until semantic theme roles are exported.
    paint();
    const pixelPtr=api.face_pixels();
    const px=new Uint8Array(mem.memory.buffer,pixelPtr,4);
    document.documentElement.style.setProperty("--edition-bg",`rgb(${px[0]},${px[1]},${px[2]})`);
    report("Theme: "+theme.label);
  }
  async function initEdition(){
    if(!editionPath)return;
    if(!/^editions\/[a-z0-9_-]+\/edition\.json$/.test(editionPath))throw Error("Invalid edition address");
    const url=resource(location.href,editionPath);
    editionBase=new URL(".",url);
    const data=JSON.parse(dec.decode(await bounded(url,16384)));
    if(data.format!=="stein.web.edition"||data.version!==1||typeof data.title!=="string"||! /^[ -~]{1,48}$/.test(data.title)||!Array.isArray(data.themes)||data.themes.length>16)throw Error("Edition format refused");
    resource(editionBase,data.world);
    for(const t of data.themes){
      if(!t||typeof t.label!=="string"||t.label.length>64||!Array.isArray(t.roles)||t.roles.length!==4||t.roles.some(x=>typeof x!=="string"||! /^[ -~]{1,130}$/.test(x)))throw Error("Invalid theme declaration");
      resource(editionBase,t.palette);
    }
    if(!Number.isInteger(data.defaultTheme)||data.defaultTheme < -1||data.defaultTheme>=data.themes.length)throw Error("Invalid default theme");
    if(!api.face_edition||!api.face_theme||api.face_edition(bytesIn(enc.encode(data.title)))!==1)throw Error("Edition requires WEB2 runtime");
    edition=data;document.title=data.title;document.body.dataset.edition="true";
    $("tools").hidden=true;$("tools-toggle").hidden=false;
    const choices=$("theme");choices.hidden=false;
    for(const [i,t] of data.themes.entries()){const option=document.createElement("option");option.value=String(i);option.textContent=t.label;choices.append(option);}
    choices.value=String(data.defaultTheme);
  }
  async function demo(){
    const url=edition?resource(editionBase,edition.world):new URL("demo.json",location.href);
    open(await bounded(url,api.web_input_limit()));
    if(!admitted)throw Error("Initial world admission refused");
  }
  function witness(){
    const expect=(ok,label)=>{if(!ok)throw Error("WEB1 witness: "+label);};
    const paste=s=>expect(api.face_paste(bytesIn(enc.encode(s)))===1,"paste draft");
    const press=k=>expect(api.face_key(k)===1,"key "+k);
    const snapshot=()=>{expect(api.web_export_world()===1,"export");return JSON.parse(dec.decode(bytesOut()));};
    const initial=snapshot();
    expect(api.face_boot_begin(10)===1&&api.face_boot_phase()===1,"First Light begins");
    const bootPixels=frameSnapshot();
    expect(api.face_key(97)===1&&api.face_draft_length()===0,"boot consumes command keys");
    expect(api.face_paste(bytesIn(enc.encode("look")))===0,"boot refuses paste");
    expect(api.face_tick(11.7)===1&&api.face_boot_phase()===2,"DOGS welcome");
    expect(frameSnapshot().some((v,i)=>v!==bootPixels[i]),"distinct boot frames");
    expect(api.face_key(256)===1&&api.face_boot_phase()===0&&api.face_draft_length()===0,"skip consumed");
    expect(api.face_boot_begin(20)===0&&JSON.stringify(snapshot())===JSON.stringify(initial),"boot once, world unchanged");
    console.info("BIAS1 WEB FIRST LIGHT PASS: shared artwork, phases, input isolation, skip, unchanged world.");
    pointerWitness(expect);
    expect(api.face_width()===1088&&api.face_height()===760,"logical dimensions");
    const first=frameSnapshot();
    expect(first[0]===12&&first[1]===19&&first[2]===17&&first[3]===255,"native palette");
    expect(api.face_paste(bytesIn(enc.encode("é█📍")))===0,"non-ASCII command paste refused");
    expect(api.face_draft_length()===0,"refusal preserves empty draft");
    // The real shared completion control, driven through the CSS viewport
    // adapter. Multiple choices permit observing a passive row selection.
    paste("examine ");
    press(257);
    expect(api.face_choices()>1,"pointer completion specimen");
    const b=canvas.getBoundingClientRect(),scale=Math.min(b.width/1088,b.height/760);
    const px=b.left+(b.width-1088*scale)/2+40*scale;
    const count=Math.min(api.face_choices(),6),rowY=606-count*48-12+6+48+8;
    const py=b.top+(b.height-760*scale)/2+rowY*scale;
    pointerSample(px,py,false,true);
    pointerSample(px,py,true,true);
    expect(pointerSample(px,py,false,true)===1&&api.face_selected_choice()===1,"passive FACE row activation");
    expect(api.face_draft_length()===8&&JSON.stringify(snapshot())===JSON.stringify(initial),"pointer leaves draft/world unchanged");
    const selected=api.face_selected_choice(),choices=api.face_choices();
    press(272);expect(api.face_inspector_active()===1,"retained choice inspector");
    press(256);press(257);press(97);
    expect(api.face_paste(bytesIn(enc.encode("look")))===0,"inspection refuses paste");
    expect(api.face_draft_length()===8&&api.face_choices()===choices&&api.face_selected_choice()===selected,"inspection preserves draft and choice");
    press(258);expect(api.face_inspector_active()===0,"inspection closes");
    expect(JSON.stringify(snapshot())===JSON.stringify(initial),"inspection leaves world unchanged");
    console.info("FACE A4 WEB PASS: retained inspection, modal input isolation, unchanged world.");
    press(258);press(258);
    console.info("FACE0 BROWSER POINTER PASS: passive completion row, CSS mapping, no submission (synthetic input).");
    paste("read handbook wel");
    press(257);expect(api.face_choices()>0,"native completion panel");
    press(257);expect(api.face_draft_length()>17,"accepted completion");
    expect(snapshot().turn===initial.turn,"completion passive");
    press(256);expect(api.face_draft_length()===0,"submitted draft");
    press(269);press(258);
    paste("pet marmalade");press(256);
    expect(snapshot().things.find(t=>t.keyword==="marmalade").axes.find(a=>a.name==="annoyance").value===10,"real conditional world");
    paste("/dig north Workshop");press(256);paste("north");press(256);
    const saved=snapshot();expect(saved.rooms[saved.player.room].name==="Workshop","authoring and travel");
    const next=frameSnapshot();
    expect(next.some((v,i)=>v!==first[i]),"surface changes after commands");
    press(271);expect(api.web_active()===0,"detach");
    expect(api.face_resume()===1,"resume");
    paint();controls();report("WEB1 BROWSER PASS: pixels, keyboard, passive completion, help, authoring, detach/resume.");
    console.info(status.textContent);
  }
  try{
    mem=new odin.WasmMemoryInterface();mem.setIntSize(4);
    const r=await fetch("stein.wasm");if(!r.ok)throw Error("WASM unavailable: "+r.status);
    const result=await WebAssembly.instantiate(await r.arrayBuffer(),odin.setupDefaultImports(mem,null,mem.memory));
    api=result.instance.exports;mem.setExports(api);
    if(!api.memory||!api._start||!api.face_pixels||!api.face_boot_begin||!api.face_boot_phase)throw Error("Expected WEB1 Odin module");
    mem.setMemory(api.memory);api._start();ready=true;
    canvas.width=api.face_width();canvas.height=api.face_height();
    await initEdition();
    await demo();
    if(edition)await selectTheme(edition.defaultTheme);
    const testing=!edition&&new URLSearchParams(location.search).get("test")==="1";
    initializing=false;
    if(!testing){
      if(api.face_boot_begin(performance.now()/1000)!==1)throw Error("Startup presentation refused");
      report("First Light · Enter / Esc to continue");
    }
    paint();controls();
    const box=canvas.getBoundingClientRect();
    console.info("BIAS0 BROWSER: CSS box",box.width,box.height,"logical",api.face_width(),api.face_height(),"contain; mouse-class absolute/primary/wheel/focus declared; touch/gamepad/relative adapters unsupported");
    for(const type of ["pointerdown","pointermove","pointerup"])canvas.addEventListener(type,pointerEvent);
    canvas.addEventListener("pointercancel",cancelPointer);
    canvas.addEventListener("lostpointercapture",e=>{if(pointerId!==null)cancelPointer(e);});
    canvas.addEventListener("blur",cancelPointer);
    window.addEventListener("blur",cancelPointer);
    if(testing)witness();
    canvas.addEventListener("keydown",e=>{
      if(e.ctrlKey||e.metaKey||e.altKey)return;
      const code=keyCodes[e.key]??(e.key.length===1&&e.key.charCodeAt(0)>=32&&e.key.charCodeAt(0)<=126?e.key.charCodeAt(0):null);
      if(code===null)return;e.preventDefault();
      if(e.repeat&&(code===256||code===258||code===272))return;
      key(code);
    });
    canvas.addEventListener("paste",e=>{
      e.preventDefault();
      const data=enc.encode(e.clipboardData?.getData("text/plain")??"");
      if(data.length>4096){report("Paste exceeds 4096 bytes.",true);return;}
      call(()=>{if(api.face_paste(bytesIn(data))!==1)report("Paste refused: printable ASCII only.",true);});
    });
    canvas.addEventListener("wheel",e=>{
      e.preventDefault();
      if(!ready||failed)return;
      pointerSample(e.clientX,e.clientY,(e.buttons&1)!==0,document.hasFocus()&&document.activeElement===canvas,-Math.sign(e.deltaY));
      // Preserve page scroll inside the logical viewport, not its letterbox.
      if((api.face_pointer_flags()&1)!==0&&e.deltaY!==0){
        if(e.isTrusted&&!wheelObserved){wheelObserved=true;console.info("BIAS0 BROWSER: observed wheel");}
        key(e.deltaY<0?267:268);
      }
    },{passive:false});
    $("focus").onclick=focus;
    $("tools-toggle").onclick=()=>{const tools=$("tools");tools.hidden=!tools.hidden;$("tools-toggle").setAttribute("aria-expanded",String(!tools.hidden));};
    $("theme").onchange=async()=>{const select=$("theme"),prior=select.dataset.applied??String(edition.defaultTheme);select.disabled=true;try{await selectTheme(Number(select.value));select.dataset.applied=select.value;}catch(err){select.value=prior;report(err.message,true);}finally{select.disabled=false;focus();}};
    for(const b of document.querySelectorAll("[data-key]"))b.onclick=()=>{key(Number(b.dataset.key));focus();};
    $("resume").onclick=()=>call(()=>{if(api.face_resume()!==1)report("Attach refused.",true);focus();});
    $("save").onclick=()=>call(()=>{
      if(api.web_export_world()!==1){report("Export refused.",true);return;}
      const url=URL.createObjectURL(new Blob([bytesOut()],{type:"application/json"}));
      const a=document.createElement("a");a.href=url;a.download="stein-world.json";a.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);report("World download requested. Keep the file to reopen it.");
    });
    $("open").onclick=()=>$("file").click();
    $("file").onchange=async()=>{
      const f=$("file").files[0];$("file").value="";
      if(!f||(admitted&&!confirm("Replace this world? Download your current world first.")))return;
      if(f.size>api.web_input_limit()){report("File exceeds 1 MiB.",true);return;}
      try{const bytes=new Uint8Array(await f.arrayBuffer());call(()=>open(bytes));}catch(err){report("Read failed: "+err.message,true);}
    };
    $("reset").onclick=async()=>{if(admitted&&!confirm(edition?"Restart this world? Unsaved session changes will be lost.":"Start a fresh demo? Download your current world first."))return;try{await demo();}catch(err){fail(err);}};
    window.addEventListener("beforeunload",e=>{if(!edition&&admitted&&!failed){e.preventDefault();e.returnValue="";}});
    function tick(now){
      if(failed)return;
      try{
        const was=booting();
        if(api.face_tick(now/1000)===1)paint();
        if(was&&!booting()){controls();report("Click screen to type.");}
      }catch(err){fail(err);return;}
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }catch(err){fail(err);}
})();
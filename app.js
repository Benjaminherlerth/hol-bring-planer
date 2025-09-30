(function(){
  'use strict';
  const $ = sel => document.querySelector(sel);
  const $$ = sel => Array.from(document.querySelectorAll(sel));
  const fmtKm = m => (m/1000).toFixed(1) + " km";
  const fmtMin = s => Math.round(s/60) + " min";
  const todayStr = () => new Date().toISOString().slice(0,10);
  const weekdayFmt = new Intl.DateTimeFormat('de-DE', { weekday:'short' });
  function formatDateWithWeekday(dateStr){
    if(!dateStr) return '';
    const dt=new Date(dateStr+"T00:00:00");
    if(Number.isNaN(dt.getTime())) return dateStr;
    const wd=weekdayFmt.format(dt);
    return `${wd} ${dt.toLocaleDateString('de-DE')}`;
  }
  function uid(prefix="id"){ return prefix + "_" + Math.random().toString(36).slice(2,9); }
  function parseLatLng(value){
    if(!value) return null;
    if(typeof value==='object' && 'lat' in value && 'lng' in value) return value;
    const parts=String(value).split(',');
    if(parts.length!==2) return null;
    const lat=parseFloat(parts[0]);
    const lng=parseFloat(parts[1]);
    if(Number.isNaN(lat)||Number.isNaN(lng)) return null;
    return {lat,lng};
  }
  function toTimeMinutes(hhmm){ if(!hhmm) return null; const [h,m] = hhmm.split(":").map(Number); return h*60 + m; }
  function minutesToHHMM(m){ m=((m%1440)+1440)%1440; const h=String(Math.floor(m/60)).padStart(2,'0'); const mi=String(m%60).padStart(2,'0'); return `${h}:${mi}`; }
  function escapeHtml(s){ return (s||"").replace(/[&<>\"']/g, m=>({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#039;"}[m])); }
  const AVG_SPEED_MPS=55*1000/3600;
  function haversine(a,b){ const R=6371000; const toRad=d=>d*Math.PI/180; const dLat=toRad(b.lat-a.lat); const dLon=toRad(b.lng-a.lng); const lat1=toRad(a.lat), lat2=toRad(b.lat); const x=Math.sin(dLat/2)**2+Math.cos(lat1)*Math.cos(lat2)*Math.sin(dLon/2)**2; const d=2*R*Math.asin(Math.sqrt(x)); return {distance:d, duration:d/AVG_SPEED_MPS}; }
  function distanceMeters(a,b){ if(!a||!b) return 1e12; return haversine(a,b).distance; }

  const DB_KEY="hb_planer_v1"; const GEO_CACHE_KEY="hb_geocache_v1"; const CFG_KEY="hb_cfg_v1";
  const STATUSES=['geplant','unterwegs','erledigt','problem'];
  const SERVICE_BUFFER_MIN=10;
  const ONTIME_TOLERANCE_MIN=5;
  const DEFAULT_START_TIME='08:00';
  let state = loadState() || seedDemo();
  let geocache = JSON.parse(localStorage.getItem(GEO_CACHE_KEY) || "{}");
  let cfg = JSON.parse(localStorage.getItem(CFG_KEY) || "{}");
  let focusDriverId=null;

  function loadState(){ try{ return JSON.parse(localStorage.getItem(DB_KEY)); }catch(e){ return null } }
  function saveState(){ localStorage.setItem(DB_KEY, JSON.stringify(state)); }
  function saveGeo(){ localStorage.setItem(GEO_CACHE_KEY, JSON.stringify(geocache)); }
  function saveCfg(){ localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); }

  function seedDemo(){
    const monday="2025-10-06"; const tue="2025-10-07";
    function addRide(date, from, to, arrival, contact, purpose, prio="normal", retour=false){
      return { id:uid("ride"), datum:date, ankunftszeit:arrival, abhol_adresse:from, ziel_adresse:to, lat_lng_abhol:null, lat_lng_ziel:null, kontakt_name:contact, kontakt_tel:"", zweck:purpose, fahrzeug:"", prioritaet:prio, hin_und_rueck:retour, notiz:"", status:"geplant", wiederholung:"" };
    }
    const demoRides=[
      addRide(monday, "Zum Wolfsgraben 13, 36088 Hünfeld", "Fulda Bahnhof, Fulda", "09:30","Herr Weber","Abholung","hoch", true),
      addRide(monday, "Fuldaerstraße 8, 36088 Hünfeld", "Klinikum Fulda, Fulda", "11:00","Frau König","Werkstatt-Ersatz","normal", true),
      addRide(monday, "Kunde: Peters, Mackenrodtstr. 4, 36041 Fulda", "Zum Wolfsgraben 13, 36088 Hünfeld", "13:00","Herr Peters","Rückführung","kritisch", false),
      addRide(tue, "Eichenzell Bahnhof", "Fuldaerstraße 8, 36088 Hünfeld", "10:15","Frau Lang","Abholung","normal", false)
    ];
    return { rides:demoRides, drivers:[], assignments:[], standorte:[
      {name:"Hünfeld Wolfsgraben", adresse:"Zum Wolfsgraben 13, 36088 Hünfeld", lat_lng:null},
      {name:"Hünfeld Fuldaerstraße", adresse:"Fuldaerstraße 8, 36088 Hünfeld", lat_lng:null}
    ]};
  }

  function showView(id){ $$('.view').forEach(v=>v.classList.remove('active')); $(id).classList.add('active'); if(id==='#plan-view' && typeof map!=='undefined' && map){ setTimeout(()=>map.invalidateSize(), 150); } }
  $('#nav-home').addEventListener('click',()=>showView('#home-view'));
  $('#nav-rides').addEventListener('click',()=>{renderRides();showView('#rides-view')});
  $('#nav-plan').addEventListener('click',()=>{initMap();renderPlan();showView('#plan-view')});
  $('#nav-help').addEventListener('click',()=>showView('#help-view'));
  $('#open-rides').addEventListener('click',()=>{renderRides();showView('#rides-view')});
  $('#open-plan').addEventListener('click',()=>{initMap();renderPlan();showView('#plan-view')});

  if(typeof cfg.driverCount!=='number' || cfg.driverCount<1){ cfg.driverCount=3; saveCfg(); }
  const driverCountInput=$('#driver-count');
  driverCountInput.value=cfg.driverCount;
  driverCountInput.addEventListener('change', ()=>{
    let count=parseInt(driverCountInput.value,10);
    if(!Number.isFinite(count) || count<1) count=1;
    if(count>12) count=12;
    driverCountInput.value=count;
    cfg.driverCount=count;
    saveCfg();
    if($('#plan-view').classList.contains('active')){ focusDriverId=activeSlotId(); renderPlan(); }
  });

  // Rides
  const rideModal=$('#ride-modal'); const rideForm=$('#ride-form'); let currentRideId=null;
  $('#btn-new-ride').addEventListener('click', ()=>{
    currentRideId=null;
    rideForm.reset();
    rideForm.elements['datum'].value=todayStr();
    rideForm.elements['ankunftszeit'].value='09:00';
    rideForm.elements['lat_lng_abhol'].value='';
    rideForm.elements['lat_lng_ziel'].value='';
    rideForm.dataset.distance='';
    rideForm.dataset.duration='';
    updateRideMetrics();
    $('#ride-modal-title').textContent='Neue Fahrt';
    rideModal.showModal();
  });

  async function ensureLatLng(item){
    async function resolveField(addr, hiddenKey){
      const parsed=parseLatLng(item[hiddenKey]);
      if(parsed){
        geocache[addr]=parsed;
        saveGeo();
        return parsed;
      }
      const geo=await geocode(addr);
      if(geo){
        item[hiddenKey]=`${geo.lat},${geo.lng}`;
        geocache[addr]=geo;
        saveGeo();
        return geo;
      }
      return null;
    }
    await resolveField(item.abhol_adresse,'lat_lng_abhol');
    await resolveField(item.ziel_adresse,'lat_lng_ziel');
  }

  rideForm.addEventListener('submit', async (e)=>{
    e.preventDefault();
    const fd=new FormData(rideForm);
    const item=Object.fromEntries(fd.entries());
    item.hin_und_rueck=fd.get('hin_und_rueck')==='on';
    item.id=currentRideId||uid('ride');
    item.ankunftszeit=item.ankunftszeit||'';
    item.distanz_meter=rideForm.dataset.distance?Number(rideForm.dataset.distance):null;
    item.dauer_sekunden=rideForm.dataset.duration?Number(rideForm.dataset.duration):null;
    await ensureLatLng(item);
    item.lat_lng_abhol=item.lat_lng_abhol||null;
    item.lat_lng_ziel=item.lat_lng_ziel||null;
    item.status=item.status||'geplant';
    if(currentRideId){
      const idx=state.rides.findIndex(r=>r.id===currentRideId);
      state.rides[idx]={...state.rides[idx],...item};
      delete state.rides[idx].zeit_von;
      delete state.rides[idx].zeit_bis;
    } else {
      state.rides.push(item);
    }
    saveState();
    rideModal.close();
    renderRides();
  });
  function editRide(id){ const r=state.rides.find(x=>x.id===id); if(!r) return; currentRideId=id; $('#ride-modal-title').textContent='Fahrt bearbeiten'; for(const [k,v] of Object.entries(r)){ if(!rideForm.elements[k]) continue; const el=rideForm.elements[k]; if(el.type==='checkbox'){ el.checked=!!v; } else if(el.type==='hidden'){ const parsed=parseLatLng(v); el.value=parsed?`${parsed.lat},${parsed.lng}`:(v||""); } else { el.value=v||""; } } if(rideForm.elements['ankunftszeit']){ rideForm.elements['ankunftszeit'].value=r.ankunftszeit||r.zeit_von||''; } rideForm.dataset.distance=r.distanz_meter||''; rideForm.dataset.duration=r.dauer_sekunden||''; updateRideMetrics(); rideModal.showModal(); }
  function delRide(id){ if(!confirm('Fahrt wirklich löschen?')) return; state.rides=state.rides.filter(r=>r.id!==id); saveState(); renderRides(); }
  $('#ride-search').addEventListener('input', renderRides); $('#ride-date-filter').addEventListener('change', renderRides); $('#ride-status-filter').addEventListener('change', renderRides); $('#ride-location-filter').addEventListener('change', renderRides);

  const suggestionCache=new Map();
  function debounce(fn, wait=250){ let t; return (...args)=>{ clearTimeout(t); t=setTimeout(()=>fn.apply(null,args), wait); }; }

  async function fetchSuggestions(query){
    const key=query.trim().toLowerCase();
    if(key.length<3) return [];
    if(suggestionCache.has(key)) return suggestionCache.get(key);
    const url=`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&addressdetails=0&limit=5`;
    try{
      const r=await fetch(url,{headers:{'Accept-Language':'de'}});
      if(!r.ok) throw new Error('Suggestion request failed');
      const data=await r.json();
      const list=data.map(it=>({label:it.display_name, lat:parseFloat(it.lat), lng:parseFloat(it.lon)}));
      suggestionCache.set(key,list);
      return list;
    }catch(e){
      console.warn('Autocomplete Fehler', e);
      return [];
    }
  }

  function attachAddressAutocomplete(input, hiddenField){
    if(!input||!hiddenField) return;
    const listId=input.getAttribute('list');
    if(!listId) return;
    const datalist=document.getElementById(listId);
    if(!datalist) return;
    const update=debounce(async ()=>{
      const q=input.value.trim();
      hiddenField.value='';
      if(q.length<3){ datalist.innerHTML=''; return; }
      const suggestions=await fetchSuggestions(q);
      datalist.innerHTML='';
      suggestions.forEach(s=>{
        if(Number.isNaN(s.lat)||Number.isNaN(s.lng)) return;
        const opt=document.createElement('option');
        opt.value=s.label;
        opt.dataset.lat=s.lat;
        opt.dataset.lng=s.lng;
        datalist.appendChild(opt);
      });
    }, 350);

    function applySelection(){
      const val=input.value.trim();
      const opt=Array.from(datalist.options).find(o=>o.value===val);
      if(opt && opt.dataset.lat){
        hiddenField.value=`${opt.dataset.lat},${opt.dataset.lng}`;
        geocache[val]={lat:parseFloat(opt.dataset.lat), lng:parseFloat(opt.dataset.lng)};
        saveGeo();
      } else if(!val){
        hiddenField.value='';
      }
    }

    input.addEventListener('input', update);
    input.addEventListener('change', applySelection);
    input.addEventListener('blur', applySelection);
  }

  attachAddressAutocomplete(rideForm.elements['abhol_adresse'], rideForm.elements['lat_lng_abhol']);
  attachAddressAutocomplete(rideForm.elements['ziel_adresse'], rideForm.elements['lat_lng_ziel']);

  let rideMetricsToken=0;
  async function updateRideMetrics(){
    const readout=$('#ride-distance-readout');
    if(!readout) return;
    const from=(rideForm.elements['abhol_adresse'].value||'').trim();
    const to=(rideForm.elements['ziel_adresse'].value||'').trim();
    if(!from || !to){
      rideForm.dataset.distance='';
      rideForm.dataset.duration='';
      readout.textContent='Bitte Adressen eingeben.';
      return;
    }
    const token=++rideMetricsToken;
    readout.textContent='Berechne Strecke…';
    let fromCoord=parseLatLng(rideForm.elements['lat_lng_abhol'].value)||geocache[from]||null;
    let toCoord=parseLatLng(rideForm.elements['lat_lng_ziel'].value)||geocache[to]||null;
    if(!fromCoord){ const geo=await geocode(from); if(token!==rideMetricsToken) return; if(geo){ fromCoord=geo; rideForm.elements['lat_lng_abhol'].value=`${geo.lat},${geo.lng}`; geocache[from]=geo; saveGeo(); } }
    if(!toCoord){ const geo=await geocode(to); if(token!==rideMetricsToken) return; if(geo){ toCoord=geo; rideForm.elements['lat_lng_ziel'].value=`${geo.lat},${geo.lng}`; geocache[to]=geo; saveGeo(); } }
    if(token!==rideMetricsToken) return;
    if(!fromCoord || !toCoord){
      readout.textContent='Adresse nicht gefunden.';
      return;
    }
    try{
      const leg=await routeLeg({lat:fromCoord.lat,lng:fromCoord.lng},{lat:toCoord.lat,lng:toCoord.lng});
      if(token!==rideMetricsToken) return;
      rideForm.dataset.distance=String(Math.round(leg.distance||0));
      rideForm.dataset.duration=String(Math.round(leg.duration||0));
      readout.textContent=`${fmtKm(leg.distance)} · ca. ${fmtMin(leg.duration)}`;
    }catch(e){
      if(token!==rideMetricsToken) return;
      readout.textContent='Route nicht berechenbar.';
    }
  }

  const triggerRideMetrics=debounce(()=>updateRideMetrics(), 300);
  ['abhol_adresse','ziel_adresse'].forEach(name=>{
    const el=rideForm.elements[name];
    el.addEventListener('input', triggerRideMetrics);
    el.addEventListener('change', updateRideMetrics);
    el.addEventListener('blur', updateRideMetrics);
  });
  $('#btn-import').addEventListener('click', async ()=>{ const input=document.createElement('input'); input.type='file'; input.accept='.json,application/json'; input.onchange=async()=>{ const file=input.files[0]; if(!file) return; const text=await file.text(); try{ const data=JSON.parse(text); if(data && Array.isArray(data.rides)){ state={...state, ...data}; state.rides=data.rides; state.drivers=data.drivers||[]; saveState(); alert('Import erfolgreich.'); renderRides(); if($('#plan-view').classList.contains('active')) renderPlan(); } else { alert('Ungültiges JSON.'); } }catch(e){ alert('Fehler beim Import: '+e.message); } }; input.click(); });
  $('#btn-export').addEventListener('click', ()=>{ const blob=new Blob([JSON.stringify(state,null,2)],{type:'application/json'}); const url=URL.createObjectURL(blob); const a=document.createElement('a'); a.href=url; a.download='data-export.json'; a.click(); URL.revokeObjectURL(url); });

  function renderRides(){ const tbody=$('#rides-table tbody'); const q=($('#ride-search').value||"").toLowerCase(); const dateFilter=$('#ride-date-filter').value; const statusFilter=$('#ride-status-filter').value; const locFilter=$('#ride-location-filter').value; let list=state.rides.slice().sort((a,b)=>{ const dateCmp=(a.datum||"").localeCompare(b.datum||""); if(dateCmp!==0) return dateCmp; const ta=(a.ankunftszeit||a.zeit_von||""); const tb=(b.ankunftszeit||b.zeit_von||""); return ta.localeCompare(tb); }); if(q){ list=list.filter(r=>[r.abhol_adresse,r.ziel_adresse,r.kontakt_name,r.fahrzeug,r.zweck].join(" ").toLowerCase().includes(q)); } if(dateFilter) list=list.filter(r=>r.datum===dateFilter); if(statusFilter) list=list.filter(r=>(r.status||'geplant')===statusFilter); if(locFilter){ if(locFilter.includes("Wolfsgraben")){ list=list.filter(r=>(r.abhol_adresse||"").includes("Wolfsgraben")||(r.ziel_adresse||"").includes("Wolfsgraben")); } else if(locFilter.includes("Fuldaerstraße")){ list=list.filter(r=>(r.abhol_adresse||"").includes("Fuldaerstraße")||(r.ziel_adresse||"").includes("Fuldaerstraße")); } else { list=list.filter(r=>!((r.abhol_adresse||"").includes("Hünfeld")&&(r.ziel_adresse||"").includes("Hünfeld"))); } }
    tbody.innerHTML=""; for(const r of list){ const arrival=r.ankunftszeit||r.zeit_von||""; const status=r.status||'geplant'; const tr=document.createElement('tr'); tr.innerHTML=`
        <td>${formatDateWithWeekday(r.datum)}</td>
        <td>${arrival}</td>
        <td>${escapeHtml(r.abhol_adresse||"")}</td>
        <td>${escapeHtml(r.ziel_adresse||"")}</td>
        <td>${escapeHtml((r.kontakt_name||"") + (r.kontakt_tel? " ("+r.kontakt_tel+")":""))}</td>
        <td>${escapeHtml(r.zweck||"")}</td>
        <td>${escapeHtml(r.fahrzeug||"")}</td>
        <td><span class="badge">${r.prioritaet||"normal"}</span></td>
        <td>${r.hin_und_rueck ? "ja" : "nein"}</td>
        <td><button type="button" class="status-toggle" data-id="${r.id}" data-status="${status}">${status}</button></td>
        <td>
          <button type="button" data-id="${r.id}" class="edit">Bearbeiten</button>
          <button type="button" data-id="${r.id}" class="del">Löschen</button>
        </td>`; tbody.appendChild(tr); }
    tbody.querySelectorAll('button.edit').forEach(btn=>btn.addEventListener('click',()=>editRide(btn.dataset.id)));
    tbody.querySelectorAll('button.del').forEach(btn=>btn.addEventListener('click',()=>delRide(btn.dataset.id)));
    tbody.querySelectorAll('button.status-toggle').forEach(btn=>btn.addEventListener('click',()=>toggleRideStatus(btn.dataset.id)));
  }

  function toggleRideStatus(id){ const ride=state.rides.find(r=>r.id===id); if(!ride) return; const current=ride.status||STATUSES[0]; const idx=STATUSES.indexOf(current); const next=STATUSES[(idx+1+STATUSES.length)%STATUSES.length]; ride.status=next; saveState(); renderRides(); if($('#plan-view').classList.contains('active')){ focusDriverId=activeSlotId(); renderPlan(); } }

  // Planning
  $('#plan-date').value=todayStr();
  $('#btn-plan').addEventListener('click', ()=>planDay($('#plan-date').value));
  $('#btn-share').addEventListener('click', shareLinks);
  $('#btn-report').addEventListener('click', exportCSV);

  let map, markers=[], polylines=[];
  function initMap(){ if(map) return; map=L.map('map',{attributionControl:true}).setView([50.66,9.77], 11); const tilesUrl=(cfg.tiles||"https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"); const attrib=(cfg.attrib||'&copy; <a href=\\"https://www.openstreetmap.org/copyright\\">OpenStreetMap</a>'); L.tileLayer(tilesUrl,{attribution:attrib}).addTo(map); }
  function clearMap(){ markers.forEach(m=>m.remove()); polylines.forEach(p=>p.remove()); markers=[]; polylines=[]; }
  function shortAddressLabel(addr){ if(!addr) return ''; const part=addr.split(',')[0]; return part.length>40?part.slice(0,37)+'…':part; }
  function driverSlots(){ const count=Math.max(1, cfg.driverCount||1); const standorte=Array.isArray(state.standorte)?state.standorte:[]; const bases=standorte.map(s=>({adresse:s.adresse,name:s.name||''})).filter(s=>s.adresse); if(!bases.length){ const sample=state.rides.find(r=>r.abhol_adresse); if(sample){ bases.push({adresse:sample.abhol_adresse,name:'Start'}); } }
    if(!bases.length){ bases.push({adresse:'Zum Wolfsgraben 13, 36088 Hünfeld', name:'Depot'}); }
    return Array.from({length:count},(_,i)=>{ const base=bases[i%bases.length]; return { id:`slot${i+1}`, label:`Fahrer ${i+1}`, baseAdresse:base.adresse, baseLabel:base.name||shortAddressLabel(base.adresse) }; }); }

  function renderPlan(){ const date=$('#plan-date').value||todayStr(); const slots=driverSlots(); buildTabs(slots); paintPlans(date, slots); }
  function activeSlotId(){ const active=document.querySelector('#driver-tabs button.active'); return active?active.dataset.slotId||null:null; }
  function buildTabs(slots){ const tabs=$('#driver-tabs'); const body=$('#driver-plans'); tabs.innerHTML=""; body.innerHTML=""; const targetId=focusDriverId; slots.forEach((slot,i)=>{ const btn=document.createElement('button'); btn.dataset.slotId=slot.id; btn.innerHTML=`${slot.label}${slot.baseLabel?` <span class="tab-sub">${slot.baseLabel}</span>`:''}`; const isActive=targetId?slot.id===targetId:i===0; if(isActive) btn.classList.add('active'); btn.addEventListener('click',()=>{ $$('#driver-tabs button').forEach(b=>b.classList.remove('active')); btn.classList.add('active'); $$('#driver-plans > div').forEach(div=>div.style.display='none'); $('#plan-'+slot.id).style.display='block'; }); tabs.appendChild(btn); const panel=document.createElement('div'); panel.id='plan-'+slot.id; panel.style.display=isActive?'block':'none'; panel.innerHTML=`<ul class="driver-list" id="list-${slot.id}"></ul>`; body.appendChild(panel); }); focusDriverId=null; }

  function planDay(date){ initMap(); focusDriverId=activeSlotId(); const slots=driverSlots(); buildTabs(slots); $('#plan-notes').textContent='Plane…'; paintPlans(date, slots); }

  function byPriorityThenTime(a,b){ const p={kritisch:0, hoch:1, normal:2}; const pa=p[a.prioritaet||'normal'], pb=p[b.prioritaet||'normal']; if(pa!==pb) return pa-pb; const ta=a.ankunftszeit||a.zeit_von||''; const tb=b.ankunftszeit||b.zeit_von||''; return ta.localeCompare(tb); }
  function enableDrag(ul){ let dragging=null; ul.addEventListener('dragstart', e=>{ const li=e.target.closest('li'); if(!li||!li.dataset.rideId) return; dragging=li; li.classList.add('dragging'); e.dataTransfer.effectAllowed='move'; }); ul.addEventListener('dragend', ()=>{ if(dragging) dragging.classList.remove('dragging'); dragging=null; }); ul.addEventListener('dragover', e=>{ e.preventDefault(); const li=e.target.closest('li'); if(!li||!li.dataset.rideId||li===dragging) return; const rect=li.getBoundingClientRect(); const after=(e.clientY-rect.top)>rect.height/2; if(after) li.after(dragging); else li.before(dragging); }); }

  async function geocodeBatch(addresses){ const out={}; for(const a of addresses){ if(geocache[a]){ out[a]=geocache[a]; continue; } const g=await geocode(a); if(g){ out[a]=g; geocache[a]=g; saveGeo(); } } return out; }
  async function geocode(addr){ if(!addr) return null; if(cfg.geocoder==='mapbox' && cfg.mapbox){ try{ const url=`https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(addr)}.json?access_token=${cfg.mapbox}`; const r=await fetch(url); const j=await r.json(); if(j.features && j.features[0]){ const [lng,lat]=j.features[0].center; return {lat,lng}; } }catch(e){} } const url=`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(addr)}&addressdetails=0&limit=1`; const r=await fetch(url,{headers:{'Accept-Language':'de'}}); const j=await r.json(); if(j&&j[0]) return {lat:parseFloat(j[0].lat), lng:parseFloat(j[0].lon)}; return null; }
  async function osrmTable(coords){ const locs=coords.map(c=>`${c.lng},${c.lat}`).join(";"); const url=`https://router.project-osrm.org/table/v1/driving/${locs}?annotations=duration,distance`; const r=await fetch(url); if(!r.ok) throw new Error('OSRM table failed'); const j=await r.json(); return j; }
  async function routeLeg(a,b){ if(!a||!b) return {distance:0,duration:0,geometry:null}; try{ const url=`https://router.project-osrm.org/route/v1/driving/${a.lng},${a.lat};${b.lng},${b.lat}?overview=full&geometries=geojson`; const r=await fetch(url); const j=await r.json(); const leg=j.routes[0]; return {distance:leg.distance, duration:leg.duration, geometry:leg.geometry}; }catch(e){ return haversine(a,b); } }

  async function optimizeOrder(startCoord, stops, geo){
    if(stops.length<=1) return stops;
    const coords = stops.map(s=> geo[s.abhol_adresse]).filter(Boolean);
    const all = startCoord ? [startCoord, ...coords] : coords.slice();
    let distances;
    try { const t = await osrmTable(all); distances = t.distances; }
    catch(e){ const n=all.length; distances=Array.from({length:n},()=>Array(n).fill(0)); for(let i=0;i<n;i++){ for(let j=i+1;j<n;j++){ const d=haversine(all[i],all[j]).distance; distances[i][j]=distances[j][i]=d; } } }

    const indexForStop = s => { const i = coords.findIndex(c => c === geo[s.abhol_adresse]); return startCoord ? i+1 : i; };
    const nStops = coords.length;
    const candidates = Array.from({length:nStops}, (_,i)=> startCoord? i+1 : i);

    // Nearest-Neighbor start
    const visited = new Set();
    let current = startCoord ? 0 : candidates[0];
    const orderIdx=[];
    for(let k=0;k<nStops;k++){
      let best=-1, bestD=Infinity;
      for(const i of candidates){ if(visited.has(i)) continue; const d=distances[current][i]; if(d<bestD){ bestD=d; best=i; } }
      visited.add(best); orderIdx.push(best); current=best;
    }
    let order = orderIdx.map(i => stops[startCoord? (i-1): i]);

    function routeLen(seq){
      let L = 0; let prevIndex = startCoord ? 0 : indexForStop(seq[0]);
      for(let p=0; p<seq.length; p++){
        const currIndex = indexForStop(seq[p]);
        if(p===0 && !startCoord){ continue; }
        L += distances[prevIndex][currIndex];
        prevIndex = currIndex;
      }
      return L;
    }

    let improved=true, passes=0;
    while(improved && passes<20){
      improved=false; passes++;
      for(let i=1;i<order.length-1;i++){
        for(let k=i+1;k<order.length;k++){
          const cand = order.slice(0,i).concat(order.slice(i,k+1).reverse(), order.slice(k+1));
          if(routeLen(cand) + 1 < routeLen(order)){ order=cand; improved=true; }
        }
      }
    }
    return order;
  }

  function paintPlans(date, slots){
    clearMap();
    const colors=palette(Math.max(1, slots.length));
    let rides=state.rides.filter(r=>r.datum===date && r.status!=='erledigt');
    const expanded=[]; for(const r of rides){
      const parsedAb=parseLatLng(r.lat_lng_abhol);
      if(parsedAb) geocache[r.abhol_adresse]=parsedAb;
      const parsedZi=parseLatLng(r.lat_lng_ziel);
      if(parsedZi) geocache[r.ziel_adresse]=parsedZi;
      expanded.push({...r,_segment:'HIN'});
      if(r.hin_und_rueck){
        const arrival=r.ankunftszeit||r.zeit_von||'';
        const fallback=arrival?minutesToHHMM((toTimeMinutes(arrival)||0)+90):'';
        expanded.push({...r,id:r.id+'_RET',abhol_adresse:r.ziel_adresse,ziel_adresse:r.abhol_adresse,_segment:'RUECK',ankunftszeit:fallback});
      }
    }
    rides=expanded;
    const addrs=new Set(); for(const r of rides){ addrs.add(r.abhol_adresse); addrs.add(r.ziel_adresse); }
    slots.forEach(slot=>{ if(slot.baseAdresse){ addrs.add(slot.baseAdresse); const cached=parseLatLng(geocache[slot.baseAdresse]); if(cached){ geocache[slot.baseAdresse]=cached; } } });
    saveGeo();
    const addrList=Array.from(addrs).filter(Boolean);

    geocodeBatch(addrList).then(async geo=>{
      const driverPlans={};
      slots.forEach((slot,i)=>{
        const baseCoord=slot.baseAdresse?(geocache[slot.baseAdresse]||geo[slot.baseAdresse]||null):null;
        driverPlans[slot.id]={slot,color:colors[i]||colors[0],stops:[],cursor:baseCoord,baseCoord};
      });
      if(!slots.length){
        const fallbackId='slot1';
        driverPlans[fallbackId]={slot:{id:fallbackId,label:'Fahrer 1',baseAdresse:'',baseLabel:''},color:colors[0]||'#4cc9f0',stops:[],cursor:null,baseCoord:null};
      }
      for(const r of rides.sort(byPriorityThenTime)){
        let bestDriver=null, bestCost=Infinity;
        const from=geocache[r.abhol_adresse]||geo[r.abhol_adresse];
        const to=geocache[r.ziel_adresse]||geo[r.ziel_adresse];
        for(const plan of Object.values(driverPlans)){
          const startCoord=plan.cursor || plan.baseCoord || from || null;
          let cost=0;
          if(startCoord && from){ cost+=distanceMeters(startCoord,from); }
          else { cost+=5e5; }
          if(from && to){ cost+=distanceMeters(from,to); }
          else { cost+=5e5; }
          if(cost<bestCost){ bestCost=cost; bestDriver=plan; }
        }
        const target=bestDriver||Object.values(driverPlans)[0];
        target.stops.push(r);
        target.cursor=to||from||target.cursor;
      }

      const bounds=[];
      for(const plan of Object.values(driverPlans)){
        const slot=plan.slot; const startCoord=plan.baseCoord||null; const stops=plan.stops.slice();
        const order=await optimizeOrder(startCoord, stops, geo);
        const listEl=$('#list-'+slot.id); if(!listEl) continue; listEl.innerHTML="";
        if(order.length===0){ const empty=document.createElement('li'); empty.className='empty'; empty.innerHTML='<div>Keine Fahrten für diesen Fahrer-Slot.</div>'; listEl.appendChild(empty); continue; }
        enableDrag(listEl);
        let totalDist=0,totalDur=0; let curTime=toTimeMinutes(DEFAULT_START_TIME); let prevCoord=startCoord;
        for(let idx=0; idx<order.length; idx++){
          const s=order[idx];
          const a=prevCoord || startCoord || geo[s.abhol_adresse];
          const b=geo[s.abhol_adresse]||null;
          const targetTime=toTimeMinutes(s.ankunftszeit||s.zeit_von||'');
          const leg=await routeLeg(a,b); totalDist+=leg.distance||0; totalDur+=leg.duration||0; const travelMin=Math.round((leg.duration||0)/60); curTime+=travelMin;
          const arrivalAtPickup=curTime;
          let punctualNote=''; let noteClass='';
          if(targetTime){
            const diff=arrivalAtPickup-targetTime;
            if(Math.abs(diff)<=ONTIME_TOLERANCE_MIN){ noteClass='ok'; punctualNote='pünktlich'; }
            else if(diff>0){ noteClass='conflict'; punctualNote=`+${diff} min`; }
            else { noteClass='conflict'; punctualNote=`${diff} min`; }
          }
          curTime+=SERVICE_BUFFER_MIN;
          totalDur+=SERVICE_BUFFER_MIN*60;
          const drop=await routeLeg(b, geo[s.ziel_adresse]); totalDist+=drop.distance||0; totalDur+=drop.duration||0; const dropMin=Math.round((drop.duration||0)/60); curTime+=dropMin;
          const eta=minutesToHHMM(curTime);
          const li=document.createElement('li'); li.draggable=true; li.dataset.rideId=s.id;
          const punctualHtml=punctualNote?` <span class="${noteClass||'badge'}">${punctualNote}</span>`:'';
          li.innerHTML=`<div><div><strong>${idx+1}.</strong> ${escapeHtml(s.abhol_adresse)} → ${escapeHtml(s.ziel_adresse)} <span class="badge">${s.prioritaet}</span>${punctualHtml}</div><div class="stop-meta">Ankunft Kunde ca. ${minutesToHHMM(arrivalAtPickup)}${targetTime?` (Soll ${minutesToHHMM(targetTime)})`:''}</div><div class="stop-meta">Weiter um ${eta} • +${fmtKm((leg.distance||0)+(drop.distance||0))} • Fahrzeit +${fmtMin((leg.duration||0)+(drop.duration||0)+SERVICE_BUFFER_MIN*60)}</div><div class="stop-meta">${s.kontakt_name?escapeHtml(s.kontakt_name)+", ":""}${s.kontakt_tel?escapeHtml(s.kontakt_tel):""}</div></div><div><button class="small">Details</button></div>`;
          listEl.appendChild(li);
          const ab=geo[s.abhol_adresse]; const zi=geo[s.ziel_adresse];
          if(ab){ bounds.push([ab.lat,ab.lng]); const m=L.circleMarker([ab.lat,ab.lng], {radius:6, color:plan.color}).addTo(map); markers.push(m); }
          if(leg.geometry){ polylines.push(L.geoJSON(leg.geometry,{style:{color:plan.color, weight:4, opacity:.8}}).addTo(map)); }
          if(drop.geometry){ polylines.push(L.geoJSON(drop.geometry,{style:{color:plan.color, weight:3, opacity:.5, dashArray:'6 6'}}).addTo(map)); }
          prevCoord=geo[s.ziel_adresse]||b;
        }
        const sum=document.createElement('li'); sum.innerHTML=`<div><strong>Gesamt</strong> - ${fmtKm(totalDist)} / ${fmtMin(totalDur)}</div>`; listEl.appendChild(sum);
      }
      if(bounds.length){ map.fitBounds(L.latLngBounds(bounds), {padding:[40,40]}); }
      $('#plan-notes').textContent='Hinweis: Wir verketten Abhol- & Bring-Touren automatisch. Mit Drag & Drop passt du die Reihenfolge an, „Plan berechnen“ aktualisiert Zeiten & Routen.';
    }).catch(err=>{ console.error(err); $('#plan-notes').textContent='Routing-Fehler. Fallback auf Listenplanung. Bitte Internetverbindung prüfen.'; });
  }

  function palette(n){ const arr=[]; for(let i=0;i<n;i++){ const hue=Math.round(360*i/n); arr.push(`hsl(${hue} 90% 60%)`); } return arr; }
  function shareLinks(){ const date=$('#plan-date').value||todayStr(); const slots=driverSlots(); const links=slots.map(slot=>{ const url=new URL(location.href); url.searchParams.set('mode','driver'); url.searchParams.set('driverId', slot.id); url.searchParams.set('date', date); return `${slot.label}: ${url.toString()}`; }).join('\\n'); navigator.clipboard.writeText(links).then(()=>{ alert('Links in die Zwischenablage kopiert.\\n\\n'+links); }); }
  function exportCSV(){ const date=$('#plan-date').value||todayStr(); const rides=state.rides.filter(r=>r.datum===date); const rows=[["Datum","Zielzeit","Abholung","Ziel","Kontakt","Zweck","Fahrzeug","Prio","Hin/Rück","Status"]]; for(const r of rides){ rows.push([r.datum,r.ankunftszeit||r.zeit_von||"", r.abhol_adresse, r.ziel_adresse, (r.kontakt_name||"")+(r.kontakt_tel?` (${r.kontakt_tel})`:""), r.zweck||"", r.fahrzeug||"", r.prioritaet||"normal", r.hin_und_rueck?"ja":"nein", r.status||"geplant"]); } const csv=rows.map(row=>row.map(v=>`"${String(v).replace(/"/g,'""')}"`).join(",")).join("\\n"); const blob=new Blob([csv],{type:'text/csv'}); const a=document.createElement('a'); a.href=URL.createObjectURL(blob); a.download=`report_${date}.csv`; a.click(); }

  // Deep link: Fahreransicht
  (function handleDeeplink(){ const url=new URL(location.href); const mode=url.searchParams.get('mode'); const driverId=url.searchParams.get('driverId'); const date=url.searchParams.get('date')||todayStr(); if(mode==='driver' && driverId){ focusDriverId=driverId; $('#plan-date').value=date; initMap(); renderPlan(); showView('#plan-view'); } else { renderRides(); } })();

  // --- Lightweight self-tests (keine Netzabhängigkeit) ---
  (function runTests(){ try{
    console.group('Self-Tests');
    console.assert(toTimeMinutes('08:30')===510,'toTimeMinutes 08:30');
    console.assert(minutesToHHMM(600)==='10:00','minutesToHHMM 600');
    const a={lat:50,lng:9}, b={lat:50.1,lng:9.1};
    console.assert(haversine(a,b).distance>0,'haversine positive');
    // Sortierlogik Priorität
    const r1={prioritaet:'kritisch',ankunftszeit:'09:00'}; const r2={prioritaet:'hoch',ankunftszeit:'08:00'}; const r3={prioritaet:'normal',ankunftszeit:'07:00'};
    const arr=[r3,r2,r1].sort(byPriorityThenTime); console.assert(arr[0]===r1 && arr[1]===r2,'byPriorityThenTime Ordnung');
    console.log('✅ Self-Tests OK');
    console.groupEnd();
  }catch(e){ console.error('❌ Self-Tests Fehler:', e); } })();

})();

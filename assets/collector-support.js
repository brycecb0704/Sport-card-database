/* Collector support and moderation UI; database permissions are enforced by RLS/RPC. */
(function () {
  "use strict";
  const safe = v => String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const byId = id => document.getElementById(id);
  const notify = (message,type="info") => typeof showToast === "function" ? showToast(message,type) : alert(message);
  function signedIn() { return typeof currentUser !== "undefined" && !!currentUser?.id; }
  function admin() { return typeof currentProfile !== "undefined" && AdminMode.isActive(); }
  function getCardId() {
    const card = typeof selectedCard === "undefined" ? null : selectedCard;
    if (!card) return null;
    const bridged = typeof getSupabaseCard === "function" ? getSupabaseCard(card.card_id) : null;
    return bridged?.id || (typeof card.id === "string" && /^[0-9a-f-]{36}$/i.test(card.id) ? card.id : null);
  }
  function mount() {
    if (byId("collectorHelpButton")) return;
    const header = document.querySelector(".header-actions");
    if (header) {
      const button = document.createElement("button");
      button.id = "collectorHelpButton";
      button.className = "btn collector-help-trigger";
      button.type = "button";
      button.textContent = "Help & feedback";
      button.addEventListener("click", () => openRequest());
      header.prepend(button);
    }
    const modal = document.createElement("div");
    modal.id = "collectorHelpModal";
    modal.className = "modal-backdrop hidden";
    modal.innerHTML = `<section class="modal collector-support-modal" role="dialog" aria-modal="true" aria-labelledby="collectorHelpTitle">
      <div class="modal-header"><h3 id="collectorHelpTitle">Help improve the collection</h3><button type="button" class="modal-close" id="collectorHelpClose" aria-label="Close">×</button></div>
      <div class="modal-body"><p class="collector-support-intro">Report a bug, request a card correction, or flag a price for review. Your request goes to the admin queue.</p>
      <form id="collectorHelpForm">
      <label for="collectorHelpCategory">Request type</label><select id="collectorHelpCategory" required>
      <option value="bug">Report a bug</option><option value="card_correction">Fix or update a card</option><option value="price_review">Review a card price</option><option value="feature_request">Suggest a feature</option><option value="other">Other feedback</option></select>
      <label for="collectorHelpSubject">Subject</label><input id="collectorHelpSubject" maxlength="160" minlength="3" required placeholder="Briefly describe the issue">
      <label for="collectorHelpDetails">Details</label><textarea id="collectorHelpDetails" maxlength="4000" minlength="3" rows="5" required placeholder="What happened, what should change, or what price evidence should we check?"></textarea>
      <p id="collectorHelpCard" class="muted"></p>
      <button type="submit" class="btn btn-primary" id="collectorHelpSubmit">Send to admin</button></form>
      <div id="collectorAdminQueue" hidden><h3>Admin review queue</h3><div id="collectorAdminItems"></div></div>
      </div></section>`;
    document.body.appendChild(modal);
    byId("collectorHelpClose").addEventListener("click", closeRequest);
    modal.addEventListener("click", event => { if(event.target === modal) closeRequest(); });
    byId("collectorHelpForm").addEventListener("submit", submitRequest);
    const cardFooter = document.querySelector("#cardDetailModal .modal-footer");
    if (cardFooter && !byId("collectorReportCard")) {
      const button = document.createElement("button");
      button.id = "collectorReportCard";
      button.type = "button";
      button.className = "btn";
      button.textContent = "Request card / price review";
      button.addEventListener("click", () => openRequest("card_correction",true));
      cardFooter.prepend(button);
    }
  }
  function openRequest(category="bug",cardContext=false) {
    mount();
    if(!signedIn()) { notify("Sign in to send feedback to the admin.","error"); return; }
    byId("collectorHelpTitle").textContent="Help improve the collection";
    byId("collectorHelpForm").hidden=false;
    byId("collectorHelpModal").querySelector(".collector-support-intro").hidden=false;
    byId("collectorHelpCategory").value=category;
    const cardId=cardContext?getCardId():null;
    byId("collectorHelpModal").dataset.cardId=cardId||"";
    byId("collectorHelpCard").textContent=cardContext
      ? cardId ? "This request will be linked to the selected card." : "Card not linked yet; include its name and number in the details."
      : "";
    byId("collectorHelpModal").classList.remove("hidden");
    byId("collectorHelpModal").classList.add("modal-open");
    byId("collectorAdminQueue").hidden=true;
    byId("collectorHelpSubject").focus();
  }
  function closeRequest() { byId("collectorHelpModal")?.classList.add("hidden"); byId("collectorHelpModal")?.classList.remove("modal-open"); }
  async function submitRequest(event) {
    event.preventDefault();
    if(!signedIn()) return notify("Sign in first.","error");
    const button=byId("collectorHelpSubmit");
    button.disabled=true;
    try {
      const cardId=byId("collectorHelpModal").dataset.cardId||null;
      const payload={
        user_id:currentUser.id,
        card_id:cardId,
        category:byId("collectorHelpCategory").value,
        subject:byId("collectorHelpSubject").value.trim(),
        details:byId("collectorHelpDetails").value.trim()
      };
      const {error}=await supabaseClient.from("support_requests").insert(payload);
      if(error) throw error;
      notify("Request sent to admin for review.","success");
      byId("collectorHelpForm").reset();
      closeRequest();
      if(admin()) void loadQueue();
    } catch(error) {
      notify("Could not send request. The admin database migration may not be deployed yet.","error");
      console.error("Support request failed",error);
    } finally {button.disabled=false;}
  }
  async function resolveReview(id){
    const {data,error}=await supabaseClient.from("support_requests").update({status:"resolved",reviewed_by:currentUser.id,updated_at:new Date().toISOString()}).eq("id",id).select("id").maybeSingle();
    if(error||!data)throw error||Error("Review status was not saved. Reopen the request to finish.");
  }
  const flags=[["numbered","Numbered"],["rookie","Rookie"],["insert_card","Insert"],["patch","Patch"],["relic","Relic"],["autographed","Autograph"],["short_print","Short print"],["variation","Variation"]];
  async function approveCard(card,requestId){
    if(!admin())throw Error("Enable Admin Mode first.");
    if(!card.name||!card.year_made||!card.card_number||!card.card_brand||!card.card_set_id||/\b(unknown|uncertain|unconfirmed|ambiguous)\b/i.test(String(card.parallel||""))||(card.numbered&&!card.print_run))throw Error("Card identity is incomplete. Use Review & correct before approving.");
    const payload={p_card_id:card.id,p_approve:true,p_parallel:card.parallel||"",p_print_run:card.print_run??null};
    for(const [key] of flags)payload["p_"+key]=card[key]===true;
    const {error}=await supabaseClient.rpc("admin_review_card_rarity",payload);if(error)throw error;
    await resolveReview(requestId);
  }
  const categories=[["","All requests"],["new_card_review","New cards"],["card_correction","Card corrections"],["price_review","Pricing"],["missing_set_review","Missing sets"],["bug","Bugs"],["feature_request","Features"],["other","Other"]];
  let queueFilter={status:"active",category:"",page:0,search:""},queueSeq=0,workspaceUser="",workspaceTab="queue";
  const pageSize=25;
  function workspace(){return byId("adminWorkspace");}
  function mountAdminWorkspace(container){
    if(!admin())return;
    const user=String(currentUser.id);
    if(workspaceUser!==user){workspaceUser=user;workspaceTab="queue";queueFilter={status:"active",category:"",page:0,search:""};queueSeq++;}
    if(container.querySelector("#adminWorkspace")){updateWorkspaceStats();return;}
    container.innerHTML=`<div id="adminWorkspace" class="admin-workspace">
      <div class="admin-welcome"><div><span class="collector-eyebrow">ADMINISTRATION</span><h3>Manage your card database</h3><p>Review submissions, correct catalog details, and monitor collectors without delaying card adds.</p></div><button class="btn" type="button" id="adminRefreshWorkspace">Refresh</button></div>
      <div class="admin-workspace-metrics" id="adminWorkspaceMetrics"></div>
      <div class="admin-workspace-tabs" role="group" aria-label="Admin sections">
      ${[["queue","Review queue"],["catalog","Catalog tools"],["users","Collectors"],["health","Catalog health"],["activity","Activity log"],["system","System status"]].map(([id,label])=>'<button type="button" data-admin-tab="'+id+'">'+label+'</button>').join("")}</div>
      <section data-admin-section="queue"><div class="admin-workspace-heading"><div><h3>Review queue</h3><p>New cards are available immediately. Confirm details or correct issues here.</p></div><button type="button" class="btn" id="adminReloadQueue">Reload requests</button></div>
      <div class="admin-queue-filters"><label>Category<select class="field" id="adminQueueCategory">${categories.map(([value,label])=>'<option value="'+value+'">'+label+'</option>').join("")}</select></label><label>Status<select class="field" id="adminQueueStatus"><option value="active">Open &amp; in review</option><option value="open">Open</option><option value="in_review">In review</option><option value="resolved">Resolved</option><option value="rejected">Rejected</option><option value="all">All statuses</option></select></label><label>Find on this page<input class="field" type="search" id="adminQueueSearch" placeholder="Player, request, collector…"></label></div>
      <div class="admin-queue-navigation"><span id="adminQueueCount" aria-live="polite"></span><div><button class="btn" type="button" id="adminQueuePrev">Previous</button><button class="btn" type="button" id="adminQueueNext">Next</button></div></div><div class="collector-review-actions"><button class="btn" type="button" id="adminSelectReviews">Select visible new-card reviews</button><button class="btn btn-primary" type="button" id="adminBulkConfirm">Confirm selected</button><span id="adminBulkResult" role="status"></span></div><div id="adminQueueItems" aria-live="polite"></div></section>
      <section data-admin-section="catalog" hidden><div class="admin-workspace-heading"><div><h3>Catalog tools</h3><p>Find an existing database card, open its profile, or check master catalog eligibility.</p></div><button class="btn" type="button" id="adminOpenCatalog">Open catalog</button></div><label>Search linked catalog cards<input class="field" type="search" id="adminCatalogSearch" placeholder="Player, year, set, card number…"></label><div id="adminCatalogResults"></div>
      <div class="admin-tool-panel" id="setTotalsAdmin"><h3>Set totals</h3><p>Refresh counts for every database set. Published totals can be recorded with a source.</p><button type="button" class="btn btn-primary" data-refresh-totals>Update all set totals</button><p data-totals-status role="status"></p><form><label>Find set<input class="field" data-set-search type="search" placeholder="Year, brand or set"></label><label>Set<select class="field" required></select></label><label>Published total including variations<input class="field" name="total" type="number" min="1" required></label><label>Source URL<input class="field" name="source" type="url" placeholder="https://" required></label><button class="btn" type="submit">Save published total</button></form></div><div class="admin-tool-panel" id="adminTeamRepairTool"><h3>Team baseline repair</h3><p>Recheck every catalog card against the team baseline. Clear matches are corrected automatically; uncertain team labels are kept below for review.</p><button id="adminTeamReconcileButton" type="button" class="btn btn-primary">Rescan catalog teams</button><p id="adminTeamReconcileStatus" role="status"></p><div id="adminTeamReconcileQueue"></div></div><div class="admin-tool-panel"><h3>Master catalog reward sync</h3><p>Compare existing Google Sheets bridge records with the master catalog. This does not change ownership.</p><button id="collectorSyncButton" type="button" class="btn btn-primary">Sync master catalog rewards</button><p id="collectorSyncStatus" role="status"></p></div></section>
      <section data-admin-section="users" hidden><div class="admin-workspace-heading"><div><h3>Collectors</h3><p>Current accounts and active inventory totals from the loaded database. Private purchase details are not shown.</p></div></div><p><a href="https://supabase.com/dashboard/project/nsctktkfwrxgerrjkqij/auth/users" target="_blank" rel="noopener noreferrer">Manage invitations and authentication in Supabase</a>. Passwords cannot be viewed.</p><div id="adminCollectorRows"></div></section>
      <section data-admin-section="health" hidden><div class="admin-workspace-heading"><div><h3>Catalog health</h3><p>Diagnostics from the loaded linked catalog and current price records. No automatic changes are made.</p></div></div><div id="adminHealthMetrics" class="admin-workspace-metrics"></div><label>Inspect<select class="field" id="adminHealthFilter"><option value="missing">Missing identity fields</option><option value="failed">No reliable price after lookup</option><option value="unpriced">No saved price attempt</option><option value="duplicate">Possible exact duplicates</option></select></label><div id="adminHealthRows"></div></section>
      <section data-admin-section="activity" hidden><div class="admin-workspace-heading"><div><h3>Admin activity</h3><p>Recent server-recorded moderation and account changes.</p></div><button type="button" class="btn" id="adminRefreshActivity">Refresh</button></div><div id="adminActivityRows"></div></section>
      <section data-admin-section="system" hidden><div class="admin-workspace-heading"><div><h3>System status</h3><p>Last loaded catalog and database information. This is not a live provider health check.</p></div><button type="button" class="btn" id="adminReloadData">Reload database</button></div><div id="adminSystemStatus"></div><div class="admin-tool-panel"><h3>Google Sheets write-back</h3><p id="adminSyncHealth" role="status">Not checked.</p><button class="btn" type="button" id="adminRefreshSync">Check sync status</button> <a href="https://github.com/brycecb0704/Sport-card-database/blob/main/google-apps-script/SETUP.md" target="_blank" rel="noopener noreferrer">Setup instructions</a></div></section>
      </div>`;
    if(typeof SetTotals!=="undefined")SetTotals.mountAdmin();
    byId("adminQueueCategory").value=queueFilter.category;byId("adminQueueStatus").value=queueFilter.status;byId("adminQueueSearch").value=queueFilter.search;
    byId("adminQueueCategory").onchange=e=>{queueFilter.category=e.target.value;queueFilter.page=0;void loadQueue();};
    byId("adminQueueStatus").onchange=e=>{queueFilter.status=e.target.value;queueFilter.page=0;void loadQueue();};
    byId("adminQueueSearch").oninput=e=>{queueFilter.search=e.target.value.trim().toLowerCase();filterQueueRows();};
    byId("adminQueuePrev").onclick=()=>{queueFilter.page=Math.max(0,queueFilter.page-1);void loadQueue();};
    byId("adminQueueNext").onclick=()=>{queueFilter.page++;void loadQueue();};
    byId("adminReloadQueue").onclick=()=>loadQueue();
    byId("adminSelectReviews").onclick=()=>{for(const box of byId("adminQueueItems").querySelectorAll("[data-bulk-review]"))if(!box.closest("article").hidden)box.checked=true;};
    byId("adminBulkConfirm").onclick=bulkConfirmReviews;
    byId("adminHealthFilter").onchange=renderHealth;
    byId("adminRefreshActivity").onclick=loadActivity;
    byId("adminRefreshSync").onclick=loadSyncHealth;
    byId("adminRefreshWorkspace").onclick=()=>{updateWorkspaceStats();if(workspaceTab==="queue")void loadQueue();};
    byId("adminOpenCatalog").onclick=()=>showScreen("catalog");
    byId("collectorSyncButton").onclick=()=>CollectorGame.syncMaster();
    byId("adminTeamReconcileButton").onclick=runTeamReconciliation;
    byId("adminCatalogSearch").oninput=renderCatalogTools;
    byId("adminReloadData").onclick=async()=>{if(!admin())return;const button=byId("adminReloadData");button.disabled=true;try{await loadDatabase();if(admin())updateWorkspaceStats();}finally{button.disabled=false;}};
    container.querySelectorAll("[data-admin-tab]").forEach(button=>button.onclick=()=>selectWorkspaceTab(button.dataset.adminTab));
    updateWorkspaceStats();selectWorkspaceTab(workspaceTab);
  }
  function selectWorkspaceTab(tab){
    if(!admin()||!workspace())return;workspaceTab=tab;
    workspace().querySelectorAll("[data-admin-tab]").forEach(b=>{const selected=b.dataset.adminTab===tab;b.classList.toggle("active",selected);b.setAttribute("aria-pressed",String(selected));});
    workspace().querySelectorAll("[data-admin-section]").forEach(e=>e.hidden=e.dataset.adminSection!==tab);
    if(tab==="queue")void loadQueue();
    if(tab==="catalog")renderCatalogTools();if(tab==="catalog")void loadTeamReconciliationQueue();
    if(tab==="users"||tab==="system")updateWorkspaceStats();
    if(tab==="health")renderHealth();if(tab==="activity")void loadActivity();if(tab==="system")void loadSyncHealth();
  }
  function updateWorkspaceStats(){
    if(!admin()||!workspace())return;
    const counts=new Map();
    for(const o of allOwnership){if(Number(o.quantity)<=0||!["Collection","For Sale"].includes(o.possession))continue;const c=counts.get(String(o.user_id))||{ids:new Set(),copies:0};c.ids.add(String(o.card_id));c.copies+=Number(o.quantity);counts.set(String(o.user_id),c);}
    const total=[...counts.values()].reduce((n,c)=>n+c.copies,0);
    byId("adminWorkspaceMetrics").innerHTML=[[allCards.length,"Catalog cards"],[allSets.length,"Card sets"],[allProfiles.length,"Collectors"],[total,"Owned copies"]].map(([n,label])=>'<div><span>'+safe(label)+'</span><strong>'+Number(n).toLocaleString()+'</strong></div>').join("");
    byId("adminCollectorRows").innerHTML=allProfiles.map(p=>{const c=counts.get(String(p.id));return '<div class="admin-directory-row"><div><strong>'+safe(p.display_name||p.username||"Collector")+'</strong><small>'+safe(p.username||"")+' · '+safe(p.role==="admin"?"Administrator":"Collector")+'</small></div><div><strong>'+Number(c?.copies||0).toLocaleString()+' copies</strong><small>'+Number(c?.ids.size||0).toLocaleString()+' unique cards</small></div></div>';}).join("")||"<p>No profiles loaded.</p>";
    byId("adminCollectorRows").querySelectorAll(".admin-directory-row").forEach((row,i)=>{
      const profile=allProfiles[i];if(!profile)return;
      const button=document.createElement("button");button.className="btn";button.type="button";button.textContent="Edit display name";row.appendChild(button);
      button.onclick=async()=>{if(!admin())return;const name=prompt("Correct collector display name",profile.display_name||profile.username);if(name===null||name.trim()===profile.display_name)return;if(!confirm("Save this collector's display name? Login credentials will not change."))return;button.disabled=true;try{const {error}=await supabaseClient.rpc("admin_update_collector_name",{p_user_id:profile.id,p_display_name:name.trim()});if(error)throw error;await loadDatabase();if(admin())updateWorkspaceStats();}catch(error){notify(String(error.message||error),"error");}finally{button.disabled=false;}};
    });
    const warnings=Array.isArray(databaseLoadErrors)?databaseLoadErrors:[];
    byId("adminSystemStatus").innerHTML='<div class="admin-tool-panel"><h3>Database load</h3><p>'+safe(warnings.length?"Some data sources reported errors.":"No errors reported during the last database load.")+'</p>'+warnings.map(e=>'<p><strong>'+safe(e.table)+'</strong> · '+safe(e.message)+'</p>').join("")+'</div><div class="admin-tool-panel"><h3>Shared catalog</h3><p>'+Number(allSupabaseCards.length).toLocaleString()+' linked Supabase card records. Pricing and identification settings remain unchanged.</p></div>';
  }
  async function loadTeamReconciliationQueue(){
    const target=byId("adminTeamReconcileQueue"),user=String(currentUser?.id||"");
    if(!target||!admin())return;
    target.textContent="Loading unmatched team labels…";
    try{
      const {data,error}=await supabaseClient.from("team_reconciliation_queue")
        .select("card_id,raw_team_name,status,created_at,cards(name,year_made,card_brand,card_series,card_number,card_id)")
        .eq("status","pending").order("created_at",{ascending:false}).limit(250);
      if(error)throw error;
      if(!target.isConnected||!admin()||String(currentUser.id)!==user)return;
      target.innerHTML=(data||[]).length
        ? "<h4>Needs review · "+data.length+(data.length===250?"+":"")+" cards</h4>"+data.map(row=>'<div class="admin-directory-row"><div><strong>'+safe(row.cards?.name||"Catalog card")+'</strong><small>'+safe([row.cards?.year_made,row.cards?.card_brand,row.cards?.card_series,row.cards?.card_number?"#"+row.cards.card_number:"",row.raw_team_name].filter(Boolean).join(" · "))+'</small></div></div>').join("")
        : "<p>No unmatched team labels are waiting for review.</p>";
    }catch(error){
      if(target.isConnected&&admin())target.textContent="Could not load the review list. Apply migrations 036 and 037, then retry.";
      console.error("Team reconciliation queue unavailable",error);
    }
  }
  let teamReconcileBusy=false;
  async function runTeamReconciliation(){
    const button=byId("adminTeamReconcileButton"),status=byId("adminTeamReconcileStatus"),user=String(currentUser?.id||"");
    if(!admin()||teamReconcileBusy)return;
    if(!confirm("Recheck all catalog team links? Known matches will be corrected. Unmatched labels will be saved for review and detached from the team link."))return;
    teamReconcileBusy=true;button.disabled=true;status.textContent="Checking catalog cards…";
    try{
      const {data,error}=await supabaseClient.rpc("admin_reconcile_catalog_teams");
      if(error)throw error;
      if(!admin()||String(currentUser.id)!==user)return;
      status.textContent="Checked "+Number(data?.scanned||0).toLocaleString()+" cards · corrected "+Number(data?.corrected||0).toLocaleString()+" team links · "+Number(data?.unmatched||0).toLocaleString()+" unmatched labels kept for review.";
      notify("Catalog team rescan complete.","success");
      await loadDatabase();
      if(admin()){updateWorkspaceStats();renderCatalogTools();await loadTeamReconciliationQueue();}
    }catch(error){
      if(admin()&&String(currentUser.id)===user){
        status.textContent="Rescan failed. Apply migrations 036 and 037, then retry.";
        notify("Team rescan failed: "+String(error?.message||error),"error");
      }
    }finally{teamReconcileBusy=false;if(button?.isConnected)button.disabled=false;}
  }
  function renderCatalogTools(){
    const target=byId("adminCatalogResults");if(!target||!admin())return;
    const q=String(byId("adminCatalogSearch")?.value||"").trim().toLowerCase();
    if(!q){target.innerHTML="<p class='muted'>Enter a player, year, set, or card number to find linked cards.</p>";return;}
    const terms=q.split(/\s+/), matches=allSupabaseCards.filter(c=>terms.every(t=>[c.name,c.year_made,c.card_brand,c.card_series,c.card_number,c.parallel].join(" ").toLowerCase().includes(t))).slice(0,30);
    target.innerHTML=matches.map((c,i)=>'<div class="admin-directory-row"><div><strong>'+safe(c.name)+'</strong><small>'+safe([c.year_made,c.card_brand,c.card_series,c.card_number?"#"+c.card_number:"Number missing",c.parallel].filter(Boolean).join(" · "))+'</small></div><button type="button" class="btn" data-admin-catalog-index="'+i+'">Open card</button></div>').join("")||"<p>No matching linked cards.</p>";
    target.querySelectorAll("[data-admin-catalog-index]").forEach(b=>b.onclick=()=>{if(admin()){const c=matches[Number(b.dataset.adminCatalogIndex)];const card=getCard(c?.card_id);if(card)openCardDetail(card);else notify("Card is not loaded. Reload database.","error");}});
  }
  let bulkRunning=false;
  async function bulkConfirmReviews(){
    if(!admin()||bulkRunning)return;
    const target=byId("adminQueueItems"),boxes=[...target.querySelectorAll("[data-bulk-review]:checked")].filter(b=>!b.closest("article").hidden);
    if(!boxes.length)return notify("Select new-card reviews after checking their identities.","info");
    if(!confirm("Confirm "+boxes.length+" selected cards as correct? Incomplete cards will be skipped."))return;
    const user=String(currentUser.id),button=byId("adminBulkConfirm"),status=byId("adminBulkResult");bulkRunning=true;button.disabled=true;let done=0;const failures=[];
    try{
      for(const box of boxes){
        if(!admin()||String(currentUser.id)!==user)break;
        try{const {data:card,error}=await supabaseClient.from("cards").select("*").eq("id",box.dataset.cardId).single();if(error||!card)throw error||Error("Card unavailable");if(!admin()||String(currentUser.id)!==user)break;await approveCard(card,box.dataset.bulkReview);applyReviewedCatalogCard({...card,verified:true,game_catalog_blocked:false},allSupabaseSets.find(x=>String(x.id)===String(card.card_set_id)));done++;}
        catch(error){failures.push((box.dataset.label||"Card")+": "+String(error.message||error));}
      }
      if(admin()&&String(currentUser.id)===user){await loadQueue();status.textContent=done+" confirmed"+(failures.length?"; "+failures.length+" skipped — "+failures.join("; "):"");void CollectorGame.refresh({force:true});}
    }finally{bulkRunning=false;button.disabled=false;}
  }
  function healthKey(c){
    const n=v=>String(v??"").trim().toLowerCase();
    if(!c.card_set_id||!n(c.card_number)||!n(c.name))return "";
    return JSON.stringify([n(c.name),c.card_set_id,c.sport_id,c.year_made,n(c.card_number),n(c.card_brand),n(c.parallel),n(c.variant_type),c.print_run??null,...flags.map(([k])=>!!c[k])]);
  }
  function renderHealth(){
    const target=byId("adminHealthRows");if(!target||!admin())return;
    const cards=allSupabaseCards,prices=new Map(),groups=new Map();
    for(const row of allPrices){if(!["ebay_active_asking","cardpricer_reference"].includes(row.source))continue;const k=String(row.card_id),v=prices.get(k)||[];v.push(row);prices.set(k,v);}
    const missing=cards.filter(c=>!c.card_number||!c.card_set_id||!c.card_brand||!c.year_made||!c.sport_id);
    const failed=cards.filter(c=>{const p=prices.get(String(c.id));return p?.length&&!p.some(r=>Number(r.estimated_value)>0);});
    const unpriced=cards.filter(c=>!prices.has(String(c.id)));
    for(const c of cards){const k=healthKey(c);if(!k)continue;const g=groups.get(k)||[];g.push(c);groups.set(k,g);}
    const duplicates=[...groups.values()].filter(g=>g.length>1);
    byId("adminHealthMetrics").innerHTML=[[missing.length,"Missing fields"],[failed.length,"Price attempts failed"],[unpriced.length,"Not priced yet"],[duplicates.length,"Duplicate groups"]].map(([n,label])=>'<div><span>'+safe(label)+'</span><strong>'+n.toLocaleString()+'</strong></div>').join("");
    const mode=byId("adminHealthFilter").value;
    const desc=c=>[c.year_made,c.card_brand,c.card_series,c.card_number?"#"+c.card_number:"Number missing",c.parallel,c.verified?"Verified":c.game_catalog_trusted?"Master catalog":"Unverified"].filter(Boolean).join(" · ");
    if(mode==="duplicate"){
      const shown=duplicates.slice(0,50);
      target.innerHTML="<p>Showing "+shown.length+" of "+duplicates.length+" candidate groups. Merges require a confirmed keeper, exact matching rarity, no conflicting ownership or price records, and a checked spreadsheet.</p>"+shown.map((g,i)=>'<div class="admin-tool-panel"><h3>'+safe(g[0].name)+'</h3>'+g.map(c=>'<p>'+safe(desc(c))+' · '+safe(c.card_id)+'</p>').join("")+'<button type="button" class="btn" data-merge-group="'+i+'">Review merge</button></div>').join("");
      target.querySelectorAll("[data-merge-group]").forEach(b=>b.onclick=async()=>{if(!admin())return;const g=shown[Number(b.dataset.mergeGroup)],keepers=g.filter(c=>(c.verified||c.game_catalog_trusted)&&!c.game_catalog_blocked),redundant=g.filter(c=>!c.verified&&!c.game_catalog_trusted&&c.source==="AI identified (unverified)");if(keepers.length!==1||redundant.length!==1)return notify("This group needs manual reconciliation; there is not exactly one confirmed keeper and one redundant AI record.","info");const keep=keepers[0],dup=redundant[0];if(!confirm("Keep "+keep.card_id+" and merge "+dup.card_id+"? Confirm that the redundant ID is not in the Google Sheets master catalog. Conflicting ownership, prices or history will block the merge."))return;b.disabled=true;try{const {error}=await supabaseClient.rpc("admin_merge_exact_duplicate",{p_keep:keep.id,p_duplicate:dup.id,p_sheet_checked:true});if(error)throw error;notify("Duplicate merged. Reloading database.","success");await loadDatabase();if(admin()){updateWorkspaceStats();renderHealth();}}catch(error){notify(String(error.message||error),"error");}finally{b.disabled=false;}});
      return;
    }
    const rows=({missing,failed,unpriced})[mode]||[],shown=rows.slice(0,75);
    target.innerHTML="<p>Showing "+shown.length+" of "+rows.length+" linked cards.</p>"+shown.map((c,i)=>'<div class="admin-directory-row"><div><strong>'+safe(c.name)+'</strong><small>'+safe(desc(c))+'</small></div><button type="button" class="btn" data-health-open="'+i+'">Open card</button>'+(mode!=="missing"?'<button type="button" class="btn" data-health-price="'+i+'">Retry price</button>':"")+'</div>').join("");
    target.querySelectorAll("[data-health-open]").forEach(b=>b.onclick=()=>{if(admin()){const c=getCard(shown[Number(b.dataset.healthOpen)].card_id);if(c)openCardDetail(c);}});
    target.querySelectorAll("[data-health-price]").forEach(b=>b.onclick=async()=>{if(!admin())return;b.disabled=true;try{await refreshCardPrice(shown[Number(b.dataset.healthPrice)].card_id,true);if(admin())renderHealth();}finally{b.disabled=false;}});
  }
  async function loadActivity(){
    const target=byId("adminActivityRows"),user=String(currentUser?.id||"");if(!target||!admin())return;
    target.textContent="Loading activity…";
    const {data,error}=await supabaseClient.from("admin_workspace_events").select("actor,action,summary,created_at").order("created_at",{ascending:false}).limit(100);
    if(!target.isConnected||!admin()||String(currentUser.id)!==user)return;
    target.innerHTML=error?"Activity unavailable. Apply migration 016.":(data||[]).map(r=>'<div class="admin-directory-row"><div><strong>'+safe(r.action)+'</strong><small>'+safe(r.summary)+'</small></div><small>'+safe(new Date(r.created_at).toLocaleString())+'</small></div>').join("")||"<p>No recorded admin activity yet.</p>";
  }
  async function loadSyncHealth(){
    const target=byId("adminSyncHealth"),user=String(currentUser?.id||"");if(!target||!admin())return;
    target.textContent="Checking sync status…";
    const {data,error}=await supabaseClient.from("catalog_sync_health").select("last_run_at,status,rows_added").maybeSingle();
    if(!target.isConnected||!admin()||String(currentUser.id)!==user)return;
    target.textContent=error?"Status unavailable. Apply migration 016 and configure the Apps Script sync.":!data?"No sync run has reported yet. Configure or update the Apps Script.":"Last report: "+new Date(data.last_run_at).toLocaleString()+" · "+data.status+" · "+data.rows_added+" new rows"+(Date.now()-Date.parse(data.last_run_at)>45*60000?" · No recent report":"");
  }
  function filterQueueRows(){
    const target=byId("adminQueueItems");if(!target)return;
    let visible=0;target.querySelectorAll(".collector-review-item").forEach(row=>{row.hidden=!!queueFilter.search&&!row.textContent.toLowerCase().includes(queueFilter.search);if(!row.hidden)visible++;});
    const message=byId("adminSearchEmpty");if(message)message.hidden=!queueFilter.search||visible>0;
  }
  async function loadQueue() {
    if(!admin())return;
    const target=byId("adminQueueItems")||byId("collectorAdminItems");
    if(!target)return;
    const dashboard=target.id==="adminQueueItems",seq=++queueSeq,user=String(currentUser.id);
    target.textContent="Loading requests…";
    let request=supabaseClient.from("support_requests")
      .select("id,user_id,card_id,card_set_id,category,subject,details,status,admin_note,created_at,cards(id,name,year_made,card_number,card_brand,card_series,parallel,verified,card_set_id,print_run,numbered)",{count:"exact"});
    const status=dashboard?queueFilter.status:"active";
    if(status==="active")request=request.in("status",["open","in_review"]);else if(status!=="all")request=request.eq("status",status);
    if(dashboard&&queueFilter.category)request=request.eq("category",queueFilter.category);
    const offset=dashboard?queueFilter.page*pageSize:0;
    const {data,error,count}=await request.order("created_at",{ascending:false}).order("id").range(offset,offset+pageSize-1);
    if(seq!==queueSeq||!admin()||String(currentUser.id)!==user||!target.isConnected)return;
    if(error){target.textContent="Admin queue unavailable: "+String(error.message||error);return;}
    if(dashboard){
      if(count>0&&offset>=count){queueFilter.page=Math.max(0,Math.ceil(count/pageSize)-1);return loadQueue();}
      byId("adminQueueCount").textContent=count===null?"Page "+(queueFilter.page+1):count===0?"0 requests":(offset+1)+"–"+Math.min(offset+(data||[]).length,count)+" of "+count+" requests";
      byId("adminQueuePrev").disabled=queueFilter.page===0;byId("adminQueueNext").disabled=count===null?(data||[]).length<pageSize:offset+pageSize>=count;
    }
    target.innerHTML=(data||[]).map(item=>`<article class="collector-review-item">
      <div class="collector-review-top"><strong>${safe(item.subject)}</strong><span>${safe(item.status)}</span></div>
      ${item.category==="new_card_review"&&item.card_id&&["open","in_review"].includes(item.status)?`<label style="display:flex;align-items:center;gap:8px"><input type="checkbox" data-bulk-review="${safe(item.id)}" data-card-id="${safe(item.card_id)}" data-label="${safe(item.cards?.name||item.subject)}"> Select for confirmation</label>`:""}
      <small>${safe(({new_card_review:"New card",card_correction:"User correction",missing_set_review:"Missing set",price_review:"Price review"})[item.category]||item.category)} · ${safe(new Date(item.created_at).toLocaleString())} · ${safe(getProfile(item.user_id)?.display_name||getProfile(item.user_id)?.username||"Collector")}</small>
      ${item.cards?`<div class="review-card-summary"><strong>${safe(item.cards.name)}</strong><span>${safe([item.cards.year_made,item.cards.card_brand,item.cards.card_series,item.cards.card_number?"#"+item.cards.card_number:"Number missing",item.cards.parallel||"Base",item.cards.print_run?"/"+item.cards.print_run:""].filter(Boolean).join(" · "))}</span></div>`:""}
      <p>${safe(item.details)}</p>
      ${item.card_set_id&&item.category==="missing_set_review"?`<small>Set UUID: ${safe(item.card_set_id)}</small>`:""}
      ${item.card_id?`<small>Card UUID: ${safe(item.card_id)}</small>`:""}
      <details class="admin-review-note"><summary>Review note (may be visible to submitter)</summary><label><textarea data-note="${safe(item.id)}" rows="2" aria-label="Review note (may be visible to submitter)">${safe(item.admin_note)}</textarea></label></details>
      <div class="collector-review-actions">
      ${item.card_id&&["new_card_review","card_correction"].includes(item.category)?`<button type="button" class="btn btn-primary" data-approve-card="${safe(item.card_id)}" data-review-id="${safe(item.id)}">✓ ${item.category==="new_card_review"?"Confirm as correct":"Confirm as correct"}</button>`:`<button class="btn" data-status="resolved" data-request="${safe(item.id)}">✓ Resolve</button>`}
      ${item.status==="open"?`<button class="btn" data-status="in_review" data-request="${safe(item.id)}">Mark in review</button>`:""}
      ${["resolved","rejected"].includes(item.status)?`<button class="btn" data-status="open" data-request="${safe(item.id)}">Reopen</button>`:`<button class="btn" data-status="rejected" data-request="${safe(item.id)}">Reject request</button>`}
      ${item.card_set_id&&item.category==="missing_set_review"&&["open","in_review"].includes(item.status)?`<button type="button" class="btn btn-primary" data-import-set="${safe(item.card_set_id)}">Import full checklist</button>`:""}
      ${item.card_id?`<button class="btn" data-verify="${safe(item.card_id)}" data-review-id="${safe(item.id)}">Review &amp; correct</button><button class="btn" data-reprice="${safe(item.card_id)}">Refresh price</button>`:""}
      </div></article>`).join("") || "<p>No requests yet.</p>";
    if(dashboard){target.insertAdjacentHTML("beforeend",'<p id="adminSearchEmpty" hidden>No requests on this page match your search.</p>');filterQueueRows();}
    target.querySelectorAll("[data-request]").forEach(button=>button.addEventListener("click",async()=>{
      if(!admin())return;
      if(button.dataset.status==="rejected"&&!confirm("Reject this request? This does not delete the card or ownership."))return;
      button.disabled=true;
      const id=button.dataset.request;
      const note=Array.from(target.querySelectorAll("[data-note]")).find(el=>el.dataset.note===id)?.value;
      const {error}=await supabaseClient.from("support_requests").update({status:button.dataset.status,...(note===undefined?{}:{admin_note:note}),reviewed_by:currentUser.id,updated_at:new Date().toISOString()}).eq("id",id);
      if(error){button.disabled=false;return notify(error.message,"error");}
      notify("Request updated.","success");void loadQueue();
    }));
    target.querySelectorAll("[data-approve-card]").forEach(button=>button.addEventListener("click",async()=>{
      if(!admin()||!confirm("Confirm the catalog details and close this review? Ownership is already available."))return;
      button.disabled=true;try{const {data:card,error}=await supabaseClient.from("cards").select("*").eq("id",button.dataset.approveCard).single();if(error||!card)throw error||Error("Card not found");await approveCard(card,button.dataset.reviewId);applyReviewedCatalogCard({...card,verified:true,game_catalog_blocked:false},allSupabaseSets.find(x=>String(x.id)===String(card.card_set_id)));notify("Catalog details confirmed. Review completed.","success");void CollectorGame.refresh({force:true});void loadQueue();}catch(error){notify(String(error?.message||error),"error");}finally{button.disabled=false;}
    }));
    target.querySelectorAll("[data-import-set]").forEach(button=>button.addEventListener("click",async()=>{
      button.disabled=true;try{await ChecklistImport.open(button.dataset.importSet,target);}catch(error){notify(String(error?.message||error),"error");}finally{button.disabled=false;}
    }));
    target.querySelectorAll("[data-reprice]").forEach(button=>button.addEventListener("click",async()=>{
      button.disabled=true;
      try {
        const {data,error}=await supabaseClient.functions.invoke("refresh-card-price",{body:{card_id:button.dataset.reprice,force_refresh:true}});
        if(error || data?.error)throw error||new Error(data.error);
        notify(data?.estimated_value>0?"Price refreshed.":"No reliable price was found; review the matching evidence.",data?.estimated_value>0?"success":"info");
      } catch(error){notify("Price refresh failed: "+String(error?.message||error),"error");}
      finally {button.disabled=false;}
    }));
    target.querySelectorAll("[data-verify]").forEach(button=>button.addEventListener("click",async()=>{
      button.disabled=true;
      try{
        const {data:card,error}=await supabaseClient.from("cards").select("*").eq("id",button.dataset.verify).single();
        if(error||!card)throw error||new Error("Card not found");
        const old=byId("collectorRarityReview");if(old)old.remove();
        const form=document.createElement("form");form.id="collectorRarityReview";form.className="game-panel collector-rarity-review";
        const requestId=button.dataset.reviewId;
        form.innerHTML=`<div class="game-section-title"><h3>Review &amp; correct card</h3><button class="btn" type="button" data-cancel>Cancel</button></div>
          <p class="muted">Check the exact card and source checklist. Correct the fields below, then approve. Your collector’s ownership stays intact.</p>
          <label>Player / card name<input class="field" id="reviewCardName" required minlength="2" maxlength="120" value="${safe(card.name)}"></label>
          <label>Card number<input class="field" id="reviewCardNumber" required maxlength="36" value="${safe(card.card_number)}"></label>
          <label>Exact set / year / brand<select class="field" id="reviewCardSet" required><option value="">Choose an existing set</option>${allSupabaseSets.slice().sort((a,b)=>Number(b.year||0)-Number(a.year||0)||String(a.name).localeCompare(String(b.name))).map(set=>'<option value="'+safe(set.id)+'" '+(String(set.id)===String(card.card_set_id)?"selected":"")+'>'+safe([set.year,set.brand,set.name,set.series!==set.name?set.series:""].filter(Boolean).join(" · "))+'</option>').join("")}</select></label>
          <label>Variant type<input class="field" id="reviewVariantType" maxlength="80" value="${safe(card.variant_type)}"></label>
          <p class="muted">If the correct set is missing, import or reconcile its checklist before approving this card.</p>
          <label for="rarityParallel">Parallel (blank means base)</label><input class="field" id="rarityParallel" maxlength="80" value="${safe(card.parallel)}">
          <label for="rarityRun">Print run (e.g. 25 for /25)</label><input class="field" id="rarityRun" type="number" min="1" max="2147483647" step="1" value="${safe(card.print_run)}">
          <div class="collector-rarity-flags">${flags.map(([key,label])=>'<label><input type="checkbox" data-rarity="'+key+'" '+(card[key]?'checked':'')+'> '+safe(label)+'</label>').join("")}</div>
          <div class="collector-review-actions"><button type="submit" class="btn btn-primary">Save corrections &amp; approve</button><button type="button" class="btn btn-danger" data-block>Exclude from competition</button></div><p role="status" data-review-status></p>`;
        target.prepend(form);
        form.querySelector("[data-cancel]").onclick=()=>form.remove();
        async function submit(approve){
          if(approve&&!form.reportValidity())return;
          if(!confirm(approve?"Confirm these catalog rarity facts and approve this card?":"Exclude this card from competitive XP and rankings? Its ownership will not be deleted."))return;
          const status=form.querySelector("[data-review-status]");
          const buttons=Array.from(form.querySelectorAll("button"));buttons.forEach(b=>b.disabled=true);
          try{
            const run=form.querySelector("#rarityRun").value;
            const payload={p_card_id:card.id,p_approve:approve,p_parallel:form.querySelector("#rarityParallel").value.trim(),p_print_run:run?Number(run):null};
            for(const [key] of flags)payload["p_"+key]=form.querySelector('[data-rarity="'+key+'"]').checked;
            if(!admin())throw Error("Admin Mode expired. Enable it again.");
            if(approve){
              const set=allSupabaseSets.find(x=>String(x.id)===form.querySelector("#reviewCardSet").value);
              if(!set||!set.year||!set.brand||!set.sport_id)throw Error("Choose a complete matching set.");
              const name=form.querySelector("#reviewCardName").value.trim(),number=form.querySelector("#reviewCardNumber").value.trim();
              if(name.length<2||!number)throw Error("Card name and number are required.");
              if(payload.p_numbered&&!payload.p_print_run)throw Error("Enter the print run for a numbered card.");
              if(/\\b(unknown|uncertain|unconfirmed|ambiguous)\\b/i.test(payload.p_parallel))throw Error("Resolve the parallel before approving.");
              const patch={name,card_number:number,card_set_id:set.id,year_made:set.year,card_brand:set.brand,card_series:set.series||set.name,sport_id:set.sport_id,variant_type:form.querySelector("#reviewVariantType").value.trim()||null,parallel:payload.p_parallel||null,print_run:payload.p_print_run,verified:true,game_catalog_blocked:false,game_catalog_trusted:false,numbered:payload.p_numbered||!!payload.p_print_run};
              for(const [key] of flags)if(key!=="numbered")patch[key]=payload["p_"+key];
              // Existing Admin Mode RLS enforces authorization; one row update
              // applies the complete identity and rarity together.
              const norm=v=>String(v??"").trim().toLowerCase();
              const comparableParallel=v=>["base","regular","standard","base card"].includes(norm(v))?"":norm(v);
              const {data:candidates,error:lookupError}=await supabaseClient.from("cards").select("id,name,card_number,parallel,print_run,variant_type").eq("card_set_id",set.id).eq("card_number",number);
              if(lookupError)throw lookupError;
              if((candidates||[]).some(c=>c.id!==card.id&&norm(c.name)===norm(name)&&comparableParallel(c.parallel)===comparableParallel(patch.parallel)&&Number(c.print_run||0)===Number(patch.print_run||0)&&norm(c.variant_type)===norm(patch.variant_type)))throw Error("Another exact catalog card already exists. Reconcile the duplicate instead of overwriting this row.");
              const {data:saved,error}=await supabaseClient.from("cards").update(patch).eq("id",card.id).eq("updated_at",card.updated_at).select("*").maybeSingle();
              if(error||!saved)throw error||Error("The card changed or Admin Mode expired. Reopen the review.");
              applyReviewedCatalogCard(saved,set);
            }else{
              const {error}=await supabaseClient.rpc("admin_review_card_rarity",payload);
              if(error)throw error;
            }
            if(approve)await resolveReview(requestId);
            notify(approve?"Card corrected and approved. Review completed.":"Card excluded from competition.","success");
            form.remove();if(typeof CollectorGame!=="undefined")void CollectorGame.refresh({force:true});void loadQueue();
          }catch(error){status.textContent=String(error?.message||error);}finally{buttons.forEach(b=>b.disabled=false);}
        }
        form.onsubmit=event=>{event.preventDefault();void submit(true);};
        form.querySelector("[data-block]").onclick=()=>submit(false);
        form.scrollIntoView({block:"start"});
      }catch(error){notify(String(error?.message||error),"error");}finally{button.disabled=false;}
    }));
    target.querySelectorAll("[data-edit-card]").forEach(button=>button.addEventListener("click",async()=>{
      const id=button.dataset.editCard;
      const field=prompt("Which card field? name, card_number, parallel, card_brand, or card_series");
      const fields={name:"p_name",card_number:"p_card_number",parallel:"p_parallel",card_brand:"p_card_brand",card_series:"p_card_series"};
      if(!field||!fields[field])return;
      const value=prompt("New value (review carefully before saving)");
      if(value===null)return;
      const {error}=await supabaseClient.rpc("admin_review_card",{p_card_id:id,[fields[field]]:value});
      if(error)return notify(error.message,"error");
      notify("Shared card updated.","success");
    }));
  }
  window.renderCollectorAdminWorkspace=mountAdminWorkspace;
  window.resetCollectorAdminWorkspace=()=>{queueSeq++;workspaceUser="";workspaceTab="queue";byId("adminResults")?.replaceChildren();};
  window.openCollectorRequest=openRequest;
  window.openCollectorAdminQueue=()=>{mount();if(!admin())return notify("Enable Admin Mode first.","error");if(typeof showScreen==="function"){showScreen("admin");selectWorkspaceTab("queue");return;}byId("collectorHelpTitle").textContent="Admin review center";byId("collectorHelpForm").hidden=true;byId("collectorHelpModal").querySelector(".collector-support-intro").hidden=true;byId("collectorAdminQueue").hidden=false;byId("collectorHelpModal").classList.remove("hidden");byId("collectorHelpModal").classList.add("modal-open");void loadQueue();};
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",mount);
  else mount();
})();

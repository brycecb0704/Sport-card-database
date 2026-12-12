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
  async function loadQueue() {
    if(!admin())return;
    const target=byId("collectorAdminItems");
    if(!target)return;
    target.textContent="Loading requests…";
    const {data,error}=await supabaseClient.from("support_requests")
      .select("id,user_id,card_id,card_set_id,category,subject,details,status,admin_note,created_at,cards(id,name,year_made,card_number,card_brand,card_series,parallel,verified,card_set_id,print_run,numbered)")
      .in("status",["open","in_review"])
      .order("created_at",{ascending:false}).limit(100);
    if(error){target.textContent="Admin queue unavailable. Check the database migration and permissions.";return;}
    if(!admin())return;
    target.innerHTML=(data||[]).map(item=>`<article class="collector-review-item">
      <div class="collector-review-top"><strong>${safe(item.subject)}</strong><span>${safe(item.status)}</span></div>
      <small>${safe(({new_card_review:"New card",card_correction:"User correction",missing_set_review:"Missing set",price_review:"Price review"})[item.category]||item.category)} · ${safe(new Date(item.created_at).toLocaleString())}</small>
      ${item.cards?`<div class="review-card-summary"><strong>${safe(item.cards.name)}</strong><span>${safe([item.cards.year_made,item.cards.card_brand,item.cards.card_series,item.cards.card_number?"#"+item.cards.card_number:"Number missing",item.cards.parallel||"Base",item.cards.print_run?"/"+item.cards.print_run:""].filter(Boolean).join(" · "))}</span></div>`:""}
      <p>${safe(item.details)}</p>
      ${item.card_set_id&&item.category==="missing_set_review"?`<small>Set UUID: ${safe(item.card_set_id)}</small>`:""}
      ${item.card_id?`<small>Card UUID: ${safe(item.card_id)}</small>`:""}
      ${!["new_card_review","card_correction","price_review"].includes(item.category)?`<label>Optional internal note<textarea data-note="${safe(item.id)}" rows="2">${safe(item.admin_note)}</textarea></label>`:""}
      <div class="collector-review-actions">
      ${item.card_id&&["new_card_review","card_correction"].includes(item.category)?`<button type="button" class="btn btn-primary" data-approve-card="${safe(item.card_id)}" data-review-id="${safe(item.id)}">✓ ${item.category==="new_card_review"?"Confirm as correct":"Confirm as correct"}</button>`:`<button class="btn" data-status="resolved" data-request="${safe(item.id)}">✓ Resolve</button>`}
      <button class="btn" data-status="rejected" data-request="${safe(item.id)}">Reject</button>
      ${item.card_set_id&&item.category==="missing_set_review"&&["open","in_review"].includes(item.status)?`<button type="button" class="btn btn-primary" data-import-set="${safe(item.card_set_id)}">Import full checklist</button>`:""}
      ${item.card_id?`<button class="btn" data-verify="${safe(item.card_id)}" data-review-id="${safe(item.id)}">Review &amp; correct</button><button class="btn" data-reprice="${safe(item.card_id)}">Refresh price</button>`:""}
      </div></article>`).join("") || "<p>No requests yet.</p>";
    target.querySelectorAll("[data-request]").forEach(button=>button.addEventListener("click",async()=>{
      const id=button.dataset.request;
      const note=Array.from(target.querySelectorAll("[data-note]")).find(el=>el.dataset.note===id)?.value;
      const {error}=await supabaseClient.from("support_requests").update({status:button.dataset.status,...(note===undefined?{}:{admin_note:note}),reviewed_by:currentUser.id,updated_at:new Date().toISOString()}).eq("id",id);
      if(error)return notify(error.message,"error");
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
  window.openCollectorRequest=openRequest;
  window.openCollectorAdminQueue=()=>{mount();if(!admin())return notify("Enable Admin Mode first.","error");byId("collectorHelpTitle").textContent="Admin review center";byId("collectorHelpForm").hidden=true;byId("collectorHelpModal").querySelector(".collector-support-intro").hidden=true;byId("collectorAdminQueue").hidden=false;byId("collectorHelpModal").classList.remove("hidden");byId("collectorHelpModal").classList.add("modal-open");void loadQueue();};
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",mount);
  else mount();
})();

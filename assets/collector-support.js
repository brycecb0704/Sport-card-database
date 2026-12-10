/* Collector support and moderation UI; database permissions are enforced by RLS/RPC. */
(function () {
  "use strict";
  const safe = v => String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const byId = id => document.getElementById(id);
  const notify = (message,type="info") => typeof showToast === "function" ? showToast(message,type) : alert(message);
  function signedIn() { return typeof currentUser !== "undefined" && !!currentUser?.id; }
  function admin() { return typeof currentProfile !== "undefined" && currentProfile?.role === "admin"; }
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
    byId("collectorHelpCategory").value=category;
    const cardId=cardContext?getCardId():null;
    byId("collectorHelpModal").dataset.cardId=cardId||"";
    byId("collectorHelpCard").textContent=cardContext
      ? cardId ? "This request will be linked to the selected card." : "Card not linked yet; include its name and number in the details."
      : "";
    byId("collectorHelpModal").classList.remove("hidden");
    byId("collectorHelpModal").classList.add("modal-open");
    if(admin()) { byId("collectorAdminQueue").hidden=false; void loadQueue(); }
    else byId("collectorAdminQueue").hidden=true;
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
  async function loadQueue() {
    if(!admin())return;
    const target=byId("collectorAdminItems");
    if(!target)return;
    target.textContent="Loading requests…";
    const {data,error}=await supabaseClient.from("support_requests")
      .select("id,user_id,card_id,card_set_id,category,subject,details,status,admin_note,created_at")
      .order("created_at",{ascending:false}).limit(100);
    if(error){target.textContent="Admin queue unavailable. Check the database migration and permissions.";return;}
    target.innerHTML=(data||[]).map(item=>`<article class="collector-review-item">
      <div class="collector-review-top"><strong>${safe(item.subject)}</strong><span>${safe(item.status)}</span></div>
      <small>${safe(item.category)} · ${safe(new Date(item.created_at).toLocaleString())}</small>
      <p>${safe(item.details)}</p>
      ${item.card_set_id&&item.category==="missing_set_review"?`<small>Set UUID: ${safe(item.card_set_id)}</small>`:""}
      ${item.card_id?`<small>Card UUID: ${safe(item.card_id)}</small>`:""}
      <label>Admin note<textarea data-note="${safe(item.id)}" rows="2">${safe(item.admin_note)}</textarea></label>
      <div class="collector-review-actions">
      <button class="btn" data-status="in_review" data-request="${safe(item.id)}">In review</button>
      <button class="btn" data-status="resolved" data-request="${safe(item.id)}">Resolve</button>
      <button class="btn" data-status="rejected" data-request="${safe(item.id)}">Reject</button>
      ${item.card_set_id&&item.category==="missing_set_review"&&["open","in_review"].includes(item.status)?`<button type="button" class="btn btn-primary" data-import-set="${safe(item.card_set_id)}">Import full checklist</button>`:""}
      ${item.card_id?`<button class="btn" data-verify="${safe(item.card_id)}">Review rarity & verify</button><button class="btn" data-edit-card="${safe(item.card_id)}">Edit card</button><button class="btn" data-reprice="${safe(item.card_id)}">Refresh price</button>`:""}
      </div></article>`).join("") || "<p>No requests yet.</p>";
    target.querySelectorAll("[data-request]").forEach(button=>button.addEventListener("click",async()=>{
      const id=button.dataset.request;
      const note=Array.from(target.querySelectorAll("[data-note]")).find(el=>el.dataset.note===id)?.value||"";
      const {error}=await supabaseClient.from("support_requests").update({status:button.dataset.status,admin_note:note,reviewed_by:currentUser.id,updated_at:new Date().toISOString()}).eq("id",id);
      if(error)return notify(error.message,"error");
      notify("Request updated.","success");void loadQueue();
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
        const flags=[["numbered","Numbered"],["rookie","Rookie"],["insert_card","Insert"],["patch","Patch"],["relic","Relic"],["autographed","Autograph"],["short_print","Short print"],["variation","Variation"]];
        form.innerHTML=`<div class="game-section-title"><h3>Review card rarity</h3><button class="btn" type="button" data-cancel>Cancel</button></div>
          <strong>${safe(card.name)} · ${safe(card.year_made)} · #${safe(card.card_number)}</strong>
          <p>${safe(card.card_brand)} · ${safe(card.card_series)}</p><p class="muted">Verify the exact parallel and features against the card/checklist before granting XP. An unverified AI identification is not proof of rarity.</p>
          <label for="rarityParallel">Parallel (blank means base)</label><input class="field" id="rarityParallel" maxlength="80" value="${safe(card.parallel)}">
          <label for="rarityRun">Print run (e.g. 25 for /25)</label><input class="field" id="rarityRun" type="number" min="1" max="2147483647" step="1" value="${safe(card.print_run)}">
          <div class="collector-rarity-flags">${flags.map(([key,label])=>'<label><input type="checkbox" data-rarity="'+key+'" '+(card[key]?'checked':'')+'> '+safe(label)+'</label>').join("")}</div>
          <div class="collector-review-actions"><button type="submit" class="btn btn-primary">Approve &amp; unlock XP</button><button type="button" class="btn btn-danger" data-block>Exclude from competition</button></div><p role="status" data-review-status></p>`;
        target.prepend(form);
        form.querySelector("[data-cancel]").onclick=()=>form.remove();
        async function submit(approve){
          if(!form.reportValidity())return;
          if(!confirm(approve?"Confirm these catalog rarity facts and approve this card?":"Exclude this card from competitive XP and rankings? Its ownership will not be deleted."))return;
          const status=form.querySelector("[data-review-status]");
          const buttons=Array.from(form.querySelectorAll("button"));buttons.forEach(b=>b.disabled=true);
          try{
            const run=form.querySelector("#rarityRun").value;
            const payload={p_card_id:card.id,p_approve:approve,p_parallel:form.querySelector("#rarityParallel").value.trim(),p_print_run:run?Number(run):null};
            for(const [key] of flags)payload["p_"+key]=form.querySelector('[data-rarity="'+key+'"]').checked;
            const {error}=await supabaseClient.rpc("admin_review_card_rarity",payload);
            if(error)throw error;
            notify(approve?"Rarity reviewed and XP unlocked.":"Card excluded from competition.","success");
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
  window.openCollectorAdminQueue=()=>openRequest("bug",false);
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",mount);
  else mount();
})();

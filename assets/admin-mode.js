/* Session-scoped administrative mode. The server is authoritative. */
(function(root){
"use strict";
let eligible=false,active=false,expires=0,user="",seq=0,timer=null,busy=false;
const id=()=>String(currentUser?.id||"");
function isActive(){return !!user&&user===id()&&eligible&&active&&expires>Date.now();}
function render(){
 const on=isActive(),panel=document.getElementById("adminModePanel"),button=document.getElementById("adminModeToggle"),status=document.getElementById("adminModeStatus");
 if(panel)panel.classList.toggle("hidden",!eligible||user!==id());
 if(button){button.textContent=on?"Switch to Collector Mode":"Enable Admin Mode";button.setAttribute("aria-pressed",String(on));button.disabled=busy;}
 if(status)status.textContent=on?"Admin Mode active until "+new Date(expires).toLocaleTimeString([], {hour:"numeric",minute:"2-digit"}):"Collector Mode · your collection and XP stay the same.";
 const role=document.getElementById("accountProfileRole");if(role)role.textContent=on?"Administrator mode":"Collector";
 const nav=document.getElementById("adminNavSection");if(nav){nav.classList.toggle("hidden",!on);nav.style.display=on?"":"none";}
}
function closeAdminViews(){
 const queue=document.getElementById("collectorAdminQueue"),items=document.getElementById("collectorAdminItems");
 if(queue)queue.hidden=true;if(items)items.replaceChildren();
 if(typeof root.resetCollectorAdminWorkspace==="function")root.resetCollectorAdminWorkspace();
 if(typeof activeScreen!=="undefined"&&activeScreen==="admin")showScreen("home");
}
function accept(data){
 const was=active;
 eligible=data?.eligible===true;active=eligible&&data?.active===true;
 expires=active?Date.parse(data.expires_at)||0:0;
 clearTimeout(timer);if(active&&expires>Date.now())timer=setTimeout(()=>{active=false;expires=0;render();closeAdminViews();},Math.max(0,expires-Date.now()));
 render();if(was&&!isActive())closeAdminViews();
}
function reset(){seq++;eligible=false;active=false;expires=0;user="";busy=false;clearTimeout(timer);render();closeAdminViews();}
async function refresh(){
 const current=id();if(!current){reset();return;}
 if(user!==current){reset();user=current;}
 if(busy)return;
 const request=++seq;
 try{
  const {data,error}=await supabaseClient.rpc("collector_admin_mode");
  if(request!==seq||id()!==current)return;
  if(error)throw error;accept(data);
 }catch(error){if(request===seq&&id()===current){accept(null);console.warn("Admin mode unavailable",error);}}
}
async function toggle(){
 if(busy||!eligible||user!==id())return;
 const current=id(),on=!isActive();
 if(on&&!confirm("Enable Admin Mode for this signed-in session for 30 minutes?"))return;
 busy=true;const request=++seq;render();
 try{
  const {data,error}=await supabaseClient.rpc("set_collector_admin_mode",{p_enabled:on});
  if(request!==seq||id()!==current)return;
  if(error)throw error;
  accept(data);showToast(isActive()?"Admin Mode enabled.":"Collector Mode enabled.","success");
 }catch(error){if(request===seq&&id()===current){active=false;expires=0;render();closeAdminViews();showToast("Mode switch could not be confirmed: "+String(error?.message||error),"error");}}
 finally{if(request===seq){busy=false;render();}}
}
async function disable(){
 if(!isActive())return;
 try{await supabaseClient.rpc("set_collector_admin_mode",{p_enabled:false});}catch{}
 reset();
}
root.AdminMode={isActive,refresh,toggle,disable,reset,render};
document.addEventListener("visibilitychange",()=>{if(!document.hidden&&typeof currentUser!=="undefined"&&currentUser)void refresh();});
})(globalThis);

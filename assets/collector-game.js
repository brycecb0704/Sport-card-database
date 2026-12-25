/* Server-authoritative collector game UI. Pure progression helpers are also unit-tested. */
(function(root){
  "use strict";
  const milestones = [[1,25,"First Pull"],[10,50,"Starting Lineup"],[50,150,"Collector"],[100,300,"Century Club"],[250,750,"Deep Collection"],[500,1500,"Vault Builder"],[1000,3000,"Thousand Club"]];
  const titles = [[100,"GOAT"],[75,"Legend"],[50,"Hall of Famer"],[35,"MVP"],[25,"Superstar"],[15,"All-Star"],[10,"Starter"],[5,"Prospect"],[1,"Rookie"]];
  const threshold = n => 100*n+25*n*(n-1)/2;
  function levelInfo(xp){
    xp=Math.max(0,Math.floor(Number(xp)||0));
    const n=Math.max(0,Math.floor((Math.sqrt(87.5**2+50*xp)-87.5)/25));
    const start=threshold(n), next=threshold(n+1);
    return {level:n+1,title:titles.find(t=>n+1>=t[0])[1],xp,start,next,remaining:next-xp,percent:Math.max(0,Math.min(100,100*(xp-start)/(next-start)))};
  }
  function rarityXP(c){
    if(!c||c.game_catalog_blocked)return 0;
    if(!c.verified&&!c.game_catalog_trusted){
      const fields=[c.name,c.card_number,c.card_brand,c.card_series];
      const complete=Boolean(c.sport_id&&c.card_set_id&&Number(c.year_made)>=1880&&Number(c.year_made)<=2100&&fields.every(v=>String(v??"").trim())&&!/\b(unknown|uncertain|unconfirmed|ambiguous)\b/i.test([...fields,c.parallel,c.variant_type].join(" "))&&(!c.numbered||Number(c.print_run)>0));
      if(!complete)return 0;
    }
    const parallel=String(c.parallel??"").trim().toLowerCase(), run=Number(c.print_run);
    return Math.max(10,c.rookie||c.insert_card?15:0,
      !["","base","base card","regular","standard","unknown","uncertain","unconfirmed"].includes(parallel)?20:0,
      c.patch||c.relic?30:0,c.short_print||c.variation?35:0,c.autographed?40:0,
      run===1?120:run>=2&&run<=10?90:run>=11&&run<=25?70:run>=26&&run<=99?50:run>=100&&run<=199?35:run>=200&&run<=999?25:run>999||c.numbered?20:0);
  }
  const rarityLabel=xp=>xp>=120?"One of One":xp>=90?"Legendary":xp>=70?"Epic":xp>=40?"Rare":xp>=20?"Uncommon":xp>0?"Standard":"Pending review";
  const milestoneXP=n=>milestones.reduce((sum,m)=>sum+(n>=m[0]?m[1]:0),0);
  function nextUtcReset(kind,now=Date.now()){
    const d=new Date(now),y=d.getUTCFullYear(),m=d.getUTCMonth(),day=d.getUTCDate();
    if(kind==="day")return Date.UTC(y,m,day+1);
    if(kind==="week")return Date.UTC(y,m,day+7-((d.getUTCDay()+6)%7));
    if(kind==="month")return Date.UTC(y,m+1,1);
    return null;
  }
  function formatCountdown(ms){
    const seconds=Math.max(0,Math.ceil(ms/1000)),days=Math.floor(seconds/86400);
    const pad=n=>String(n).padStart(2,"0");
    return (days?days+"d ":"")+pad(Math.floor(seconds/3600)%24)+":"+pad(Math.floor(seconds/60)%60)+":"+pad(seconds%60);
  }
  function formatActiveTime(value){
    const seconds=Math.max(0,Math.floor(Number(value)||0)),hours=Math.floor(seconds/3600),minutes=Math.floor(seconds/60)%60;
    return (hours?hours+"h ":"")+minutes+"m "+seconds%60+"s";
  }
  const pure={levelInfo,rarityXP,rarityLabel,milestoneXP,milestones,nextUtcReset,formatCountdown,formatActiveTime};
  if(typeof module!=="undefined"&&module.exports){module.exports=pure;return;}
  const html=v=>String(v??"").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
  const num=v=>(Number(v)||0).toLocaleString();
  const money=v=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",maximumFractionDigits:2}).format(Number(v)||0);
  let state=null,ownerId=null,stateSeq=0,boardSeq=0,inFlight=null,lastFetch=0;
  let contestKind="day",contestSeq=0,contestCache={},timePeriod="day",clockOffset=0;
  let mode="xp",period="all",subject="",subjectLabel="",query="",searchTimer=null,view="progress",rewardNotice="";
  const modes=[["xp","XP"],["time","Active time"],["collection","Unique cards"],["copies","Copies"],["cards","Top cards"],["players","Top players"]];
  const boardInfo={
    time:["Active time","Tracked visible use, with a five-minute inactivity allowance. Periods reset at midnight UTC.","active time"],
    xp:["Competitive XP","Eligible cards, additional copies and milestone rewards. Weekly and monthly windows use UTC.","XP"],
    collection:["Largest collections","All distinct cards currently owned or listed for sale, including cards under review.","cards"],
    copies:["Most copies","All currently owned copies, including duplicates and cards under review.","copies"],
    cards:["Most valuable cards","Ranked by the current catalog estimate for one copy; details show community ownership.","estimated value per card"],
    players:["Most valuable players","Ranked by the estimated value of every active community-owned copy of each player’s cards.","combined community value"],
    player_cards:["Cards contributing to "+subjectLabel,"Community-owned cards ranked by how much each contributes to this player's total estimated value.","contribution to player value"],
    card_collectors:["Card collectors","Collectors of this exact card, ranked by self-reported copies.","copies"],
    player_collectors:["Player collectors","Ranked by distinct currently owned cards of this player.","cards"]
  };
  function reset(){
    if(typeof CollectorXpGoals!=="undefined")CollectorXpGoals.reset();
    state=null;ownerId=null;lastFetch=0;inFlight=null;stateSeq++;boardSeq++;contestSeq++;contestCache={};contestKind="day";
    mode="xp";period="all";timePeriod="day";clockOffset=0;subject="";subjectLabel="";query="";view="progress";rewardNotice="";syncCursor=null;clearTimeout(searchTimer);
    ["collectorHomeProgress","collectorGameProgress","collectorBoardRows"].forEach(id=>{const e=document.getElementById(id);if(e)e.innerHTML="";});
  }
  function levelFor(id){return state&&ownerId===String(id)?levelInfo(state.xp).level:"—";}
  function xpFor(id){return state&&ownerId===String(id)?num(state.xp):"—";}
  function progressMarkup(full=false){
    if(!state)return '<div class="game-empty">Loading collector progress…</div>';
    const info=levelInfo(state.xp), count=Number(state.earned_count)||0;
    const next=milestones.find(m=>count<m[0]);
    const pending=Number(state.pending_count)||0,blocked=Number(state.blocked_count)||0;
    const earned=milestones.filter(m=>count>=m[0]).length;
    return `<div class="game-progress-head"><div class="game-level-emblem" aria-label="Level ${info.level}">${info.level}</div><div class="game-progress-title"><span class="game-kicker">LEVEL ${info.level} · ${html(info.title.toUpperCase())}</span><h3>${num(info.xp)} XP</h3></div><div class="game-next-level"><strong>${num(info.remaining)} XP</strong><span>to level ${info.level+1}</span></div></div>
      <progress class="game-xp-bar" max="100" value="${info.percent}" aria-label="Progress to next level"></progress>
      <div class="game-progress-foot"><span>${num(count)} rewarded cards</span><span>${earned}/${milestones.length} milestones</span></div>
      ${pending?'<p class="game-pending">'+num(pending)+' owned cards have identity issues. They stay in your collection while the issues are reviewed.</p>':""}
      ${blocked?'<p class="game-pending">'+num(blocked)+' owned cards excluded from competition by admin review.</p>':""}
      ${next?'<div class="game-next-milestone"><span>Next achievement · '+html(next[2])+'</span><strong>'+num(count)+' / '+num(next[0])+' · +'+num(next[1])+' XP</strong></div>':""}
      ${full?'':'<button class="btn game-link" type="button" onclick="showScreen(\'leaderboard\')">Explore game center &amp; rankings →</button>'}`;
  }
  const metricLabels={cards:"unique cards",rare:"Rare or better cards",rookie:"rookies",auto:"autographs",numbered:"numbered cards",memo:"memorabilia cards",insert:"inserts",parallel:"parallels",sports:"sports",sets:"sets",players:"players",brands:"brands",years:"years",extras:"additional copies",base_xp:"card XP"};
  function challengeCard(c){
    const target=Math.max(1,Number(c.target)||1),progress=Number(c.progress)||0;
    return `<div class="game-mission ${c.completed?"game-complete":""}"><div><strong>${html(c.label)}</strong><span>Earn ${num(target)} ${html(metricLabels[c.metric]||c.metric)}</span></div><strong>+${num(c.xp)} XP</strong><progress class="game-xp-bar" max="${target}" value="${Math.min(target,progress)}" aria-label="${html(c.label)} progress"></progress><span>${c.completed?"Completed":num(progress)+" / "+num(target)}</span></div>`;
  }
  function communityAchievementPanel(){
    if(!Array.isArray(state?.community_achievements))return "";
    const items=state.community_achievements,earned=items.filter(a=>a.completed).length;
    const groups=[["shared","Shared cards"],["shared_collectors","Collectors in common"],["community_cards","Community cards"],["community_copies","Community copies"],["community_sets","Community sets"],["community_sports","Community sports"],["collectors","Active collectors"],["visits","Profile visits"],["profile","Your profile"]];
    const card=a=>{
      const target=Math.max(1,Number(a.target)||1),progress=Number(a.progress)||0;
      return `<div class="game-mission ${a.completed?"game-complete":""}"><div><strong>${html(a.label)}</strong><span>${html(a.description)}</span></div><strong>+${num(a.xp)} XP</strong><progress class="game-xp-bar" max="${target}" value="${a.completed?target:Math.min(target,progress)}" aria-label="${html(a.label)} progress"></progress><span>${a.completed?"Unlocked":num(progress)+" / "+num(target)}</span></div>`;
    };
    const sections=groups.map(([metric,label],i)=>{
      const rows=items.filter(a=>a.metric===metric).sort((a,b)=>Number(a.target)-Number(b.target));
      if(!rows.length)return "";
      return `<details class="game-achievement-group" ${i===0?"open":""}><summary>${html(label)} · ${rows.filter(a=>a.completed).length}/${rows.length} unlocked</summary><div class="game-missions">${rows.map(card).join("")}</div></details>`;
    }).join("");
    return `<section class="game-panel" id="collectorCommunityAchievements"><div class="game-section-title"><div><span class="game-kicker">COMMUNITY</span><h3>Community achievements</h3></div><span>${earned} / ${items.length} unlocked</span></div>
      <p class="game-help">Earn XP once per achievement. Community-wide milestones require at least one card in your collection or for sale.</p>${sections}</section>`;
  }
  function newGamePanels(){
    if(!Array.isArray(state?.daily_challenges))return "";
    const reset=new Date(state.daily_reset_at);
    const resetLabel=Number.isNaN(reset.getTime())?"00:00 UTC":reset.toLocaleString(undefined,{month:"short",day:"numeric",hour:"numeric",minute:"2-digit"});
    const achievements=Array.isArray(state.achievements)?state.achievements:[];
    const earned=achievements.filter(a=>a.completed).length;
    const awards=Array.isArray(state.contest_awards)?state.contest_awards:[];
    return `<section class="game-panel"><div class="game-section-title"><div><span class="game-kicker">DAILY CHALLENGES</span><h3>Today's challenges</h3></div><span>Refreshes ${html(resetLabel)}</span></div><div class="game-missions">${state.daily_challenges.map(challengeCard).join("")}</div><p class="game-help">Challenges rotate daily at midnight UTC. Only eligible rewards earned today count.</p></section>
    <section class="game-panel"><div class="game-section-title"><div><span class="game-kicker">COLLECTOR COMPETITIONS</span><h3>Top collector awards</h3></div><span class="game-stars">★ ${num(state.stars)} stars</span></div>
    <div class="game-prize-grid"><div><strong>Daily</strong><span>★ 1 star · +50 XP</span></div><div><strong>Weekly</strong><span>★ 3 stars · +150 XP</span></div><div><strong>Monthly</strong><span>★ 5 stars · +400 XP</span></div></div>
    <p class="game-help">Top card and copy XP wins when each UTC period ends. Tied leaders each win. Bonus XP does not count toward the competition.</p>
    <label class="game-contest-label">Competition <select class="field" id="collectorContestKind">${[["day","Today"],["week","This week"],["month","This month"]].map(([k,l])=>'<option value="'+k+'" '+(contestKind===k?"selected":"")+'>'+l+'</option>').join("")}</select></label><div id="collectorContestRows" aria-live="polite"></div>
    ${awards.length?'<details class="game-award-history"><summary>Recent trophies</summary>'+awards.map(a=>'<div class="game-reward-row"><strong>'+html(a.kind)+' champion</strong><span>★ '+num(a.stars)+' · +'+num(a.xp)+' XP</span></div>').join("")+'</details>':""}</section>
    <section class="game-panel"><div class="game-section-title"><div><span class="game-kicker">COLLECTOR ACHIEVEMENTS</span><h3>Achievements</h3></div><span>${earned} / ${achievements.length} unlocked</span></div><div class="game-missions">${achievements.map(challengeCard).join("")}</div></section>`;
  }
  function bindContest(){
    const select=document.getElementById("collectorContestKind");
    if(!select)return;
    select.onchange=()=>{contestKind=select.value;loadContest();};
    loadContest();
  }
  async function loadContest(){
    const el=document.getElementById("collectorContestRows"),id=String(currentUser?.id||"");
    if(!el||!id)return;
    const kind=contestKind,seq=++contestSeq,key=id+":"+kind;
    const draw=data=>{
      if(seq!==contestSeq||!el.isConnected||String(currentUser?.id||"")!==id)return;
      const rows=Array.isArray(data.rows)?data.rows:[];
      el.innerHTML=rows.length?'<div class="game-rank-list">'+rows.map(r=>'<div class="game-rank-row '+(r.is_me?"is-me":"")+'"><span class="game-rank-number">#'+num(r.rank)+'</span><div class="game-rank-person"><strong>'+html(r.label)+(r.is_me?" · You":"")+'</strong></div><div class="game-rank-score"><strong>'+num(r.score)+'</strong><span>card XP</span></div></div>').join("")+'</div>':'<div class="game-empty">No eligible card XP earned this period yet.</div>';
    };
    if(contestCache[key]&&Date.now()-contestCache[key].at<20000){draw(contestCache[key].data);return;}
    el.innerHTML='<div class="game-empty">Loading standings…</div>';
    try{
      const {data,error}=await supabaseClient.rpc("collector_contest_board",{p_kind:kind});
      if(error)throw error;
      if(seq!==contestSeq||String(currentUser?.id||"")!==id)return;
      contestCache[key]={at:Date.now(),data};draw(data);
    }catch(error){
      if(seq!==contestSeq||!el.isConnected)return;
      el.innerHTML='<div class="game-empty">Standings unavailable. <button type="button" class="btn" data-contest-retry>Retry</button></div>';
      el.querySelector("[data-contest-retry]").onclick=loadContest;
    }
  }
  function fullMarkup(){
    if(!state)return progressMarkup(true);
    const count=Number(state.earned_count)||0;
    const badges=milestones.map(m=>`<div class="game-achievement ${count>=m[0]?"earned":"locked"}"><span class="game-achievement-icon" aria-hidden="true">${count>=m[0]?"★":"◇"}</span><strong>${html(m[2])}</strong><span>${num(m[0])} unique cards</span><small>${count>=m[0]?"Unlocked":"+"+num(m[1])+" XP"}</small></div>`).join("");
    const weeklyCount=Number(state.weekly_count)||0,weeklyRare=Number(state.weekly_rare_count)||0;
    const missions=[[3,weeklyCount,20,"Triple Play","Earn rewards for 3 unique cards"],[10,weeklyCount,40,"Ten-Card Week","Earn rewards for 10 unique cards"],[1,weeklyRare,15,"Rare Find","Earn a Rare or better reward"]];
    const missionCards=missions.map(([target,done,reward,title,desc])=>`<div class="game-mission"><div><strong>${html(title)}</strong><span>${html(desc)}</span></div><strong>+${reward} XP</strong><progress class="game-xp-bar" max="${target}" value="${Math.min(target,done)}" aria-label="${html(title)} progress"></progress><span>${done>=target?"Completed":num(done)+" / "+target}</span></div>`).join("");
    const resetDate=state.week_ends_at?new Date(state.week_ends_at):null;
    const resetLabel=resetDate&&!Number.isNaN(resetDate.getTime())?resetDate.toLocaleString(undefined,{month:"short",day:"numeric",hour:"numeric",minute:"2-digit"}):"Monday, 00:00 UTC";
    const recent=(Array.isArray(state.recent)?state.recent:[]).map(r=>`<div class="game-reward-row"><div><strong>${html(r.name)}</strong><span>${html([r.year_made,r.card_number?"#"+r.card_number:"",r.parallel].filter(Boolean).join(" · "))}</span></div><span class="game-rarity">${html(rarityLabel(Number(r.xp)))}</span><strong>+${num(r.xp)} XP</strong></div>`).join("");
    return `<div class="game-progress-grid"><section class="game-progress-card">${progressMarkup(true)}</section><section class="game-summary-card"><span class="game-kicker">COLLECTOR RECORD</span><div><strong>${num(state.rare_count)}</strong><span>Rare or better rewards</span></div><div><strong>${num(state.milestone_xp)}</strong><span>Milestone bonus XP</span></div><div><strong>${num(state.copy_xp)}</strong><span>XP from additional copies</span></div><div><strong>${num(state.active_count)}</strong><span>Currently owned unique cards</span></div></section></div>
      ${typeof CollectorActivity!=="undefined"?CollectorActivity.panel("personal"):""}
      ${typeof CollectorXpGoals!=="undefined"?CollectorXpGoals.panel():""}
      ${communityAchievementPanel()}
      ${newGamePanels()}
      <section class="game-panel"><div class="game-section-title"><div><span class="game-kicker">WEEKLY MISSIONS</span><h3>This week’s challenges</h3></div><span>Resets ${html(resetLabel)} · ${num(state.weekly_current_bonus)} bonus XP</span></div><div class="game-missions">${missionCards}</div></section>
      <section class="game-panel"><div class="game-section-title"><h3>Collection milestones</h3><span>Earn bonus XP by collecting unique cards</span></div><div class="game-achievements">${badges}</div></section>
      <section class="game-panel"><div class="game-section-title"><h3>Recent rewards</h3></div>${recent||'<div class="game-empty">Your first eligible card unlocks your first reward.</div>'}</section>`;
  }
  function drawProgress(){
    const home=document.getElementById("collectorHomeProgress");
    if(home)home.innerHTML=progressMarkup(false);
    const full=document.getElementById("collectorGameProgress");
    if(full){full.innerHTML=fullMarkup();bindContest();}
    const level=document.getElementById("accountLevel");
    if(level)level.textContent=state?levelInfo(state.xp).level:"—";
    const xp=document.getElementById("accountGameXP");
    if(xp)xp.textContent=state?num(state.xp):"—";
  }
  async function refresh({force=false,notify=false}={}){
    const id=String(currentUser?.id||"");if(!id)return null;
    if(ownerId!==id){reset();ownerId=id;}
    if(inFlight&&!force)return inFlight;
    if(!force&&state&&Date.now()-lastFetch<20000){drawProgress();return state;}
    const seq=++stateSeq,previous=state;
    if(notify)rewardNotice="";
    inFlight=(async()=>{
      try{
        const {data,error}=await supabaseClient.rpc("collector_game_state");
        if(error)throw error;
        if(seq!==stateSeq||String(currentUser?.id||"")!==id)return null;
        if(!data||typeof data!=="object"||!Number.isFinite(Number(data.xp)))throw new Error("Missing reward data");
        state=data;lastFetch=Date.now();drawProgress();
        if(notify&&previous&&Number(data.xp)>Number(previous.xp)){
          const a=levelInfo(previous.xp),b=levelInfo(data.xp);
          rewardNotice=b.level>a.level?"Level up! Level "+b.level+" · "+b.title+" · +"+num(data.xp-previous.xp)+" XP":"+"+num(data.xp-previous.xp)+" XP earned";
        }
        return state;
      }catch(error){
        if(seq===stateSeq&&String(currentUser?.id||"")===id){
          console.warn("Collector game unavailable",error);
          if(!state){
            ["collectorHomeProgress","collectorGameProgress"].forEach(el=>{const e=document.getElementById(el);if(e)e.innerHTML='<div class="game-empty">Collector rewards are not available yet. <button type="button" class="btn" data-game-retry>Retry</button></div>';});
            document.querySelectorAll("[data-game-retry]").forEach(b=>b.onclick=()=>refresh({force:true}));
          }
        }
        return null;
      }finally{if(seq===stateSeq)inFlight=null;}
    })();
    return inFlight;
  }
  function countdownMarkup(){
    const now=Date.now()+clockOffset;
    return '<p class="game-help">XP competition resets · UTC</p><div class="game-countdowns" aria-label="Competition time remaining">'+
      [["day","Daily"],["week","Weekly"],["month","Monthly"]].map(([k,label])=>
       '<div><span>'+label+' reset</span><strong data-reset-countdown="'+k+'">'+formatCountdown(nextUtcReset(k,now)-now)+'</strong></div>').join("")+'</div>';
  }
  function updateCountdowns(){
    const now=Date.now()+clockOffset;
    document.querySelectorAll("[data-reset-countdown]").forEach(el=>{
      const end=nextUtcReset(el.dataset.resetCountdown,now);
      if(end!==null)el.textContent=formatCountdown(end-now);
    });
  }
  let lastTimeRefresh=0;
  setInterval(()=>{
    if(document.visibilityState!=="visible")return;
    updateCountdowns();
    const el=document.getElementById("collectorBoardRows");
    if(mode==="time"&&view==="rankings"&&el?.getClientRects().length&&Date.now()-lastTimeRefresh>=60000){
      lastTimeRefresh=Date.now();void loadBoard(true);
    }
  },1000);
  function renderLeaderboard(){
    const el=document.getElementById("leaderboardResults");if(!el)return;
    el.innerHTML=`<div class="game-view-tabs" role="group" aria-label="Game Center view"><button type="button" data-game-view="progress">My progress</button><button type="button" data-game-view="rankings">Leaderboards</button></div><div id="collectorGameProgress" aria-live="polite">${fullMarkup()}</div>
      <section id="collectorRankingPanel" class="game-panel game-rank-panel"><div class="game-section-title"><div><span class="game-kicker">COMMUNITY COMPETITION</span><h3>Leaderboards</h3></div><button type="button" class="btn" id="collectorBoardRefresh">↻ Refresh</button></div>
      ${countdownMarkup()}
      <div class="game-board-tabs" role="group" aria-label="Leaderboard type">${modes.map(m=>'<button type="button" data-game-mode="'+m[0]+'">'+html(m[1])+'</button>').join("")}</div>
      <div class="game-board-context"><button type="button" id="collectorBoardBack" class="btn hidden">← Back</button><div><h4 id="collectorBoardTitle"></h4><p id="collectorBoardDescription"></p></div><label id="collectorPeriodLabel">Period <select class="field" id="collectorPeriod"><option value="all">All-time</option><option value="week">This week</option><option value="month">This month</option></select></label></div>
      <div id="collectorBoardSearchWrap" class="game-board-search hidden"><label for="collectorBoardSearch">Find a card or player</label><input class="field" id="collectorBoardSearch" type="search" maxlength="100" placeholder="Search player, set, year, card number…"></div><div id="collectorBoardRows" aria-live="polite"></div></section>
      <details class="game-panel game-rules"><summary>How XP and rarity work</summary><p>Complete catalog cards earn 10 XP immediately. Complete cards earn the highest rarity tier recorded in the catalog. Cards with unresolved identity issues remain owned but do not earn competitive XP. Each additional copy earns the same rarity XP. Removing and re-adding copies up to your previous highest quantity earns no additional XP. Grade changes, price refreshes and logins earn no XP. Daily challenges, achievements and top collector awards grant additional XP and stars. Active use earns 5 XP per 10 minutes, up to 30 XP per UTC day.</p><div class="game-rule-grid">${[[10,"Base card"],[15,"Rookie / insert"],[20,"Parallel"],[25,"Numbered /200–/999"],[30,"Relic / patch"],[35,"Short print or /100–/199"],[40,"Autograph"],[50,"/26–/99"],[70,"/11–/25"],[90,"/2–/10"],[120,"1/1"]].map(r=>'<div><span>'+html(r[1])+'</span><strong>'+r[0]+' XP</strong></div>').join("")}</div><p>Milestone bonuses reward collection growth. Weekly missions reward three unique cards (+20 XP), ten unique cards (+40 XP), and one Rare or better card (+15 XP), once per UTC week. Rarity is based on stored catalog fields, not market price. All current ownership counts toward Unique cards and Copies. XP and card/player popularity rankings still use catalog eligibility. Ownership quantities are self-reported; competitive XP does not verify physical possession.</p></details>`;
    el.querySelectorAll("[data-game-view]").forEach(b=>b.onclick=()=>{view=b.dataset.gameView;drawView();if(view==="rankings")loadBoard();});
    el.querySelectorAll("[data-game-mode]").forEach(b=>b.onclick=()=>{clearTimeout(searchTimer);mode=b.dataset.gameMode;subject="";subjectLabel="";query="";document.getElementById("collectorBoardSearch").value="";loadBoard();});
    const searchInput=document.getElementById("collectorBoardSearch");searchInput.value=query;searchInput.oninput=()=>{query=searchInput.value.trim();clearTimeout(searchTimer);searchTimer=setTimeout(loadBoard,250);};
    document.getElementById("collectorPeriod").onchange=e=>{if(mode==="time")timePeriod=e.target.value;else period=e.target.value;loadBoard();};
    document.getElementById("collectorBoardRefresh").onclick=()=>{refresh({force:true});loadBoard();};
    document.getElementById("collectorBoardBack").onclick=()=>{mode=mode==="card_collectors"?"cards":mode==="player_cards"?"players":"players";subject="";subjectLabel="";loadBoard();};
    bindContest();drawView();refresh();if(view==="rankings")loadBoard();
  }
  function drawView(){
    document.getElementById("collectorGameProgress")?.classList.toggle("hidden",view!=="progress");
    document.getElementById("collectorRankingPanel")?.classList.toggle("hidden",view!=="rankings");
    document.querySelectorAll("[data-game-view]").forEach(b=>{const active=b.dataset.gameView===view;b.classList.toggle("active",active);b.setAttribute("aria-pressed",String(active));});
  }
  async function loadBoard(silent=false){
    const el=document.getElementById("collectorBoardRows");if(!el||!currentUser)return;
    const id=String(currentUser.id),seq=++boardSeq;
    const info=boardInfo[mode],isChild=mode==="card_collectors"||mode==="player_collectors"||mode==="player_cards";
    document.getElementById("collectorBoardTitle").textContent=isChild?subjectLabel:info[0];
    document.getElementById("collectorBoardDescription").textContent=info[1];
    document.getElementById("collectorBoardBack").classList.toggle("hidden",!isChild);
    document.getElementById("collectorPeriodLabel").classList.toggle("hidden",!["xp","time"].includes(mode));
    document.getElementById("collectorBoardSearchWrap").classList.toggle("hidden",!["cards","players"].includes(mode));
    const periodSelect=document.getElementById("collectorPeriod");
    const periodOptions=mode==="time"?[["day","Today"],["week","This week"],["month","This month"],["lifetime","Lifetime"]]:[["all","All-time"],["week","This week"],["month","This month"]];
    const optionKey=mode==="time"?"time":"xp";
    if(periodSelect.dataset.options!==optionKey){
      periodSelect.innerHTML=periodOptions.map(([v,l])=>'<option value="'+v+'">'+l+'</option>').join("");
      periodSelect.dataset.options=optionKey;
    }
    periodSelect.value=mode==="time"?timePeriod:period;
    document.querySelectorAll("[data-game-mode]").forEach(b=>{
      const active=b.dataset.gameMode===(mode==="card_collectors"?"cards":mode==="player_collectors"||mode==="player_cards"?"players":mode);
      b.classList.toggle("active",active);b.setAttribute("aria-pressed",String(active));
    });
    if(mode==="time")lastTimeRefresh=Date.now();
    if(silent!==true)el.innerHTML='<div class="game-empty">Loading rankings…</div>';
    try{
      const {data,error}=mode==="time"
       ?await supabaseClient.rpc("collector_activity_time_board",{p_period:timePeriod})
       :await supabaseClient.rpc("collector_game_leaderboard",{p_mode:mode,p_subject:subject,p_period:mode==="xp"?period:"all",p_query:["cards","players"].includes(mode)?query:""});
      if(error)throw error;
      if(seq!==boardSeq||String(currentUser?.id||"")!==id||document.getElementById("collectorBoardRows")!==el)return;
      if(mode==="time"&&Number.isFinite(Date.parse(data?.server_now)))clockOffset=Date.parse(data.server_now)-Date.now();
      const rows=mode==="time"?data?.rows:data;
      if(!Array.isArray(rows))throw new Error("Invalid leaderboard data");
      if(!rows.length){el.innerHTML='<div class="game-empty">'+(mode==="time"?"No tracked active time for this period yet.":["cards","players"].includes(mode)&&query?"No collected cards or players match your search.":"No rankings yet. Start collecting to get on the board.")+'</div>';return;}
      const action=mode==="cards"||mode==="player_cards"?"open-card":mode==="players"?"show-player-cards":"";
      const actionLabel=action==="open-card"?"Open card":action==="show-player-cards"?"View cards":"";
      el.innerHTML='<div class="game-rank-list">'+rows.map((r,i)=>`<div class="game-rank-row ${r.is_me?"is-me":""} ${Number(r.rank)<=3?"podium":""}"><span class="game-rank-number">#${num(r.rank)}</span><div class="game-rank-person"><strong>${html(r.label)}${r.is_me?' <small>You</small>':""}</strong><span>${html(r.detail)}</span></div><div class="game-rank-score"><strong>${mode==="time"?formatActiveTime(r.score):["cards","players","player_cards"].includes(mode)?money(r.score):num(r.score)}</strong><span>${mode==="time"?"tracked time":info[2]}</span></div>${action?'<button type="button" class="btn game-drill" data-board-action="'+action+'" data-board-row="'+i+'" aria-label="'+actionLabel+' '+html(r.label)+'">'+actionLabel+' →</button>':""}</div>`).join("")+'</div>';
      el.querySelectorAll("[data-board-action]").forEach(b=>b.onclick=()=>{
        const row=rows[Number(b.dataset.boardRow)];if(!row)return;
        if(b.dataset.boardAction==="open-card"){
          if(typeof window.openCardDetail==="function")window.openCardDetail(row.key);
          else showToast("Card details are unavailable. Refresh and try again.","error");
          return;
        }
        subject=String(row.key);subjectLabel=String(row.label);mode="player_cards";loadBoard();
      });
    }catch(error){
      if(seq!==boardSeq||String(currentUser?.id||"")!==id)return;
      console.warn("Leaderboard unavailable",error);el.innerHTML='<div class="game-empty">'+(mode==="time"?"Active time rankings are unavailable. Check SQL 032.":["cards","players"].includes(mode)?"Value rankings need SQL 033. Run the value leaderboard migration in Supabase.":"Rankings are temporarily unavailable.")+' <button type="button" class="btn" data-game-board-retry>Retry</button></div>';
      el.querySelector("[data-game-board-retry]").onclick=loadBoard;
    }
  }
  function openPlayerBoard(key,label){
    if(!key)return;
    view="rankings";mode="player_collectors";subject=String(key);subjectLabel=String(label||"Player collectors");
    closeModal("cardDetailModal");showScreen("leaderboard");
  }
  function openCardBoard(id,label){
    if(!id)return;
    view="rankings";mode="card_collectors";subject=String(id);subjectLabel=String(label||"Card collectors");
    closeModal("cardDetailModal");showScreen("leaderboard");
  }
  let syncCursor=null,syncRunning=false;
  async function syncMaster(){
    if(syncRunning||!AdminMode.isActive())return;
    const status=document.getElementById("collectorSyncStatus"),button=document.getElementById("collectorSyncButton");
    if(!status||!button)return;
    const userId=String(currentUser?.id||"");syncRunning=true;button.disabled=true;
    let processed=0,trusted=0,skipped=0,failed=0;
    try{
      for(let page=0;page<20;page++){
        if(String(currentUser?.id||"")!==userId||!AdminMode.isActive())throw new Error("Session changed");
        const {data,error}=await supabaseClient.functions.invoke("create-identified-card",{body:{mode:"sync-game-catalog",cursor:syncCursor}});
        if(error||!data?.success){
          let message=data?.error||error?.message||"Sync unavailable";
          try{message=(await error?.context?.clone()?.json())?.error||message;}catch{}
          throw new Error(message);
        }
        if(String(currentUser?.id||"")!==userId)throw new Error("Session changed");
        processed+=Number(data.processed)||0;trusted+=Number(data.trusted)||0;skipped+=Number(data.skipped)||0;failed+=Number(data.failed)||0;
        syncCursor=data.next_cursor||null;
        status.textContent="Checked "+processed+" · Confirmed "+trusted+" · Needs review "+skipped+" · Failed "+failed;
        if(!syncCursor)break;
      }
      status.textContent+=(syncCursor?". More cards remain; choose Continue sync.":". Finished this pass. Mismatches remain pending for review.");
      button.textContent=syncCursor?"Continue sync":"Sync master catalog rewards and teams";
      await refresh({force:true});
    }catch(error){
      status.textContent="Sync stopped safely: "+String(error?.message||error)+". Retry to resume.";
      button.textContent="Retry sync";
    }finally{syncRunning=false;button.disabled=false;}
  }
  async function openCommunityAchievements(){
    view="progress";showScreen("leaderboard");
    await refresh();
    requestAnimationFrame(()=>document.getElementById("collectorCommunityAchievements")?.scrollIntoView({block:"start",behavior:"smooth"}));
  }
  function takeRewardNotice(){const notice=rewardNotice;rewardNotice="";return notice;}
  root.CollectorGame={...pure,refresh,renderLeaderboard,reset,levelFor,xpFor,openCardBoard,openPlayerBoard,syncMaster,takeRewardNotice,openCommunityAchievements};
})(globalThis);
